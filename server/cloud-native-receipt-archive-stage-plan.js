'use strict';
// Immutable source-only staging plan. No DB/authority callbacks, router,
// execution API, stage publication, compaction or ACK. A future executor MUST
// prove actual guarded source capture and cross-epoch same-owner witness CAS.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {createNativeReceiptArchiveCodec,MAX_HOT,MAX_SEGMENT}=require('./cloud-native-receipt-archive-codec');
const {prepareReceiptHistory}=require('./cloud-native-receipt-history-candidate');
const fail=()=>Object.assign(Error('Native receipt archive stage unconfirmed'),{code:'NATIVE_ARCHIVE_STAGE_UNCONFIRMED'});
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const exact=(x,f)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===f.length&&f.every(k=>Object.hasOwn(x,k));
const eq=(a,b)=>canonicalJson(JSON.stringify(a))===canonicalJson(JSON.stringify(b));
const plans=new WeakSet();
function stagePlan({candidate,receiptKey,archiveKey,namespace}={}){
 if(!exact(candidate,['segment','evidence','independentAcceptance','publicationAuthorized','pruneAllowed','applicationAck'])||
    !['independentAcceptance','publicationAuthorized','pruneAllowed','applicationAck'].every(k=>candidate[k]===false))throw fail();
 const s=candidate.segment;
 if(!exact(s,['name','raw','checkpoint','entriesDigest','pointers','pointerSetDigest','productionEligible','pruneAllowed'])||
    s.productionEligible!==false||s.pruneAllowed!==false)throw fail();
 // Reauthenticate the actual immutable encrypted segment and every embedded
 // historical native receipt. Candidate shape is not proof of current source.
 const codec=createNativeReceiptArchiveCodec({key:archiveKey,namespace}),opened=codec.openSegment(s.name,s.raw);
 if(!eq(opened.checkpoint,s.checkpoint)||opened.entriesDigest!==s.entriesDigest||opened.pointerSetDigest!==s.pointerSetDigest)throw fail();
 const {checkpoint,entries}=opened;
 const checked=prepareReceiptHistory({receiptKey,archiveKey,namespace,checkpoint,entries});
 if(!eq(checked.evidence,candidate.evidence))throw fail();
 const epoch=BigInt(checkpoint.epoch),revision=BigInt(checkpoint.revision);
 if(epoch>=BigInt(Number.MAX_SAFE_INTEGER)||revision>=9223372036854775807n)throw fail();
 // Frozen sealed legacy source must advance epoch before staging a write.
 // Prior raw witness digest is historical, not a new authority proof.
 const activeEpoch=String(epoch+1n),resultRevision=String(revision+1n);
 const names=Object.freeze(entries.map(e=>e.name)),originals=Object.freeze(entries.map(e=>e.raw));
 const op=(sql,params)=>Object.freeze({sql,params:Object.freeze(params)});
 const read=op(`SELECT g.epoch::text AS epoch,g.revision::text AS revision,g.phase,g.digest,
  (SELECT jsonb_agg(jsonb_build_object('name',r.name,'raw',CASE WHEN octet_length(r.data::text)<=$3::int THEN r.data::text END) ORDER BY r.name COLLATE "C")::text
   FROM ytmr_private_config_v1 r WHERE r.name=ANY($1::text[])) AS originals,
  EXISTS(SELECT FROM ytmr_private_config_v1 r WHERE r.name=$2) AS segment_exists,
  (SELECT CASE WHEN octet_length(r.data::text)<=$4::int THEN r.data::text END FROM ytmr_private_config_v1 r WHERE r.name=$2) AS segment_raw
  FROM ytmr_writer_guard g WHERE g.id=1 FOR UPDATE`,[names,s.name,MAX_HOT,MAX_SEGMENT]);
 // One INSERT. Real legacy BEFORE STATEMENT trigger checks active epoch,
 // increments guard revision by one, wipes digest, even if zero rows insert.
 // Preflight must lock/check exact base prior to this statement. Do NOT
 // compare prior revision in INSERT predicate after trigger runs.
 const insert=op(`WITH expected AS (SELECT name,raw FROM unnest($1::text[],$2::text[]) AS e(name,raw)),
  matched AS (SELECT count(*) AS n FROM expected e JOIN ytmr_private_config_v1 r ON r.name=e.name WHERE r.data=e.raw::jsonb)
  INSERT INTO ytmr_private_config_v1(name,data)
  SELECT $3,$4::jsonb WHERE current_setting('ytmr.writer_epoch',true)=$5
   AND (SELECT n FROM matched)=cardinality($1::text[])
  ON CONFLICT(name) DO NOTHING RETURNING name,data::text AS raw`,[names,originals,s.name,s.raw,activeEpoch]);
 function readback(result,after){
  const r=Array.isArray(result)&&result.length===1&&Object.hasOwn(result,0)?result[0]:null;
  if(!exact(r,['epoch','revision','phase','digest','originals','segment_exists','segment_raw'])||r.epoch!==activeEpoch||r.phase!=='active'||
   r.revision!==(after?resultRevision:checkpoint.revision)||r.digest!==(after?'':checkpoint.digest)||typeof r.originals!=='string')throw fail();
  const observed=JSON.parse(r.originals);
  if(!Array.isArray(observed)||observed.length!==entries.length)throw fail();
  for(let i=0;i<entries.length;i++){
   const item=observed[i];
   if(!exact(item,['name','raw'])||item.name!==entries[i].name||typeof item.raw!=='string'||Buffer.byteLength(item.raw)>MAX_HOT||
      canonicalJson(item.raw)!==entries[i].raw)throw fail();
  }
  if(after){
   if(r.segment_exists!==true||typeof r.segment_raw!=='string'||Buffer.byteLength(r.segment_raw)>MAX_SEGMENT||canonicalJson(r.segment_raw)!==s.raw)throw fail();
  }else if(r.segment_exists!==false||r.segment_raw!==null)throw fail();
  return true;
 }
 function verifyInsert(rows){
  const r=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!exact(r,['name','raw'])||r.name!==s.name||typeof r.raw!=='string'||Buffer.byteLength(r.raw)>MAX_SEGMENT||canonicalJson(r.raw)!==s.raw)throw fail();
  return true;
 }
 const result=Object.freeze({
  sourceCheckpoint:checkpoint,segmentName:s.name,segmentDigest:sha(s.raw),
  expectedActivation:Object.freeze({owner:checkpoint.owner,resourceDigest:checkpoint.resourceDigest,priorEpoch:checkpoint.epoch,epoch:activeEpoch,
   baseRevision:checkpoint.revision,priorNativeDigest:checkpoint.digest,resultRevision,requiresCrossEpochAuthorityProof:true}),
  // Execute all three in one actual guarded transaction; any verification
  // failure MUST roll back, including zero-row INSERT and trigger side effect.
  preflight:read,insert,postflight:read,verifyPreflight:rows=>readback(rows,false),verifyInsert,verifyPostflight:rows=>readback(rows,true),
  sourceMembershipVerified:false,productionEligible:false,publicationAuthorized:false,pruneAllowed:false,applicationAck:false
 });
 plans.add(result);return result;
}
module.exports={createLegacyNativeReceiptArchiveStagePlan:stagePlan,isLegacyNativeReceiptArchiveStagePlan:x=>plans.has(x)};
