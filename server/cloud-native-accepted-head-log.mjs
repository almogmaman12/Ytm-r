// Independent append-only native PG head finalization. Existing AES-GCM
// archive codec and independently pinned Ed25519 verifier; no private key,
// generic SQL, auto DDL, election, lease, application ACK or authority.
import {createHash,createPublicKey,verify} from 'node:crypto';
import postgres from './cloud-postgres.js';
import archiveCodec from './cloud-archive-codec.js';
import {isNativeIndependentCoordination} from './cloud-independent-coordination.mjs';
import {checkTransition} from './cloud-witness-journal.mjs';
const TABLE='ytmr_coordination_private.accepted_head_log';
const MAX=9223372036854775807n,MAX_RAW=256*1024,MAX_CIPHER=192*1024;
const sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const int=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=MAX;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const fail=()=>Object.assign(Error('Native accepted head conflict'),{code:'ACCEPTED_HEAD_CONFLICT'});
const unavailable=()=>Error('Native accepted head unavailable');
const proofKeys=['version','kind','namespace','generation','membershipDigest','pinDigest','slot','priorHeadDigest','decisionReceiptDigest','candidateDigest','ciphertextDigest','archiveDomain','archiveResourceDigest','archivePublicationDigest','logDomain','logResourceDigest','issuedAt','expiresAt'];
function canonical(raw,max=MAX_RAW){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();
 let v;try{v=JSON.parse(raw);}catch{throw fail();}
 if(JSON.stringify(v)!==raw)throw fail();return v;
}
function cipherOK(x){return typeof x==='string'&&x.length>=40&&x.length<=MAX_CIPHER&&x.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(x)&&Buffer.from(x,'base64').toString('base64')===x;}
function receiptOK(r,p){
 if(!exact(r,['kind','membershipDigest','slot','pinDigest','priorAcceptedHeadDigest','ballot','value','accepted','certificate','productionEligible','authorityGranted','applicationAck','receiptDigest'])||r.kind!=='native-pending-election-receipt-v1'||r.membershipDigest!==p.membershipDigest||r.slot!==p.slot||r.pinDigest!==p.pinDigest||r.priorAcceptedHeadDigest!==p.priorAcceptedHeadDigest||r.productionEligible!==false||r.authorityGranted!==false||r.applicationAck!==false||!hex(r.receiptDigest)||typeof r.value!=='string'||Buffer.byteLength(r.value)>16384)throw fail();
 let next;try{({next}=checkTransition(p.priorAuthorityRaw,r.value,p.namespace));}catch{throw fail();}
 if(next.phase!=='pending'||next.index!==p.index||next.epoch!==p.epoch||next.owner!==r.certificate?.owner||
  !exact(r.ballot,['round','proposer'])||!int(r.ballot.round)||!hex(r.ballot.proposer)||!Array.isArray(r.accepted)||r.accepted.length<2||r.accepted.length>3||
  new Set(r.accepted).size!==r.accepted.length||!r.accepted.every(domain=>p.voters.some(v=>v.domain===domain)))throw fail();
 const c=r.certificate;
 if(!exact(c,['kind','slot','pinDigest','membershipDigest','priorAcceptedHeadDigest','predecessorDigest','rawDigest','index','epoch','owner','checkpointDigest','transferId','productionEligible','authorityGranted','applicationAck'])||
  c.kind!=='native-pending-election-value-v1'||c.slot!==p.slot||c.pinDigest!==p.pinDigest||c.membershipDigest!==p.membershipDigest||c.priorAcceptedHeadDigest!==p.priorAcceptedHeadDigest||
  c.predecessorDigest!==p.predecessorDigest||c.checkpointDigest!==next.checkpoint.digest||c.transferId!==next.transfer.id||c.productionEligible!==false||c.authorityGranted!==false||c.applicationAck!==false)throw fail();
 const {receiptDigest,...body}=r;if(digest(body)!==receiptDigest||r.certificate?.rawDigest!==sha(r.value)||r.certificate?.index!==p.index||r.certificate?.epoch!==p.epoch||!['Neon','Supabase'].includes(r.certificate?.owner))throw fail();
}
function verifierKey(pem,fingerprint){
 if(typeof pem!=='string'||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(pem)||!hex(fingerprint))throw unavailable();
 let k;try{k=createPublicKey(pem);}catch{throw unavailable();}
 if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({format:'pem',type:'spki'})!==pem||sha(k.export({format:'der',type:'spki'}))!==fingerprint)throw unavailable();return k;
}
export function createNativeAcceptedHeadLog({coordination,endpoint,retainedHead,crypt,verificationKey,verificationKeyDigest,verifyRetainedHead,verifyArchiveReadback,reserve,now=Date.now}={}){
 if(!isNativeIndependentCoordination(coordination)||!postgres.isEndpoint(endpoint)||!['Neon','Supabase'].includes(endpoint.name)||!archiveCodec.isArchiveCodec(crypt)||![verifyRetainedHead,verifyArchiveReadback,reserve,now].every(x=>typeof x==='function'))throw unavailable();
 const p=coordination.pin,domain=endpoint.name,resource=postgres.endpointResourceDigest(endpoint);
 if(!hex(resource)||p.voters.find(v=>v.domain===domain)?.resourceDigest!==resource)throw unavailable();
 const key=verifierKey(verificationKey,verificationKeyDigest),transaction=endpoint.transaction.bind(endpoint);
 if(!exact(retainedHead,['index','authorityDigest','headDigest','raw'])||!int(retainedHead.index)||BigInt(retainedHead.index)+1n!==BigInt(p.index)||retainedHead.authorityDigest!==p.predecessorDigest||retainedHead.headDigest!==p.priorAcceptedHeadDigest||
   typeof retainedHead.raw!=='string'||Buffer.byteLength(retainedHead.raw)>MAX_RAW||sha(retainedHead.raw)!==retainedHead.headDigest)throw unavailable();
 // Externally retained genuine predecessor only. Never derive genesis from
 // an active legacy checkpoint or seed a missing/deleted/rolled-back row.
 const floor=freeze({index:retainedHead.index,authorityDigest:retainedHead.authorityDigest,headDigest:retainedHead.headDigest,raw:retainedHead.raw});canonical(floor.raw);
 const context=r=>JSON.stringify(['ytmr-native-accepted-head-archive-v1',p.namespace,p.generation,p.membershipDigest,p.slot,p.priorAcceptedHeadDigest,r.receiptDigest]);
 let seenNext=null,poison=false,attempted=false,tail=Promise.resolve();
 const serial=fn=>{const q=tail.then(async()=>{if(poison)throw fail();try{return await fn();}catch(e){if(e?.code==='ACCEPTED_HEAD_CONFLICT')poison=true;throw e;}});tail=q.catch(()=>{});return q;};
 const verifyFloor=async()=>{if(await verifyRetainedHead(freeze({pin:p,retainedHead:floor,logDomain:domain,logResourceDigest:resource,verificationKeyDigest}))!==true)throw unavailable();};
 const reserveFor=async kind=>{if(await reserve(freeze({kind,provider:domain,resourceDigest:resource,namespace:p.namespace,generation:p.generation,maxTransactions:kind==='append'?2:1,maxInsertRows:kind==='append'?1:0}))!==true)throw unavailable();};
 function sealPendingReceipt(receipt){
  receiptOK(receipt,p);
  if(receipt.certificate.owner===domain)throw unavailable(); // independent from proposed owner
  const raw=JSON.stringify(receipt);if(Buffer.byteLength(raw)>128*1024)throw unavailable();
  const ciphertext=crypt.seal(Buffer.from(raw),context(receipt));if(!cipherOK(ciphertext))throw unavailable();return ciphertext;
 }
 function evidenceBody(receipt,ciphertext,archive,issuedAt,expiresAt){
  receiptOK(receipt,p);
  if(receipt.certificate.owner===domain||!cipherOK(ciphertext)||!exact(archive,['domain','resourceDigest','publicationDigest'])||archive.domain===domain||
    p.voters.find(v=>v.domain===archive.domain)?.resourceDigest!==archive.resourceDigest||!hex(archive.publicationDigest)||
    !Number.isSafeInteger(issuedAt)||issuedAt<=0||!Number.isSafeInteger(expiresAt)||expiresAt<=issuedAt||expiresAt-issuedAt>300000)throw unavailable();
  return JSON.stringify({version:1,kind:'native-pending-head-finalization-v1',namespace:p.namespace,generation:p.generation,membershipDigest:p.membershipDigest,pinDigest:p.pinDigest,slot:p.slot,priorHeadDigest:p.priorAcceptedHeadDigest,decisionReceiptDigest:receipt.receiptDigest,candidateDigest:sha(receipt.value),ciphertextDigest:sha(ciphertext),archiveDomain:archive.domain,archiveResourceDigest:archive.resourceDigest,archivePublicationDigest:archive.publicationDigest,logDomain:domain,logResourceDigest:resource,issuedAt,expiresAt});
 }
 function signed(envelope,receipt,ciphertext,{fresh=false}={}){
  if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||! /^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
  const b=canonical(envelope.body,16384),sig=Buffer.from(envelope.signature,'base64url');
  if(!exact(b,proofKeys)||sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig))throw fail();
  const archived={domain:b.archiveDomain,resourceDigest:b.archiveResourceDigest,publicationDigest:b.archivePublicationDigest};
  if(evidenceBody(receipt,ciphertext,archived,b.issuedAt,b.expiresAt)!==envelope.body)throw fail();
  const at=now();if(!Number.isSafeInteger(at)||b.issuedAt>at||fresh&&at>=b.expiresAt)throw unavailable();
  return b;
 }
 function decrypt(ciphertext,receiptDigest){
  if(!cipherOK(ciphertext)||!hex(receiptDigest))throw fail();
  let raw;try{raw=crypt.open(ciphertext,context({receiptDigest})).toString('utf8');}catch{throw fail();}
  const r=canonical(raw,128*1024);receiptOK(r,p);if(r.receiptDigest!==receiptDigest||r.certificate.owner===domain)throw fail();return r;
 }
 function parseNext(raw,headDigest,authorityDigest){
  if(sha(raw)!==headDigest)throw fail();const v=canonical(raw);
  if(!exact(v,['version','kind','namespace','generation','membershipDigest','slot','index','priorHeadDigest','authorityDigest','decisionReceiptDigest','ciphertext','signedProof'])||
   v.version!==1||v.kind!=='native-accepted-pending-head-v1'||v.namespace!==p.namespace||v.generation!==p.generation||v.membershipDigest!==p.membershipDigest||v.slot!==p.slot||v.index!==p.index||v.priorHeadDigest!==floor.headDigest||v.authorityDigest!==authorityDigest)throw fail();
  const receipt=decrypt(v.ciphertext,v.decisionReceiptDigest);if(sha(receipt.value)!==authorityDigest)throw fail();signed(v.signedProof,receipt,v.ciphertext);
  return freeze({index:p.index,authorityDigest,headDigest,raw,receiptDigest:v.decisionReceiptDigest});
 }
 function row(r){
  if(!exact(r,['index','authorityDigest','headDigest','raw'])||!int(r.index)||!hex(r.authorityDigest)||!hex(r.headDigest)||typeof r.raw!=='string'||Buffer.byteLength(r.raw)>MAX_RAW||sha(r.raw)!==r.headDigest)throw fail();return r;
 }
 async function latest(q){
  const rows=await q('SELECT idx::text AS "index",authority_digest AS "authorityDigest",head_digest AS "headDigest",CASE WHEN octet_length(record_raw)<=$3 THEN record_raw END AS raw FROM '+TABLE+' WHERE namespace=$1 AND generation=$2 ORDER BY idx DESC LIMIT 2',[p.namespace,p.generation,MAX_RAW]);
  if(!Array.isArray(rows)||rows.length<1||rows.length>2)throw fail();
  const first=row(rows[0]);
  if(first.index===floor.index){
   if(JSON.stringify(first)!==JSON.stringify(floor)||seenNext||rows[1]&&BigInt(row(rows[1]).index)>=BigInt(floor.index))throw fail();
   return floor;
  }
  if(first.index!==p.index||rows.length!==2||JSON.stringify(row(rows[1]))!==JSON.stringify(floor))throw fail();
  const next=parseNext(first.raw,first.headDigest,first.authorityDigest);
  if(seenNext&&seenNext.headDigest!==next.headDigest)throw fail();seenNext=next;return next;
 }
 async function primary(q,write=false){
  const r=await q("SELECT pg_is_in_recovery() AS recovering,current_setting('transaction_read_only') AS read_only");
  if(r?.length!==1||r[0].recovering!==false||r[0].read_only!=='off')throw unavailable();
  if(write){await q("SET LOCAL synchronous_commit='on'");const c=await q("SELECT current_setting('synchronous_commit') AS sync");if(c?.length!==1||c[0].sync!=='on')throw unavailable();}
 }
 const readNative=()=>transaction(async q=>{await primary(q);return latest(q);});
 const outcome=x=>freeze({head:x,localNativeReadbackConfirmed:true,productionEligible:false,authorityGranted:false,applicationAck:false,independentAuthorityActivated:false});
 function read(){return serial(async()=>{await verifyFloor();await reserveFor('read');const actual=await readNative();await verifyFloor();return outcome(actual);});}
 function append({receipt,ciphertext,signedProof}={}){
  // Snapshot exact input before waiting on another operation.
  receipt=freeze(structuredClone(receipt));signedProof=freeze(structuredClone(signedProof));
  return serial(async()=>{
   // Never regenerate encryption or signed proof after unknown COMMIT.
   receiptOK(receipt,p);
   const opened=decrypt(ciphertext,receipt.receiptDigest);if(JSON.stringify(opened)!==JSON.stringify(receipt))throw fail();
   const b=signed(signedProof,receipt,ciphertext,{fresh:true});
   const raw=JSON.stringify({version:1,kind:'native-accepted-pending-head-v1',namespace:p.namespace,generation:p.generation,membershipDigest:p.membershipDigest,slot:p.slot,index:p.index,priorHeadDigest:floor.headDigest,authorityDigest:sha(receipt.value),decisionReceiptDigest:receipt.receiptDigest,ciphertext,signedProof});
   if(Buffer.byteLength(raw)>MAX_RAW)throw unavailable();const headDigest=sha(raw),authorityDigest=sha(receipt.value);
   await verifyFloor();
   // Actual native election receipt majority readback, only when finalizing
   // a new pending writer decision. No majority query on ordinary log read.
   if(await coordination.verifyElectionReceipt(receipt)!==true)throw unavailable();
   const archive=freeze({domain:b.archiveDomain,resourceDigest:b.archiveResourceDigest,publicationDigest:b.archivePublicationDigest,ciphertextDigest:b.ciphertextDigest,decisionReceiptDigest:b.decisionReceiptDigest});
   const archiveProof=async()=>{if(await verifyArchiveReadback(archive,ciphertext)!==true)throw unavailable();signed(signedProof,receipt,ciphertext,{fresh:true});};
   await archiveProof();await reserveFor('append');
   const result=await transaction(async q=>{
    await primary(q,true);const old=await latest(q);
    // No FOR UPDATE: the immutable log runtime role has ONLY SELECT and
    // INSERT. Native unique conditional INSERT below serializes competing
    // append attempts to the same exact next index without UPDATE grants.
    if(old.index===p.index){if(old.headDigest!==headDigest)throw fail();return old;}
    if(attempted)throw unavailable();attempted=true;
    const rows=await q('INSERT INTO '+TABLE+'(namespace,generation,idx,authority_digest,head_digest,record_raw) SELECT $1,$2,$3::bigint,$4,$5,$6 WHERE EXISTS(SELECT 1 FROM '+TABLE+' WHERE namespace=$1 AND generation=$2 AND idx=$7::bigint AND head_digest=$8 AND record_raw=$9) AND NOT EXISTS(SELECT 1 FROM '+TABLE+' WHERE namespace=$1 AND generation=$2 AND idx>$7::bigint) ON CONFLICT(namespace,generation,idx) DO NOTHING RETURNING idx::text AS "index",head_digest AS "headDigest"',[p.namespace,p.generation,p.index,authorityDigest,headDigest,raw,floor.index,floor.headDigest,floor.raw]);
    if(rows?.length!==1||rows[0].index!==p.index||rows[0].headDigest!==headDigest)throw unavailable();
    return {index:p.index,authorityDigest,headDigest,raw,receiptDigest:receipt.receiptDigest};
   });
   // Only native COMMIT success advances this process floor. A lost commit
   // ACK returns no result; later read resolves exact durable head.
   seenNext=result;const actual=await readNative();await verifyFloor();await archiveProof();
   if(await coordination.verifyElectionReceipt(receipt)!==true)throw unavailable();
   if(actual.headDigest!==headDigest)throw fail();
   return freeze({...outcome(actual),independentArchiveReadbackConfirmed:true,nativeDecisionReadbackConfirmed:true,independentLogAppendConfirmed:true});
  });
 }
 return Object.freeze({sealPendingReceipt,evidenceBody,append,read,productionEligible:false,authorityGranted:false,applicationAck:false});
}
