'use strict';
// Read-only disaster recovery. Return the original JSON bytes, never print rows
// or overwrite production. A snapshot cannot establish a safe promotion point.
const crypto=require('node:crypto');
const {promisify}=require('node:util');
const gunzip=promisify(require('node:zlib').gunzip);
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');

async function readTurso(store,path){
  const manifest=await store.access(digest('archive-manifest:'+path));
  const match=/^([ab]):([1-9]|[12][0-9]|3[0-6]):([a-f0-9]{64})$/.exec(manifest);
  if(!match)throw Error('No valid manifest');
  const parts=[];
  for(let i=0;i<Number(match[2]);i++){
    const part=await store.access(digest('archive:'+path+':'+match[1]+':'+i));
    if(!part||part.length>393216)throw Error('Missing archive part');
    parts.push(part);
  }
  const value=parts.join('');
  if(digest(value)!==match[3])throw Error('Archive digest mismatch');
  return value;
}
async function recoverWithLineage(crypt,path,value){
  if(!/^snapshot-[0-6]\.gz\.enc$/.test(path))throw Error('Invalid slot');
  // Existing AEAD binds every header byte as well as the deflate payload.
  // An absent/unrecognized lineage field never invalidates an old archive.
  const compressed=crypt.open(value,path);
  const bytes=await gunzip(compressed,{maxOutputLength:10485760});
  const tables=JSON.parse(bytes.toString());
  if(!Object.keys(tables).length||!Object.entries(tables).every(([k,v])=>/^ytmr_[a-z0-9_]+_v[0-9]+$/.test(k)&&Array.isArray(v)))throw Error('Invalid archive');
  return {bytes,lineage:require('./cloud-archive-lineage').receiptOf(compressed,bytes)};
}
async function recover(crypt,path,value){return (await recoverWithLineage(crypt,path,value)).bytes;}
// Read only the existing private encrypted archive row, not the application
// tables. The UTC microsecond timestamp is the committed backup version.
async function readSupabaseArchive(path,env=process.env,{withDatabase=require('./supabase-postgres').withSupabase}={}){
  if(!/^snapshot-[0-6]\.gz\.enc$/.test(path))throw Error('Invalid slot');
  const url=env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL;
  const row=await withDatabase(url,async c=>
    (await c.query(`SELECT payload,to_char(saved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS saved_at
      FROM ytmr_private.snapshots_v1 WHERE slot=$1 AND octet_length(payload) BETWEEN 1 AND 14155776`,[path])).rows[0]);
  if(!row||typeof row.payload!=='string'||typeof row.saved_at!=='string')throw Error('Missing verified backup source');
  return {payload:row.payload,savedAt:row.saved_at};
}
async function confirmSupabaseArchive({path,savedAt,digest:expected,bytes},env=process.env,{withDatabase=require('./supabase-postgres').withSupabase}={}){
  if(!/^snapshot-[0-6]\.gz\.enc$/.test(path)||typeof savedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(savedAt)||
    !/^[a-f0-9]{64}$/.test(expected||'')||!Number.isSafeInteger(bytes)||bytes<=0||bytes>14155776)return false;
  const url=env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL;
  const row=await withDatabase(url,async c=>
    (await c.query(`SELECT to_char(saved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS saved_at,
      encode(sha256(convert_to(payload,'UTF8')),'hex') AS digest,octet_length(payload) AS bytes
      FROM ytmr_private.snapshots_v1 WHERE slot=$1 AND octet_length(payload) BETWEEN 1 AND 14155776`,[path])).rows[0]);
  return row?.saved_at===savedAt&&row.digest===expected&&Number(row.bytes)===bytes;
}
async function verifySlot(provider,slot,env=process.env,{withLineage=false}={}){
  if(!/^[0-6]$/.test(slot))throw Error('Invalid slot');
  const path='snapshot-'+slot+'.gz.enc';
  const crypt=require('./cloud-manager').codec(env.CLOUD_BACKUP_KEY||env.DATABASE_URL);
  let value;
  if(provider==='turso-v2'){
    const runAtomic=require('./cloud-atomic').tursoHTTP(env,globalThis.fetch,{maxResponseBytes:8*1024*1024});
    value=(await require('./cloud-archive-copy').readVerifiedArchive({runAtomic,crypt,path,validateArchive:recover})).value;
  }else if(provider==='turso'){
    const {turso}=require('./cloud-storage').storage(env,globalThis.fetch,Date.now);
    value=await readTurso(turso,path);
  }else if(provider==='supabase'){
    const url=env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL;
    value=await require('./supabase-postgres').withSupabase(url,async c=>
      (await c.query('SELECT payload FROM ytmr_private.snapshots_v1 WHERE slot=$1',[path])).rows[0]?.payload);
  }else throw Error('Invalid provider');
  return withLineage?recoverWithLineage(crypt,path,value):recover(crypt,path,value);
}
if(require.main===module){
  verifySlot(process.argv[2],process.argv[3]).then(()=>console.log('Archive recovery verified. No database writes.'))
    .catch(()=>{console.error('Archive recovery failed. No database writes.');process.exitCode=1;});
}
module.exports={recover,recoverWithLineage,readTurso,verifySlot,readSupabaseArchive,confirmSupabaseArchive};
