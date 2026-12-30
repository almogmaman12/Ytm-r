// Isolated native voter fixtures. No production URL/credential, no authority grant.
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import {isolatedGenesisVoterEmpty,isolatedGenesisVoterContract as transport} from './cloud-quorum-genesis-pin.mjs';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
function scope({namespace,generation,voters,domain,genesisRaw,legacyReceiptDigest,bootstrapMarker}){
 const empty=isolatedGenesisVoterEmpty({namespace,generation,voters,domain}),x=JSON.parse(empty),g=validateAuthorityRecord(genesisRaw,namespace);
 if(!hex(legacyReceiptDigest)||typeof bootstrapMarker!=='string'||Buffer.byteLength(bootstrapMarker)>16384)throw Error('Fixture lineage invalid');
 const m=JSON.parse(bootstrapMarker),genesisDigest=sha(genesisRaw);
 if(JSON.stringify(m)!==bootstrapMarker||!exact(m,['version','namespace','phase','beforeDigest','afterDigest'])||
    m.version!==0||m.namespace!==namespace||m.phase!=='bootstrap_ready'||m.beforeDigest!==g.legacy.retiredWitnessDigest||
    m.afterDigest!==genesisDigest||g.phase!=='retired_read_only'||g.index!=='1')throw Error('Fixture lineage invalid');
 const pin=JSON.stringify({version:1,kind:'isolated-quorum-genesis-pin',namespace,generation,membershipDigest:x.membershipDigest,legacyReceiptDigest,bootstrapMarker,genesisDigest,genesisRaw});
 return {empty,pinned:JSON.stringify({...x,phase:'pinned',pin}),x};
}
const table='CREATE TABLE quorum_fixture_voter(id INTEGER PRIMARY KEY CHECK(id=1), empty_raw TEXT NOT NULL, pin_raw TEXT NOT NULL, raw TEXT NOT NULL, CHECK(empty_raw<>pin_raw), CHECK(raw=empty_raw OR raw=pin_raw))';
const fields='id,empty_raw,pin_raw,raw';
const guard="OLD.raw=OLD.empty_raw AND NEW.raw=OLD.pin_raw AND NEW.id=OLD.id AND NEW.empty_raw=OLD.empty_raw AND NEW.pin_raw=OLD.pin_raw";
export async function createIsolatedNativeGenesisVoter({engine,...input}={}){
 const {empty,pinned,x}=scope(input);
 if(engine!==(x.domain==='Supabase'?'pglite':'sqlite'))throw Error('Fixture engine does not match the pinned domain');
 let read,cas,probe,close;
 if(engine==='sqlite'){
  const db=new DatabaseSync(':memory:');close=()=>db.close();
  try{
   db.exec(table);
   db.prepare('INSERT INTO quorum_fixture_voter('+fields+') VALUES(1,?,?,?)').run(empty,pinned,empty);
   db.exec("CREATE TRIGGER quorum_fixture_update BEFORE UPDATE ON quorum_fixture_voter WHEN NOT ("+guard+") BEGIN SELECT RAISE(ABORT,'immutable pin'); END; CREATE TRIGGER quorum_fixture_insert BEFORE INSERT ON quorum_fixture_voter BEGIN SELECT RAISE(ABORT,'immutable pin'); END; CREATE TRIGGER quorum_fixture_delete BEFORE DELETE ON quorum_fixture_voter BEGIN SELECT RAISE(ABORT,'immutable pin'); END;");
   read=()=>db.prepare('SELECT '+fields+' FROM quorum_fixture_voter').all();
   cas=()=>db.prepare('UPDATE quorum_fixture_voter SET raw=? WHERE id=1 AND raw=?').run(pinned,empty).changes===1;
   probe=kind=>kind==='replace'?db.prepare('INSERT OR REPLACE INTO quorum_fixture_voter('+fields+') VALUES(1,?,?,?)').run(empty,pinned,empty):kind==='delete'?db.exec('DELETE FROM quorum_fixture_voter'):kind==='reset'?db.prepare('UPDATE quorum_fixture_voter SET raw=? WHERE id=1').run(empty):db.prepare('UPDATE quorum_fixture_voter SET pin_raw=? WHERE id=1').run(empty);
  }catch(e){close();throw e;}
 }else{
  const db=new PGlite();close=()=>db.close();
  try{
   await db.exec(table);
   await db.query('INSERT INTO quorum_fixture_voter('+fields+') VALUES(1,$1,$2,$3)',[empty,pinned,empty]);
   await db.exec("CREATE FUNCTION quorum_fixture_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP='UPDATE' THEN IF ("+guard+") THEN RETURN NEW; END IF; END IF; RAISE EXCEPTION 'immutable pin'; END; $$; CREATE TRIGGER quorum_fixture_update_delete BEFORE INSERT OR UPDATE OR DELETE ON quorum_fixture_voter FOR EACH ROW EXECUTE FUNCTION quorum_fixture_guard(); CREATE TRIGGER quorum_fixture_truncate BEFORE TRUNCATE ON quorum_fixture_voter FOR EACH STATEMENT EXECUTE FUNCTION quorum_fixture_guard();");
   read=async()=>(await db.query('SELECT '+fields+' FROM quorum_fixture_voter')).rows;
   cas=async()=>(await db.query('UPDATE quorum_fixture_voter SET raw=$1 WHERE id=1 AND raw=$2 RETURNING id',[pinned,empty])).rows.length===1;
   probe=kind=>kind==='replace'?db.query('INSERT INTO quorum_fixture_voter('+fields+') VALUES(1,$1,$2,$3) ON CONFLICT(id) DO UPDATE SET raw=excluded.raw',[empty,pinned,empty]):kind==='delete'?db.exec('DELETE FROM quorum_fixture_voter'):kind==='truncate'?db.exec('TRUNCATE quorum_fixture_voter'):kind==='reset'?db.query('UPDATE quorum_fixture_voter SET raw=$1 WHERE id=1',[empty]):db.query('UPDATE quorum_fixture_voter SET pin_raw=$1 WHERE id=1',[empty]);
  }catch(e){await close();throw e;}
 }
 let disposed=false;
 function adapter(){
  return Object.freeze({namespace:x.namespace,generation:x.generation,membershipDigest:x.membershipDigest,voterId:x.voterId,failureDomain:x.domain,transport,productionEligible:false,
   async read(){if(disposed)throw Error('Fixture closed');const rows=await read(),r=rows[0];if(rows.length!==1||r.id!==1||r.empty_raw!==empty||r.pin_raw!==pinned||![empty,pinned].includes(r.raw))throw Error('Fixture slot mismatch');return r.raw;},
   async cas(before,after){if(disposed)throw Error('Fixture closed');if(before!==empty||after!==pinned)throw Error('Only exact immutable pin CAS permitted');return cas();}
  });
 }
 return Object.freeze({adapter,async probeMutation(kind){if(!['delete','reset','modifyPin','truncate','replace'].includes(kind)||kind==='truncate'&&engine!=='pglite')throw Error('Unsupported fixture mutation probe');return probe(kind);},
  async close(){if(!disposed){disposed=true;await close();}},productionEligible:false});
}
