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
 function seal({before,after,from,to,reply=null}){
  const a=pin(from),b=pin(to),aad=context(a,b);
  const old=validateCaptured(before),next=validateCaptured(after);
  if(old.digest!==a.digest||next.digest!==b.digest)throw fail();
  const changes=[];
  for(const name of names){
   const source=old.rows.get(name),target=next.rows.get(name);
   for(const id of source.keys())if(!target.has(id))changes.push([name,id,null]);
   for(const [id,row] of target)if(source.get(id)?.digest!==row.digest)changes.push([name,id,row]);
  }
  const raw=JSON.stringify({changes,digests:next.digests,count:next.count,reply});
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
  return {head:to,reply:body.reply??null,data:validateCaptured({rows,digests:body.digests,count:body.count,digest:to.digest})};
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
 function verify(base,from,entry,expected){
  const data=validateCaptured(base),start=pin(from);
  if(data.digest!==start.digest)throw fail();
  const verified=apply(data,start,entry);
  if(!same(verified.head,pin(expected)))throw fail();
  return verified.reply;
 }
 return Object.freeze({seal,restore,verify});
}
module.exports={createJournalRecovery};

// The base belongs to a previously retained checkpoint. Recovery after a
// lost native response can therefore regenerate the same delta without
// repeating the write. Storage may return an older encryption of that delta.
const retainers=new WeakSet();
function createRecoveryRetention({key,loadBase,putIfAbsent,read,verifyPin,budget}){
 if(![loadBase,putIfAbsent,read,verifyPin,budget].every(fn=>typeof fn==='function'))throw fail();
 const recovery=createJournalRecovery(key);
 const retain=async function retain({log,db,lease,state,rows,readOnly=false}){
  const {isNativeDoWriteLog}=require('./cloud-native-do-write-log');
  if(!(isNativeDoWriteLog(log)||require('./cloud-native-quorum-log').isQuorumLog(log))||state?.state!=='result'||budget()!==true)throw fail();
  const {slot,authorityNamespace}=log,b=slot.binding;
  if(slot.operation.type!=='named-batch'||authorityNamespace!==lease.namespace||
     b.ownerProvider!==lease.provider||b.ownerResourceDigest!==lease.resourceDigest||b.ownerEpoch!==lease.epoch)throw fail();
  const receipt=slot.decodeResult(state.resultHead,state.intentHead).nativeResult;
  if(receipt.revision!==lease.revision)throw fail();
  const common={namespace:authorityNamespace,generation:b.generation,epoch:b.ownerEpoch,authorityDigest:b.authorityDigest};
  const predecessor=Object.freeze({...common,index:slot.floor.index,headDigest:slot.floor.headDigest,
    revision:slot.operation.batch.baseRevision});
  const {data,digest}=await loadBase(predecessor);
  const from=pin({...predecessor,digest});
  if(await verifyPin(from)!==true)throw fail();
  const after=await db.capture(lease,budget);
  const to=pin({...common,index:state.resultHead.index,headDigest:state.resultHead.headDigest,
    revision:lease.revision,digest:after.digest});
  const binding={handle:receipt.handle,operation:slot.operationDigest,grant:slot.grantSubjectDigest,intent:state.intentHead.headDigest};
  const count=slot.operation.batch.parameters.length;
  // PG can return native jsonb objects. Preserve only data that survives
  // the exact JSON round trip, including nested arrays and nulls.
  function portable(value,depth=0){
   if(depth>64)return false;
   if(value===null||typeof value==='string'||typeof value==='boolean')return true;
   if(typeof value==='number')return Number.isFinite(value)&&!Object.is(value,-0)&&(!Number.isInteger(value)||Number.isSafeInteger(value));
   if(typeof value!=='object'||Object.getOwnPropertySymbols(value).length)return false;
   if(Array.isArray(value)){
    for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i)||!portable(value[i],depth+1))return false;
    return Object.keys(value).length===value.length;
   }
   return [Object.prototype,null].includes(Object.getPrototypeOf(value))&&
    Object.values(value).every(v=>portable(v,depth+1));
  }
  const valid=result=>require('./cloud-atomic').batchResults(result,count)&&portable(result);
  // Results are retained inside the encrypted image. A native receipt
  // alone can drain an uncertain slot but never invent RETURNING rows.
  const reply=valid(rows)?{binding,rows}:null;
  if(!readOnly){
   const entry=recovery.seal({before:data,after,from,to,reply});
   if(budget()!==true)throw fail();
   await putIfAbsent(to,entry);
  }
  if(budget()!==true)throw fail();
  const saved=await read(to);
  if(!same(pin(saved.to),to))throw fail();
  const stored=recovery.verify(data,from,saved,to);
  if(stored!==null&&(!same(stored.binding,binding)||!valid(stored.rows)))throw fail();
  if(reply!==null&&!same(stored,reply))throw fail();
  if(await verifyPin(to)!==true)throw fail();
  return Object.freeze({...to,rows:stored?.rows??null});
 };
 retainers.add(retain);return retain;
}
module.exports.createRecoveryRetention=createRecoveryRetention;
module.exports.isRecoveryRetention=value=>retainers.has(value);
