'use strict';
// Historical, encrypted archive metadata only. An RFC1952 FEXTRA subfield
// keeps the existing compressed JSON and CRC/trailer byte-for-byte identical;
// old readers still recover the same user data. Neither this record nor its
// HMAC/authenticated encryption establishes writer ownership.
const {createHash}=require('node:crypto');
const {promisify}=require('node:util');
const gunzip=promisify(require('node:zlib').gunzip);
const {schemas}=require('./cloud-portable');
const tables=Object.keys(schemas).sort(),MAX=10*1024*1024,EXTRA=2048;
const names=['Neon','Supabase'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const inputFields=['source','readProvider','epoch','cursor','nativeDigest','rawWitnessDigest','verifiedAt','tables'];
const receiptFields=['version','kind',...inputFields,'payloadDigest'];
function proofValid(p){
 return exact(p,inputFields)&&names.includes(p.source)&&names.includes(p.readProvider)&&dec(p.epoch)&&p.epoch!=='0'&&dec(p.cursor)&&
   hex(p.nativeDigest)&&hex(p.rawWitnessDigest)&&Number.isSafeInteger(p.verifiedAt)&&p.verifiedAt>0&&p.tables===tables.length;
}
function completePayload(payload){
 if(!Buffer.isBuffer(payload)||payload.length>MAX)return false;
 try{
   const value=JSON.parse(payload.toString('utf8'));
   return exact(value,tables)&&Object.values(value).every(Array.isArray);
 }catch{return false;}
}
function gzipHeader(bytes,flags){
 return Buffer.isBuffer(bytes)&&bytes.length>=18&&bytes[0]===0x1f&&bytes[1]===0x8b&&bytes[2]===8&&bytes[3]===flags;
}
function receiptOf(compressed,payload){
 // A distinct exact subfield, no ambiguous concatenation or competing
 // optional headers. Existing archives without receipt are simply unknown.
 if(!gzipHeader(compressed,4)||compressed.length<24)return null;
 try{
  const n=compressed.readUInt16LE(10),len=compressed.readUInt16LE(14);
  if(n<4||n>EXTRA||len!==n-4||compressed.length<12+n+8||compressed[12]!==0x59||compressed[13]!==0x54)return null;
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(compressed.subarray(16,16+len)),r=JSON.parse(raw);
  if(JSON.stringify(r)!==raw||!exact(r,receiptFields)||r.version!==1||r.kind!=='historical_legacy_seal_observation'||
     !hex(r.payloadDigest)||!completePayload(payload)||r.payloadDigest!==sha(payload))return null;
  const proof=Object.fromEntries(inputFields.map(k=>[k,r[k]]));
  return proofValid(proof)?Object.freeze(r):null;
 }catch{return null;}
}
async function attach(compressed,proof){
 if(!gzipHeader(compressed,0)||!proofValid(proof))return {compressed,attached:false};
 try{
  const payload=await gunzip(compressed,{maxOutputLength:MAX});
  if(!completePayload(payload))return {compressed,attached:false};
  const body=Buffer.from(JSON.stringify({version:1,kind:'historical_legacy_seal_observation',
    ...Object.fromEntries(inputFields.map(k=>[k,proof[k]])),payloadDigest:sha(payload)}),'utf8');
  if(body.length>EXTRA-4)return {compressed,attached:false};
  const header=Buffer.from(compressed.subarray(0,10));header[3]=4;
  const extra=Buffer.alloc(6);extra.writeUInt16LE(body.length+4,0);extra[2]=0x59;extra[3]=0x54;extra.writeUInt16LE(body.length,4);
  const next=Buffer.concat([header,extra,body,compressed.subarray(10)]);
  // Compatibility is exact: the data deflate bytes and trailer are not
  // regenerated or modified; verify own receipt before encryption.
  if(!receiptOf(next,payload))return {compressed,attached:false};
  return {compressed:next,attached:true};
 }catch{return {compressed,attached:false};}
}
module.exports={attach,receiptOf};
