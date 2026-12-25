'use strict';
// Capture a canonical archival snapshot only under an already verified
// sealed authority. No source election, credentials, network, or restoration.
const {createHash}=require('node:crypto');
const {promisify}=require('node:util');
const gzip=promisify(require('node:zlib').gzip);
const {inventory}=require('./cloud-checkpoints');
const {schemas,schemaVersion,canonicalRow}=require('./cloud-portable');
const names=Object.keys(schemas).sort();
const dialects=Object.freeze({Neon:'postgres',Supabase:'postgres','Cloudflare D1':'d1',Turso:'turso'});
const exact64=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(s)&&BigInt(s)<=9223372036854775807n;
const hash=s=>createHash('sha256').update(s).digest('hex');
function checkedProof(p){
  if(!p||!Object.hasOwn(dialects,p.provider)||!exact64(p.epoch)||p.epoch==='0'||!exact64(p.revision)||
    typeof p.digest!=='string'||!/^[a-f0-9]{64}$/.test(p.digest)||p.schema!==schemaVersion||p.tables!==names.length)
    throw Error('Invalid canonical archive seal');
  return Object.freeze({provider:p.provider,epoch:p.epoch,revision:p.revision,digest:p.digest,schema:p.schema,tables:p.tables});
}
// Keep the archive JSON top-level table-array format consumed by the
// existing encrypted backup reader. Serialize int64 and JSON values directly
// from validated canonical text, without ever parsing them through Number.
function rowText(name,input){
  const row=canonicalRow(name,input);
  const fields=Object.entries(schemas[name].columns).map(([key,type])=>{
    const value=row[key],base=type.replace(/\?$/,'');
    const encoded=value===null?'null':base==='int64'||base==='json'?value:
      base==='bytea'?JSON.stringify('\\x'+value):JSON.stringify(value);
    return JSON.stringify(key)+':'+encoded;
  });
  return '{'+fields.join(',')+'}';
}
function archiveText(captured,maxBytes){
  const parts=[];let bytes=0;
  function add(s){bytes+=Buffer.byteLength(s);if(bytes>maxBytes)throw Error('Snapshot size');parts.push(s);}
  add('{');
  for(const [index,name] of names.entries()){
    const data=captured.rows.get(name);
    if(!(data instanceof Map))throw Error('Missing schema');
    if(index)add(',');
    add(JSON.stringify(name)+':[');
    // Primary keys and values are canonical, independent of provider SQL
    // row ordering. Sort by the encoded canonical key for stable archives.
    let first=true;
    for(const [,row] of [...data.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0)){
      if(!first)add(',');first=false;add(rowText(name,row.value));
    }
    add(']');
  }
  add('}');return parts.join('');
}
// The source router MUST run the callback under its own sealed-generation
// read guard and recheck the authority after the whole callback. The passed
// confirm function is local to that lock: do not call a public serial router
// method recursively. run is the already-authorized provider's read-only
// batch interface. No backup is returned if capture/confirmation fails.
async function exportPortableBackup({withSealedSource,budget=()=>false,maxBytes=10*1024*1024}={}){
  if(typeof withSealedSource!=='function'||typeof budget!=='function'||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>10*1024*1024)
    throw Error('Invalid portable archive source');
  let completed=null,entered=false;
  const result=await withSealedSource(async({proof:raw,run,confirm}={})=>{
    if(entered||typeof run!=='function'||typeof confirm!=='function')throw Error('Invalid sealed archive capture');
    entered=true;
    const proof=checkedProof(raw);
    if(await confirm(proof)!==true||!budget())throw Error('Archive authority unavailable');
    const captured=await inventory({provider:dialects[proof.provider],run},budget);
    if(captured.digest!==proof.digest||captured.rows.size!==proof.tables)throw Error('Canonical archive digest mismatch');
    const payload=archiveText(captured,maxBytes);
    if(await confirm(proof)!==true)throw Error('Archive authority changed');
    completed=Object.freeze({proof,payload,bytes:Buffer.byteLength(payload),rows:captured.count,archiveDigest:hash(payload)});
    return completed;
  });
  // Identity is deliberately checked: the caller cannot substitute a
  // different capture or claim that an unconfirmed/exporter error completed.
  if(!completed||result!==completed)throw Error('Sealed archive not confirmed');
  return Object.freeze({proof:completed.proof,bytes:completed.bytes,rows:completed.rows,
    archiveDigest:completed.archiveDigest,compressed:await gzip(completed.payload,{mtime:0})});
}
module.exports={exportPortableBackup};
