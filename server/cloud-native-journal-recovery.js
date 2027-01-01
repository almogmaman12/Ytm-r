'use strict';
// Portable post-images for replay without re-running application statements,
// clocks, generated tokens, increments or authorization side effects. Recovery
// always ends in a guarded shadow. A separate owner transfer is mandatory.
const {createHash,hkdfSync}=require('node:crypto');
const {codec}=require('./cloud-archive-codec');
const {validateCaptured}=require('./cloud-checkpoints');
const {recoverPortable}=require('./cloud-portable-recovery');
const {schemaVersion,schemas}=require('./cloud-portable');
const names=Object.keys(schemas).sort();
const hash=v=>createHash('sha256').update(v).digest('hex');
const fail=()=>Error('Journal recovery unconfirmed');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const decimal=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function pin(p){
 if(!p||![p.namespace,p.generation,p.headDigest,p.authorityDigest,p.digest].every(hex)||
    ![p.index,p.epoch,p.revision].every(decimal)||p.epoch==='0'||p.index==='0')throw fail();
 const {namespace,generation,headDigest,authorityDigest,index,epoch,revision,digest}=p;
 return Object.freeze({namespace,generation,headDigest,authorityDigest,index,epoch,revision,digest});
}
function context(a,b){
 if(a.namespace!==b.namespace||a.generation!==b.generation||a.epoch!==b.epoch||
    a.authorityDigest!==b.authorityDigest||a.headDigest===b.headDigest||
    BigInt(a.index)+2n!==BigInt(b.index)||BigInt(a.revision)+1n!==BigInt(b.revision))throw fail();
 return JSON.stringify(['ytmr-journal-row-images-v1',schemaVersion,a,b]);
}
function createJournalRecovery(key){
 if(!Buffer.isBuffer(key)||key.length!==32||key.every(x=>x===0))throw fail();
 const cipher=codec(hkdfSync('sha256',key,'ytmr-native-journal-recovery-v1','portable-images',32));
 function seal({before,after,from,to}){
  const a=pin(from),b=pin(to),aad=context(a,b);
  const old=validateCaptured(before),next=validateCaptured(after);
  if(old.digest!==a.digest||next.digest!==b.digest)throw fail();
  const changes=[];
  for(const name of names){
   const source=old.rows.get(name),target=next.rows.get(name);
   for(const id of source.keys())if(!target.has(id))changes.push([name,id,null]);
   for(const [id,row] of target)if(source.get(id)?.digest!==row.digest)changes.push([name,id,row]);
  }
  const raw=JSON.stringify({changes,digests:next.digests,count:next.count});
  if(Buffer.byteLength(raw)>64*1024*1024)throw fail();
  return Object.freeze({to:b,ciphertext:cipher.seal(raw,aad)});
 }
 function apply(base,from,entry){
  const to=pin(entry.to),aad=context(from,to),text=entry.ciphertext;
  if(typeof text!=='string'||text.length>90*1024*1024||Buffer.from(text,'base64').toString('base64')!==text)throw fail();
  let body;
  try{body=JSON.parse(cipher.open(text,aad).toString());}catch{throw fail();}
  const rows=base.rows;
  for(const [name,id,item] of body.changes){
   const table=rows.get(name);
   if(!table)throw fail();
   if(item===null){if(!table.delete(id))throw fail();}
   else table.set(id,item);
  }
  return {head:to,data:validateCaptured({rows,digests:body.digests,count:body.count,digest:to.digest})};
 }
 async function restore({base,from,entries,latest,verifyLatest,budget,target,authorizeTarget}){
  let head=pin(from),data=validateCaptured(base);
  const end=pin(latest);
  const confirm=async()=>await verifyLatest(end)===true;
  if(data.digest!==head.digest||!Array.isArray(entries)||entries.length>2048||
     !budget()||!await confirm())throw fail();
  for(const entry of entries){
   if(!budget())throw fail();
   ({head,data}=apply(data,head,entry));
  }
  if(!same(head,end)||!await confirm())throw fail();
  const proof={ready:true,epoch:end.epoch,cursor:end.revision,digest:end.digest,schema:schemaVersion};
  const result=await recoverPortable({capture:async()=>({data,proof}),confirm,target,authorizeTarget,budget});
  if(!await confirm())throw fail();
  return result;
 }
 return Object.freeze({seal,restore});
}
module.exports={createJournalRecovery};
