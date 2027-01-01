// Isolated same-schema adoption boundary over the real PostgreSQL endpoint.
// It cannot retire, activate, change a fence, replay or acknowledge app data.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import pg from './cloud-postgres.js';
import bridge from './cloud-pg-bridge-capture.js';
import migration from './cloud-witness-migration.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
import {checkTransition} from './cloud-witness-journal.mjs';
const sha=x=>createHash('sha256').update(x,'utf8').digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const names=Object.keys(portable.schemas).sort();
const guard='SELECT epoch::text AS epoch,revision::text AS revision,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE';
// An inert single metadata table; deliberately excluded from application
// inventory. No activation phase or SQL supplied by the caller is accepted.
const table='ytmr_native_adoption_guard';
const ddl="CREATE TABLE "+table+" (id integer PRIMARY KEY CHECK (id=1), receipt text NOT NULL, phase text NOT NULL CHECK (phase='standby_unactivated'))";
const expectedCols=[['id','integer'],['receipt','text'],['phase','text']];
async function existing(q){
  const rows=await q("SELECT to_regclass(current_schema()||'.ytmr_native_adoption_guard') IS NOT NULL AS present");
  if(rows.length!==1||typeof rows[0].present!=='boolean')throw Error('Adoption catalog unavailable');
  return rows[0].present;
}
async function exactReceipt(q,receipt){
  await q('LOCK TABLE '+table+' IN SHARE MODE');
  const r=await q(`SELECT c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity,c.relhasrules,
    c.relispartition,c.relhassubclass,pg_get_userbyid(c.relowner)=current_user AS own,
    NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid) AS no_triggers,
    NOT EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS no_inheritance
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname='ytmr_native_adoption_guard'`);
  if(r.length!==1||!same(r[0],{relkind:'r',relpersistence:'p',relrowsecurity:false,relforcerowsecurity:false,relhasrules:false,
    relispartition:false,relhassubclass:false,own:true,no_triggers:true,no_inheritance:true}))throw Error('Adoption relation mismatch');
  const cols=await q(`SELECT attname,format_type(atttypid,atttypmod) AS type,attnotnull,atthasdef,attidentity,attgenerated,attisdropped
    FROM pg_attribute WHERE attrelid='ytmr_native_adoption_guard'::regclass AND attnum>0 ORDER BY attnum`);
  if(cols.length!==expectedCols.length||cols.some((c,i)=>!same(c,{attname:expectedCols[i][0],type:expectedCols[i][1],attnotnull:true,
    atthasdef:false,attidentity:'',attgenerated:'',attisdropped:false})))throw Error('Adoption column mismatch');
  const constraints=await q(`SELECT pg_get_constraintdef(oid) AS def,contype,convalidated,condeferrable,condeferred
    FROM pg_constraint WHERE conrelid='ytmr_native_adoption_guard'::regclass`);
  const required=['PRIMARY KEY (id)','CHECK ((id = 1))',"CHECK ((phase = 'standby_unactivated'::text))",
    ...constraints.some(c=>c.contype==='n')?expectedCols.map(([name])=>'NOT NULL '+name):[]];
  if(constraints.length!==required.length||new Set(constraints.map(c=>c.def)).size!==required.length||
    constraints.some(c=>!required.includes(c.def)||!c.convalidated||c.condeferrable||c.condeferred))throw Error('Adoption constraint mismatch');
  const actual=await q('SELECT id,receipt,phase FROM '+table);
  if(actual.length!==1||!same(actual[0],{id:1,receipt,phase:'standby_unactivated'}))throw Error('Adoption receipt conflict');
}
export function createPgRetiredAdoption({mode,endpoint,namespace,expectedAuthorityDigest,retiredLegacyRaw,
  readPinnedAuthority,authorizeStaging,budget=()=>true}={}){
  if(mode!=='isolated-retired-adoption'||!pg.isEndpoint(endpoint)||!['Neon','Supabase'].includes(endpoint?.name)||typeof endpoint.transaction!=='function'||
      !hex(namespace)||!hex(expectedAuthorityDigest)||typeof readPinnedAuthority!=='function'||
      typeof authorizeStaging!=='function'||typeof budget!=='function')throw Error('Isolated adoption dependencies required');
  const provider=endpoint.name,transaction=endpoint.transaction;
  if(typeof retiredLegacyRaw!=='string'||Buffer.byteLength(retiredLegacyRaw)>32768)throw Error('Retired legacy unavailable');
  const retired=JSON.parse(retiredLegacyRaw);
  if(retired.mode!=='retired_read_only'||JSON.stringify(retired)!==retiredLegacyRaw)throw Error('Retired legacy required');
  const initial=JSON.stringify({...retired,mode:'migration_read_only'});
  const {prior,proof}=migration.parseMigrationWitness(initial);
  async function authority(){
    const raw=await readPinnedAuthority();
    if(typeof raw!=='string'||Buffer.byteLength(raw)>16384||sha(raw)!==expectedAuthorityDigest)throw Error('Pinned authority changed');
    const x=JSON.parse(raw);
    if(x.phase!=='retired_read_only'||x.index!=='1'||x.owner!==null||x.epoch!==retired.epoch)throw Error('Terminal authority required');
    checkTransition(JSON.stringify({...x,index:'0',phase:'migration_read_only',retirement:null}),raw,namespace);
    if(x.legacy.witnessDigest!==sha(retired.legacyBody)||x.legacy.migrationWitnessDigest!==sha(initial)||
      x.legacy.retiredWitnessDigest!==sha(retiredLegacyRaw)||x.legacy.migrationId!==retired.migrationId||
      x.legacy.source!==prior.source||x.legacy.epoch!==String(prior.epoch)||
      x.checkpoint.revision!==proof.revision||x.checkpoint.digest!==proof.digest)throw Error('Retired history mismatch');
    return x;
  }
  async function verify(q,a){
    const [row,...extra]=await q(guard);
    if(extra.length||!row||row.epoch!==a.epoch||row.phase!=='retired_v2:'+retired.migrationId||
      row.revision!==prior.cursor||row.digest!==prior.digest)throw Error('Native retired floor mismatch');
    await q('LOCK TABLE '+names.map(t=>'"'+t+'"').join(', ')+' IN SHARE MODE');
    await bridge.guardedShape(q);
    await pg.verify(q,prior);
    const data=await checkpoints.inventory({provider:'postgres',run:async ops=>{
      if(!ops.every(o=>/^SELECT\b/i.test(o.sql)))throw Error('Unexpected inventory operation');
      const result=[];for(const o of ops)result.push(await q(o.sql,o.params));return result;
    }},budget);
    if(data.digest!==a.checkpoint.digest||!same(await q(guard),[row]))throw Error('Retired data mismatch');
    const floor=a.retirement.floors[provider];
    if(floor.proofDigest!==sha(JSON.stringify({namespace,provider,retiredWitnessDigest:a.legacy.retiredWitnessDigest,native:row,canonical:a.checkpoint})))
      throw Error('Native retired proof mismatch');
    return JSON.stringify({version:1,namespace,provider,migrationId:retired.migrationId,authorityDigest:expectedAuthorityDigest,
      floorProof:floor.proofDigest,epoch:row.epoch,revision:row.revision,legacyDigest:row.digest,portableDigest:a.checkpoint.digest});
  }
  let busy=false;
  async function attempt(stage){
    if(busy)throw Error('Adoption busy');busy=true;
    try{
      const a=await authority();
      const status=await transaction(async rawQ=>{
        const q=(sql,p)=>{if(!budget())throw Error('Adoption budget reserved');return rawQ(sql,p);};
        const receipt=await verify(q,a);
        // Existing receipt means inspect exact schema and data; never rewrite.
        if(await existing(q)){await exactReceipt(q,receipt);await authority();return 'standby_unactivated';}
        if(!stage){await authority();return 'not_staged';}
        const request=Object.freeze({namespace,provider,authorityDigest:expectedAuthorityDigest,migrationId:retired.migrationId,receiptDigest:sha(receipt)});
        if(await authorizeStaging(request)!==true)throw Error('Staging authorization denied');
        await authority();
        await q(ddl);
        const inserted=await q("INSERT INTO "+table+" (id,receipt,phase) VALUES (1,$1,'standby_unactivated') RETURNING id",[receipt]);
        if(!same(inserted,[{id:1}]))throw Error('Adoption insert unconfirmed');
        await exactReceipt(q,receipt);
        await authority();return 'standby_unactivated';
      });
      await authority();
      return Object.freeze({status,provider,productionEligible:false,authorityGranted:false,applicationAck:false});
    }finally{busy=false;}
  }
  return Object.freeze({inspect:()=>attempt(false),stage:()=>attempt(true),productionEligible:false});
}
