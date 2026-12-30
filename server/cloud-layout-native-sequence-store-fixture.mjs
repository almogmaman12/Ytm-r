// Isolated native ordered sequence store, never imported by the relay.
// Native singleton CAS plus append-only DML guard; no production connection,
// generic SQL, remote credentials or authority. Private temporary storage only.
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import {closeSync,openSync,lstatSync,realpathSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {isolatedLayoutSequenceContract,validateIsolatedLayoutSequenceRecord,validateIsolatedLayoutSequenceAppend} from './cloud-layout-decision-sequence-fixture.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const table='layout_sequence_fixture',fields='id,binding_digest,seed_raw,raw';
const ddl='CREATE TABLE '+table+' (id INTEGER PRIMARY KEY CHECK(id=1),binding_digest TEXT NOT NULL,seed_raw TEXT NOT NULL,raw TEXT NOT NULL)';
const max=4*1024*1024;
const sqliteCondition=`NEW.id=OLD.id AND NEW.binding_digest=OLD.binding_digest AND NEW.seed_raw=OLD.seed_raw AND
 json_extract(NEW.raw,'$.bindingDigest')=NEW.binding_digest AND json_extract(NEW.raw,'$.version')=json_extract(OLD.raw,'$.version') AND
 json_extract(NEW.raw,'$.baseCipher')=json_extract(OLD.raw,'$.baseCipher') AND
 json_array_length(NEW.raw,'$.entries')=json_array_length(OLD.raw,'$.entries')+1 AND json_array_length(NEW.raw,'$.entries')<=8 AND
 NOT EXISTS(SELECT 1 FROM json_each(OLD.raw,'$.entries') AS e WHERE json_extract(NEW.raw,'$.entries['||e.key||']') IS NOT e.value) AND
 json_extract(NEW.raw,'$.head.sequence')=CAST(json_array_length(NEW.raw,'$.entries') AS TEXT) AND
 json_extract(NEW.raw,'$.entries['||json_array_length(OLD.raw,'$.entries')||'].previousDigest')=json_extract(OLD.raw,'$.head.digest') AND
 json_extract(NEW.raw,'$.entries['||json_array_length(OLD.raw,'$.entries')||'].digest')=json_extract(NEW.raw,'$.head.digest') AND length(CAST(NEW.raw AS BLOB))<=4194304`;
const sqlTriggers=[
 'CREATE TRIGGER layout_sequence_update BEFORE UPDATE ON '+table+" WHEN COALESCE(("+sqliteCondition+"),0)=0 BEGIN SELECT RAISE(ABORT,'immutable sequence'); END",
 'CREATE TRIGGER layout_sequence_insert BEFORE INSERT ON '+table+" BEGIN SELECT RAISE(ABORT,'immutable sequence'); END",
 'CREATE TRIGGER layout_sequence_delete BEFORE DELETE ON '+table+" BEGIN SELECT RAISE(ABORT,'immutable sequence'); END"];
const pgFunction=`DECLARE o jsonb; n jsonb; BEGIN
 IF TG_OP='UPDATE' THEN
  o=OLD.raw::jsonb; n=NEW.raw::jsonb;
  IF NEW.id=OLD.id AND NEW.binding_digest=OLD.binding_digest AND NEW.seed_raw=OLD.seed_raw AND
   n->>'bindingDigest'=NEW.binding_digest AND n->'version'=o->'version' AND n->>'baseCipher'=o->>'baseCipher' AND
   jsonb_array_length(n->'entries')=jsonb_array_length(o->'entries')+1 AND jsonb_array_length(n->'entries')<=8 AND
   NOT EXISTS(SELECT 1 FROM jsonb_array_elements(o->'entries') WITH ORDINALITY AS e(value,ordinal) WHERE n->'entries'->(ordinal::int-1) IS DISTINCT FROM e.value) AND
   n->'head'->>'sequence'=jsonb_array_length(n->'entries')::text AND
   n->'entries'->jsonb_array_length(o->'entries')->>'previousDigest'=o->'head'->>'digest' AND
   n->'entries'->jsonb_array_length(o->'entries')->>'digest'=n->'head'->>'digest' AND octet_length(NEW.raw)<=4194304
   THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'immutable sequence';
END;`;
const failure=()=>Error('Isolated sequence storage mismatch');
function tempScope(directory){
 const root=realpathSync(tmpdir()),dir=realpathSync(directory),st=lstatSync(directory),posix=process.platform!=='win32';
 if(typeof directory!=='string'||st.isSymbolicLink()||!st.isDirectory()||dirname(dir)!==root||!/^ytmr-layout-seq-[A-Za-z0-9]{6}$/.test(basename(dir))||
   (posix&&((st.mode&0o077)!==0||st.uid!==process.getuid())))throw failure();
 return dir;
}
function regular(path){
 const f=lstatSync(path),posix=process.platform!=='win32';
 if(!f.isFile()||f.isSymbolicLink()||f.nlink!==1||(posix&&((f.mode&0o077)!==0||f.uid!==process.getuid())))throw failure();return f;
}
// Copy trusted synthetic inputs once. Buffers cannot be frozen safely;
// retain an independent private key copy and never expose it to the caller.
function frozenJSON(value){
 const copy=JSON.parse(JSON.stringify(value));
 function freeze(v){if(v&&typeof v==='object'){for(const child of Object.values(v))freeze(child);Object.freeze(v);}return v;}
 return freeze(copy);
}
function fixedInputs(config,seed){
 const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
 const proofFields=['ready','epoch','cursor','digest','schema'];
 if(!config||!Buffer.isBuffer(config.key)||config.key.length!==32||!exact(config.baseProof,proofFields)||
    !exact(seed,['binding','bindingDigest','raw','head','productionEligible'])||typeof seed.raw!=='string'||Buffer.byteLength(seed.raw)>max||
    !exact(seed.binding,['namespace','generation','scope','owner','epoch','expectedVersion','fixtureTime','baseProof','maxEntries','maxBytes'])||!exact(seed.binding.baseProof,proofFields)||
    !exact(seed.head,['sequence','digest','proof'])||!exact(seed.head.proof,proofFields))throw failure();
 const scalar=x=>['string','number','boolean'].includes(typeof x);
 if(!Object.values(config.baseProof).every(scalar)||!Object.values(seed.binding.baseProof).every(scalar)||!Object.values(seed.head.proof).every(scalar)||
    !Object.entries(seed.binding).filter(([k])=>k!=='baseProof').every(([,v])=>scalar(v))||!scalar(seed.head.sequence)||!scalar(seed.head.digest)||!scalar(seed.bindingDigest)||!scalar(seed.productionEligible))throw failure();
 const c=Object.freeze({namespace:config.namespace,generation:config.generation,scope:config.scope,owner:config.owner,epoch:config.epoch,expectedVersion:config.expectedVersion,fixtureTime:config.fixtureTime,
  baseProof:frozenJSON(config.baseProof),key:Buffer.from(config.key),maxEntries:config.maxEntries,maxBytes:config.maxBytes});
 const p=frozenJSON(seed);return {config:c,seed:p};
}
function checkRows(rows,config,seed){
 const r=rows?.[0];if(rows?.length!==1||r.id!==1||r.binding_digest!==seed.bindingDigest||r.seed_raw!==seed.raw||typeof r.raw!=='string'||Buffer.byteLength(r.raw)>max)throw failure();
 validateIsolatedLayoutSequenceRecord(config,seed,r.raw);return r.raw;
}
export async function createIsolatedNativeLayoutSequenceStore({engine,mode='initialize',directory=null,seed,config}={}){
 ({config,seed}=fixedInputs(config,seed));
 validateIsolatedLayoutSequenceRecord(config,seed,seed.raw);
 if(!['sqlite','pglite'].includes(engine)||!['initialize','resume'].includes(mode)||mode==='resume'&&directory===null||engine==='sqlite'&&directory===null)throw failure();
 const dir=directory===null?null:tempScope(directory);
 let read,cas,probe,close;
 if(engine==='sqlite'){
  const path=join(dir,'sequence.sqlite');
  if(mode==='initialize'){const fd=openSync(path,'wx',0o600);closeSync(fd);}
  const f=regular(path);if(mode==='resume'&&f.size<100||f.size>32*1024*1024)throw failure();
  const db=new DatabaseSync(path);close=()=>db.close();
  try{
   if(mode==='initialize'){
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; BEGIN IMMEDIATE;');
    try{db.exec(ddl);db.prepare('INSERT INTO '+table+'('+fields+') VALUES(1,?,?,?)').run(seed.bindingDigest,seed.raw,seed.raw);for(const t of sqlTriggers)db.exec(t);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
   }
   const expected=new Map([[table,ddl],...sqlTriggers.map(t=>[t.split(' ')[2],t])]);
   const schema=db.prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
   if(schema.length!==expected.size||schema.some(r=>expected.get(r.name)!==r.sql)||db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok')throw failure();
   db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
   if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete'||db.prepare('PRAGMA synchronous').get().synchronous!==2)throw failure();
   read=()=>db.prepare('SELECT '+fields+' FROM '+table).all();
   cas=(before,after)=>db.prepare('UPDATE '+table+' SET raw=? WHERE id=1 AND raw=?').run(after,before).changes===1;
   probe=kind=>kind==='delete'?db.exec('DELETE FROM '+table):kind==='replace'?db.prepare('INSERT OR REPLACE INTO '+table+'('+fields+') VALUES(1,?,?,?)').run(seed.bindingDigest,seed.raw,seed.raw):db.prepare('UPDATE '+table+' SET raw=? WHERE id=1').run(seed.raw);
  }catch(e){close();throw e;}
 }else{
  // PGlite memory is allowed for native semantics tests; if a private
  // directory is supplied, explicit initialized marker + exact native
  // schema/seed/record readback are mandatory on reopen. No reseed.
  const path=dir===null?null:join(dir,'pgdata'),marker=dir===null?null:join(dir,'pg.initialized');
  if(path&&mode==='initialize')mkdirSync(path,{mode:0o700});
  if(path){
   const st=lstatSync(path),parent=lstatSync(dir),posix=process.platform!=='win32';
   if(!st.isDirectory()||st.isSymbolicLink()||dirname(realpathSync(path))!==dir||
      (posix&&(st.uid!==parent.uid||st.gid!==parent.gid||(st.mode&0o777)!==(parent.mode&0o777))))throw failure();
  }
  if(path&&mode==='resume'){
   if(readdirSync(path).length===0)throw failure();
   if(regular(marker).size!==64||readFileSync(marker,'utf8')!==hash(seed.raw))throw failure();
  }
  const db=path?new PGlite(path):new PGlite();close=()=>db.close();
  try{
   if(mode==='initialize'){
    await db.transaction(async tr=>{
     await tr.exec(ddl);await tr.query('INSERT INTO '+table+'('+fields+') VALUES(1,$1,$2,$3)',[seed.bindingDigest,seed.raw,seed.raw]);
     await tr.exec("CREATE FUNCTION layout_sequence_guard() RETURNS trigger LANGUAGE plpgsql AS $$"+pgFunction+"$$; CREATE TRIGGER layout_sequence_update_delete BEFORE INSERT OR UPDATE OR DELETE ON "+table+" FOR EACH ROW EXECUTE FUNCTION layout_sequence_guard(); CREATE TRIGGER layout_sequence_truncate BEFORE TRUNCATE ON "+table+" FOR EACH STATEMENT EXECUTE FUNCTION layout_sequence_guard();");
    });
   }
   const tables=(await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows;
   const triggers=(await db.query("SELECT tgname,tgenabled,tgtype,tgfoid='layout_sequence_guard()'::regprocedure AS matches FROM pg_trigger WHERE tgrelid='layout_sequence_fixture'::regclass AND NOT tgisinternal ORDER BY tgname")).rows;
   const fn=(await db.query("SELECT prosrc,prosecdef FROM pg_proc WHERE oid='layout_sequence_guard()'::regprocedure")).rows;
   const columns=(await db.query("SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='layout_sequence_fixture' ORDER BY ordinal_position")).rows;
   const constraints=(await db.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='layout_sequence_fixture'::regclass AND contype IN ('p','c') ORDER BY contype")).rows;
   const shape=columns.map(c=>[c.column_name,c.data_type,c.is_nullable]);
   if(tables.length!==1||tables[0].tablename!==table||triggers.length!==2||triggers[0].tgname!=='layout_sequence_truncate'||triggers[1].tgname!=='layout_sequence_update_delete'||
    triggers[0].tgtype!==34||triggers[1].tgtype!==31||triggers.some(r=>r.tgenabled!=='O'||r.matches!==true)||fn.length!==1||fn[0].prosrc!==pgFunction||fn[0].prosecdef!==false||
    JSON.stringify(shape)!==JSON.stringify([['id','integer','NO'],['binding_digest','text','NO'],['seed_raw','text','NO'],['raw','text','NO']])||
    JSON.stringify(constraints.map(c=>c.definition))!==JSON.stringify(['CHECK ((id = 1))','PRIMARY KEY (id)']))throw failure();
   read=async()=>(await db.query('SELECT '+fields+' FROM '+table)).rows;
   cas=async(before,after)=>(await db.query('UPDATE '+table+' SET raw=$1 WHERE id=1 AND raw=$2 RETURNING id',[after,before])).rows.length===1;
   probe=kind=>kind==='delete'?db.exec('DELETE FROM '+table):kind==='truncate'?db.exec('TRUNCATE '+table):kind==='replace'?db.query('INSERT INTO '+table+'('+fields+') VALUES(1,$1,$2,$3) ON CONFLICT(id) DO UPDATE SET raw=excluded.raw',[seed.bindingDigest,seed.raw,seed.raw]):db.query('UPDATE '+table+' SET raw=$1 WHERE id=1',[seed.raw]);
   checkRows(await read(),config,seed);
   if(marker&&mode==='initialize')writeFileSync(marker,hash(seed.raw),{flag:'wx',mode:0o600});
  }catch(e){await close();throw e;}
 }
 try{checkRows(await read(),config,seed);}catch(e){await close();throw e;}
 let disposed=false,lost=false,calls=0;
 function adapter(){return Object.freeze({transport:isolatedLayoutSequenceContract,bindingDigest:seed.bindingDigest,productionEligible:false,
  async read(){if(disposed)throw failure();return checkRows(await read(),config,seed);},
  async cas(before,after){if(disposed)throw failure();validateIsolatedLayoutSequenceAppend(config,seed,before,after);
   const changed=await cas(before,after);if(changed)calls++;if(lost){lost=false;throw Error('Synthetic lost native ACK');}return changed;}
 });}
 return Object.freeze({adapter,loseNextAck(){lost=true;},commits:()=>calls,
  async probeMutation(kind){if(disposed||!['delete','reset','replace','truncate'].includes(kind)||kind==='truncate'&&engine!=='pglite')throw failure();return probe(kind);},
  async close(){if(!disposed){disposed=true;await close();}},productionEligible:false});
}

