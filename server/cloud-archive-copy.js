'use strict';
// Secondary archive transport. The server caller supplies a trusted Supabase
// source reader and the current Turso Hrana atomic adapter. No network setup,
// provider credentials, raw client input, or production election authority.
const {createHash}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex');
const TABLE='ytmr_layout_replica_v1';
const PART=393216,MAX_PARTS=36,MAX_BYTES=PART*MAX_PARTS,MAX_CALLS=4*MAX_PARTS+16;
const SLOT=/^snapshot-[0-6]\.gz\.enc$/;
const DIGEST=/^[a-f0-9]{64}$/;
const stmt=(sql,params=[])=>({sql,params});
const manifestKey=path=>sha('archive-manifest-v2:'+path);
const stageKey=path=>sha('archive-stage-v2:'+path);
const previousKey=path=>sha('archive-previous-v2:'+path);
const partKey=(path,generation,n)=>sha('archive-v2:'+path+':'+generation+':'+n);
const context=path=>'ytmr-archive-proof-v2:'+path;
const fields=['version','source','path','savedAt','digest','bytes','parts','generation'];
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
function timestamp(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value)||value.startsWith('0000'))return false;
  const ms=Date.parse(value);
  return Number.isFinite(ms)&&new Date(ms).toISOString()===value.slice(0,23)+'Z';
}
function generation(p){return sha(JSON.stringify([p.path,p.savedAt,p.digest,p.bytes]));}
function parseProof(crypt,path,raw){
  if(raw===null||raw===undefined)return null;
  try{
    if(typeof raw!=='string'||raw.length>2048)throw Error();
    const p=JSON.parse(crypt.open(raw,context(path)).toString());
    if(!exact(p,fields)||p.version!==2||p.source!=='Supabase'||p.path!==path||!timestamp(p.savedAt)||!DIGEST.test(p.digest)||
      !Number.isSafeInteger(p.bytes)||p.bytes<1||p.bytes>MAX_BYTES||p.parts!==Math.ceil(p.bytes/PART)||p.generation!==generation(p))throw Error();
    return p;
  }catch{throw Error('Invalid authenticated archive proof');}
}
function payloadValid(value){
  return typeof value==='string'&&value.length>=28&&value.length<=MAX_BYTES&&value.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(value);
}
function proofFor(path,row){
  if(!SLOT.test(path)||!row||!payloadValid(row.payload)||!timestamp(row.savedAt))throw Error('Invalid source archive');
  const p={version:2,source:'Supabase',path,savedAt:row.savedAt,digest:sha(row.payload),bytes:row.payload.length,parts:Math.ceil(row.payload.length/PART)};
  return {...p,generation:generation(p)};
}
function sameVersion(a,b){return a&&b&&a.generation===b.generation;}
function order(current,source){
  if(!current)return;
  if(current.savedAt>source.savedAt)throw Error('Older source archive');
  if(current.savedAt===source.savedAt&&!sameVersion(current,source))throw Error('Conflicting source archive');
}
function readValue(id){return stmt('SELECT payload FROM '+TABLE+' WHERE id=?1',[id]);}
function getValue(result){
  if(!Array.isArray(result)||result.length>1||(result.length===1&&typeof result[0]?.payload!=='string'))throw Error('Archive read unconfirmed');
  return result[0]?.payload??null;
}
function guard(manifest,stage,previous,oldManifest,oldStage,oldPrevious){
  // This assertion AND every subsequent mutation are in the same atomic
  // Hrana transaction. A missing/mismatched stage/manifest aborts before write.
  const ddl='CREATE TABLE '+TABLE+' (id TEXT PRIMARY KEY, payload TEXT NOT NULL)';
  return stmt(`SELECT CASE WHEN (SELECT COUNT(*) FROM sqlite_schema WHERE type='table')<=1000 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='${TABLE}' AND sql=?7)
    AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND lower(tbl_name)='${TABLE}')
    AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND lower(tbl_name)='${TABLE}' AND sql IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) f
      WHERE s.type='table' AND (lower(s.name)='${TABLE}' OR lower(f."table")='${TABLE}'))
    AND (SELECT payload FROM ${TABLE} WHERE id=?1) IS ?2 AND (SELECT payload FROM ${TABLE} WHERE id=?3) IS ?4
    AND (SELECT payload FROM ${TABLE} WHERE id=?5) IS ?6
    THEN 1 ELSE json_extract('archive state changed','$') END AS fenced`,[manifest,oldManifest,stage,oldStage,previous,oldPrevious,ddl]);
}
function assertGuard(result){if(!Array.isArray(result)||result.length!==1||![1,'1'].includes(result[0]?.fenced))throw Error('Archive fence unconfirmed');}
const writeValue=(id,value)=>stmt('INSERT INTO '+TABLE+'(id,payload) VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',[id,value]);
const immutableValue=(id,value)=>stmt('INSERT INTO '+TABLE+'(id,payload) VALUES (?1,?2) ON CONFLICT(id) DO NOTHING',[id,value]);
const deleteValue=id=>stmt('DELETE FROM '+TABLE+' WHERE id=?1',[id]);
function deleteParts(path,p){
  return stmt('DELETE FROM '+TABLE+' WHERE id IN ('+Array.from({length:p.parts},(_,i)=>'?'+(i+1)).join(',')+')',
    Array.from({length:p.parts},(_,i)=>partKey(path,p.generation,i)));
}
function publicResult(status,p,extra={}){
  return {status,savedAt:p?.savedAt||null,parts:p?.parts||0,bytes:p?.bytes||0,eligible:false,...extra};
}
function createArchiveCopy({runAtomic,crypt,readSource,confirmSource,validateArchive,budget=()=>false,reserve}={}){
  if(typeof runAtomic!=='function'||typeof crypt?.open!=='function'||typeof crypt?.seal!=='function'||
    typeof readSource!=='function'||typeof confirmSource!=='function'||typeof validateArchive!=='function'||typeof budget!=='function'||(reserve!==undefined&&typeof reserve!=='function'))throw Error('Invalid archive copy dependencies');
  let active=null;
  async function operation(path){
    if(!SLOT.test(path))throw Error('Invalid archive slot');
    let calls=0;
    const run=async batch=>{
      if(++calls>MAX_CALLS||!budget())throw Error('Archive copy budget reserved');
      const results=await runAtomic(batch);
      if(!Array.isArray(results)||results.length!==batch.length||!results.every(Array.isArray))throw Error('Archive operation unconfirmed');
      return results;
    };
    const mKey=manifestKey(path),sKey=stageKey(path),pKey=previousKey(path);
    async function state(){
      const [m,s,b]=await run([readValue(mKey),readValue(sKey),readValue(pKey)]);
      const mRaw=getValue(m),sRaw=getValue(s),pRaw=getValue(b);
      const current=parseProof(crypt,path,mRaw),staged=parseProof(crypt,path,sRaw),previous=parseProof(crypt,path,pRaw);
      if(previous&&(!current||previous.savedAt>=current.savedAt)||staged&&current&&staged.savedAt<=current.savedAt)throw Error('Conflicting archive generations');
      return {mRaw,sRaw,pRaw,current,staged,previous};
    }
    async function checkedSource(p){
      // The callback must query the trusted primary Supabase backup row,
      // comparing exact slot, timestamp and payload hash. No fallback cache.
      if(await confirmSource({path,savedAt:p.savedAt,digest:p.digest,bytes:p.bytes})!==true)throw Error('Source archive changed');
    }
    async function verifiedRead(p,mRaw,sRaw,pRaw){
      const parts=[];
      for(let i=0;i<p.parts;i++){
        const [f,r]=await run([guard(mKey,sKey,pKey,mRaw,sRaw,pRaw),readValue(partKey(path,p.generation,i))]);assertGuard(f);
        const value=getValue(r),wanted=i===p.parts-1?p.bytes-PART*i:PART;
        if(typeof value!=='string'||value.length!==wanted)throw Error('Missing archive part');
        parts.push(value);
      }
      const value=parts.join('');
      if(!payloadValid(value)||value.length!==p.bytes||sha(value)!==p.digest)throw Error('Archive digest mismatch');
      await validateArchive(crypt,path,value);
      return true;
    }
    if(!budget())throw Error('Archive copy budget reserved');
    const source=await readSource(path),p=proofFor(path,source);
    // Existing archive encryption binds bytes to this slot. Validate it
    // before staging anything; decrypted contents never leave validation.
    await validateArchive(crypt,path,source.payload);
    await checkedSource(p);
    let {current,staged,previous,mRaw,sRaw,pRaw}=await state();
    order(current,p);order(staged,p);
    if(sameVersion(current,p)){
      if(reserve&&await reserve(p.parts)!==true)throw Error('Archive copy budget reserved');
      if(staged)throw Error('Unexpected stage with published archive');
      await verifiedRead(current,mRaw,null,pRaw);
      return publicResult('verified',p,{deduplicated:true,calls});
    }
    if(reserve&&await reserve(3*p.parts+3)!==true)throw Error('Archive copy budget reserved');
    if(staged&&sameVersion(staged,current))throw Error('Conflicting archive stage');
    if(!sameVersion(staged,p)){
      const next=crypt.seal(Buffer.from(JSON.stringify(p)),context(path));
      const changes=[guard(mKey,sKey,pKey,mRaw,sRaw,pRaw)];
      // Only delete authenticated, unpublished obsolete staging generation,
      // while atomically replacing its stage pointer. A stale uploader is
      // fenced before it can recreate or modify any discarded parts.
      if(staged)changes.push(deleteParts(path,staged));
      changes.push(writeValue(sKey,next));
      assertGuard((await run(changes))[0]);
      sRaw=next;staged=p;
    }
    for(let i=0;i<p.parts;i++){
      const part=source.payload.slice(i*PART,(i+1)*PART),id=partKey(path,p.generation,i);
      let result;
      try{
        result=await run([guard(mKey,sKey,pKey,mRaw,sRaw,pRaw),immutableValue(id,part),readValue(id)]);
      }catch{
        // Unknown write ACK: one independently fenced read only. Never
        // blindly replay the write. Retry of whole operation is resumable
        // from its authenticated persistent stage and immutable generation.
        const [f,r]=await run([guard(mKey,sKey,pKey,mRaw,sRaw,pRaw),readValue(id)]);assertGuard(f);
        if(getValue(r)!==part)throw Error('Archive part unconfirmed');
        continue;
      }
      assertGuard(result[0]);
      if(getValue(result[2])!==part)throw Error('Archive part conflict');
    }
    // Authenticate readback of every staged chunk, then ensure the source is
    // still the exact currently committed Supabase row before publication.
    await verifiedRead(p,mRaw,sRaw,pRaw);await checkedSource(p);
    const next=crypt.seal(Buffer.from(JSON.stringify(p)),context(path));
    const publish=[guard(mKey,sKey,pKey,mRaw,sRaw,pRaw),writeValue(mKey,next),deleteValue(sKey)];
    // Keep the prior published generation until a later verified publication.
    // Only the authenticated oldest generation is garbage-collected. All
    // pointer changes and bounded deletes share the same atomic CAS guard.
    if(current)publish.push(writeValue(pKey,mRaw));
    if(previous)publish.push(deleteParts(path,previous));
    try{assertGuard((await run(publish))[0]);}
    catch{
      // A lost manifest CAS acknowledgement may actually have committed.
      // Do not resend it. Independently inspect the published generation.
      const actual=await state();
      if(!sameVersion(actual.current,p)||actual.staged)throw Error('Archive publication unconfirmed');
      await verifiedRead(actual.current,actual.mRaw,null,actual.pRaw);
      return publicResult('verified',p,{deduplicated:false,calls});
    }
    await verifiedRead(p,next,null,current?mRaw:null);
    return publicResult('verified',p,{deduplicated:false,calls});
  }
  async function copy(path){
    if(active)throw Error('Archive copy already running');
    active=operation(path);
    try{return await active;}finally{active=null;}
  }
  return {copy};
}
async function readVerifiedArchive({runAtomic,crypt,path,validateArchive,readLegacy,previous=false,minimumSavedAt=null}={}){
  if(!SLOT.test(path)||typeof runAtomic!=='function'||typeof validateArchive!=='function'||(minimumSavedAt!==null&&!timestamp(minimumSavedAt)))throw Error('Invalid archive read');
  const mKey=previous?previousKey(path):manifestKey(path);
  const result=await runAtomic([readValue(mKey)]);
  const raw=getValue(result?.[0]);
  if(raw===null){
    // Legacy a:/b: manifest has no authenticated date. Preserve old recovery
    // compatibility but never promote or compare it as a dated v2 proof.
    if(previous||minimumSavedAt!==null||typeof readLegacy!=='function')throw Error('No verified archive');
    const value=await readLegacy(path);await validateArchive(crypt,path,value);
    return {value,legacy:true,savedAt:null,eligible:false};
  }
  const p=parseProof(crypt,path,raw),parts=[];
  // Optional durable high-water mark from an independently trusted caller
  // rejects rollback of otherwise valid old authenticated proof bytes.
  if(minimumSavedAt!==null&&p.savedAt<minimumSavedAt)throw Error('Archive proof rollback');
  for(let i=0;i<p.parts;i++){
    const read=await runAtomic([readValue(partKey(path,p.generation,i))]);
    const part=getValue(read?.[0]),wanted=i===p.parts-1?p.bytes-PART*i:PART;
    if(typeof part!=='string'||part.length!==wanted)throw Error('Missing archive part');
    parts.push(part);
  }
  const value=parts.join('');
  if(!payloadValid(value)||value.length!==p.bytes||sha(value)!==p.digest)throw Error('Archive digest mismatch');
  // No stale read result if concurrent publication garbage-collected old parts.
  if(getValue((await runAtomic([readValue(mKey)]))?.[0])!==raw)throw Error('Archive manifest changed');
  await validateArchive(crypt,path,value);
  return {value,legacy:false,savedAt:p.savedAt,eligible:false};
}
module.exports={createArchiveCopy,readVerifiedArchive,manifestKey,stageKey,previousKey,partKey,MAX_CALLS};
