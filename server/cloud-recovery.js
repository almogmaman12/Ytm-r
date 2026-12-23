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
async function recover(crypt,path,value){
  if(!/^snapshot-[0-6]\.gz\.enc$/.test(path))throw Error('Invalid slot');
  const bytes=await gunzip(crypt.open(value,path),{maxOutputLength:10485760});
  const tables=JSON.parse(bytes.toString());
  if(!Object.keys(tables).length||!Object.entries(tables).every(([k,v])=>/^ytmr_[a-z0-9_]+_v[0-9]+$/.test(k)&&Array.isArray(v)))throw Error('Invalid archive');
  return bytes;
}
async function verifySlot(provider,slot,env=process.env){
  if(!/^[0-6]$/.test(slot))throw Error('Invalid slot');
  const path='snapshot-'+slot+'.gz.enc';
  const crypt=require('./cloud-manager').codec(env.CLOUD_BACKUP_KEY||env.DATABASE_URL);
  let value;
  if(provider==='turso'){
    const {turso}=require('./cloud-storage').storage(env,globalThis.fetch,Date.now);
    value=await readTurso(turso,path);
  }else if(provider==='supabase'){
    const url=env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL;
    value=await require('./supabase-postgres').withSupabase(url,async c=>
      (await c.query('SELECT payload FROM ytmr_private.snapshots_v1 WHERE slot=$1',[path])).rows[0]?.payload);
  }else throw Error('Invalid provider');
  return recover(crypt,path,value);
}
if(require.main===module){
  verifySlot(process.argv[2],process.argv[3]).then(()=>console.log('Archive recovery verified. No database writes.'))
    .catch(()=>{console.error('Archive recovery failed. No database writes.');process.exitCode=1;});
}
module.exports={recover,readTurso,verifySlot};
