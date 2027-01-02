// Native application journal storage and validation for the SAME independent
// authority DO. No AES key, decryption, signer, generic operation or SQL API.
// Only exact externally attested encrypted alert or named batch intent/result slots.
import {createHash,createHmac,hkdfSync,timingSafeEqual,createPublicKey,verify} from 'node:crypto';
import protocol from '../cloud-native-write-log-protocol.js';
import {verifyAdmissionDeadline,enforceAdmissionClock} from './native-app-admission-deadline-v2.mjs';
export const APP_PATH='/v1/native-independent-application-log';
const MAX_RAW=16384,MAX_PROOF=4096,MAX_INDEX=9223372036854775807n,MAX_APP_ROWS=4096n;
const owners=['Neon','Supabase','Cloudflare D1','Turso'];
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const pos=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=MAX_INDEX;
const hash=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const fail=()=>Error('Native application log unconfirmed');
const canonical=(raw,max=MAX_RAW)=>{if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let x;try{x=JSON.parse(raw);}catch{throw fail();}if(JSON.stringify(x)!==raw)throw fail();return x;};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const BINDING=['version','deploymentDigest','generation','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','journalDomain','journalResourceDigest','journalKeyDigest','operationHandle','operationCommitment'];
const HEAD=['index','authorityDigest','headDigest','raw'];
const ENTRY=['version','kind','namespace','generation','index','authorityDigest','priorHeadDigest','ciphertext'];
const PROOF=['version','kind','subjectDigest','issuedAt','expiresAt'];
const PIN=['version','authorityPinDigest','namespace','generation','journalResourceDigest','journalKeyDigest','grantVerifierDigest','ownerResources','authorityReserveRequests'];
export const APP_SCHEMA=Object.freeze({
 application_marker:'CREATE TABLE application_marker(id INTEGER PRIMARY KEY CHECK(id=1),pin_raw TEXT NOT NULL,baseline_idx INTEGER NOT NULL,baseline_digest TEXT NOT NULL)',
 application_history:'CREATE TABLE application_history(idx INTEGER PRIMARY KEY CHECK(idx>=1),authority_digest TEXT NOT NULL,head_digest TEXT NOT NULL,raw TEXT NOT NULL,operation_handle TEXT NOT NULL,phase TEXT NOT NULL,binding_digest TEXT NOT NULL,grant_subject TEXT NOT NULL,authority_head_digest TEXT NOT NULL,grant_proof TEXT NOT NULL,latest_proof TEXT NOT NULL,append_proof TEXT NOT NULL,UNIQUE(operation_handle,phase))'
});
export const NATIVE_APPLICATION_LOG_DDL=Object.freeze(Object.values(APP_SCHEMA));
const appRaw=a=>JSON.stringify(Object.fromEntries(PIN.map(k=>[k,k==='ownerResources'?Object.fromEntries(owners.map(n=>[n,a[k][n]])):a[k]])));
const identity=(p,pinDigest)=>hash(JSON.stringify(['ytmr-native-do-app-log-resource-v1',p.objectId,p.generation,p.deploymentDigest]));
export const appResourceDigest=identity;
function publicKey(pem,digest){try{const key=createPublicKey(pem);if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({format:'pem',type:'spki'})!==pem||hash(key.export({format:'der',type:'spki'}))!==digest)throw fail();return key;}catch{throw fail();}}
export function applicationConfig(env,p,pinDigest){
 if(env.NATIVE_APP_LOG_ENABLED!=='true')return null;
 const pin=canonical(env.NATIVE_APP_LOG_PIN_RAW,4096);
 if(!exact(pin,PIN)||pin.version!==1||pin.authorityPinDigest!==pinDigest||pin.namespace!==protocol.nativeWriteLogNamespace(p.deploymentDigest)||pin.generation!==p.generation||
  pin.journalResourceDigest!==identity(p,pinDigest)||!hex(pin.journalKeyDigest)||!hex(pin.grantVerifierDigest)||[p.verifierDigest,p.floorVerifierDigest].includes(pin.grantVerifierDigest)||
  !exact(pin.ownerResources,owners)||!owners.every(n=>hex(pin.ownerResources[n])&&pin.ownerResources[n]!==pin.journalResourceDigest)||new Set(Object.values(pin.ownerResources)).size!==4||
  !Number.isSafeInteger(pin.authorityReserveRequests)||pin.authorityReserveRequests<4||pin.authorityReserveRequests>100||appRaw(pin)!==env.NATIVE_APP_LOG_PIN_RAW||hash(appRaw(pin))!==env.NATIVE_APP_LOG_PIN_DIGEST)throw fail();
 const readKey=env.NATIVE_APP_LOG_READ_KEY,appendKey=env.NATIVE_APP_LOG_APPEND_KEY;
 const roots=[env.NATIVE_AUTHORITY_READ_KEY,env.NATIVE_AUTHORITY_CAS_KEY,readKey,appendKey];
 if(!roots.every(hex)||new Set(roots).size!==4||roots.some(k=>Object.values(p).includes(k)||[pin.journalKeyDigest,pin.grantVerifierDigest].includes(k)||protocol.nativeWriteLogKeyDigest(k)===pin.journalKeyDigest))throw fail();
 return Object.freeze({pin:Object.freeze(pin),pinRaw:appRaw(pin),digest:hash(appRaw(pin)),readKey,appendKey,verifier:publicKey(env.NATIVE_APP_LOG_VERIFICATION_KEY,pin.grantVerifierDigest)});
}
const label=(role,kind)=>'ytmr-native-app-log-'+role+'-'+kind+'-v1';
function keyed(config,p,role,kind){const root=role==='read'?config.readKey:config.appendKey;return Buffer.from(hkdfSync('sha256',Buffer.from(root,'hex'),Buffer.from(p.namespace,'hex'),label(role,kind)+'\n'+config.pin.authorityPinDigest+'\n'+config.digest,32));}
export function appMac(config,p,role,kind,nonce,stamp,raw){return createHmac('sha256',keyed(config,p,role,kind)).update([label(role,kind),config.pin.authorityPinDigest,config.digest,'POST',APP_PATH,nonce,stamp,hash(raw)].join('\n')).digest('hex');}
export function appAuthenticated(config,p,role,nonce,stamp,raw,sig){return ['read','append'].includes(role)&&hex(sig)&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(appMac(config,p,role,'request',nonce,stamp,raw),'hex'));}
function grantSignature(envelope,subject,key,at,options){
 const kind=canonical(envelope?.body,4096).kind;
 if(!['native-alert-write-slot-grant-do-v1','native-named-batch-grant-do-v1'].includes(kind))throw fail();
 return signature(envelope,kind,subject,key,at,options);
}
function signature(envelope,kind,subject,key,at,{fresh=true}={}){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const v=canonical(envelope.body,MAX_PROOF),sig=Buffer.from(envelope.signature,'base64url');
 if(!exact(v,PROOF)||JSON.stringify(Object.fromEntries(PROOF.map(k=>[k,v[k]])))!==envelope.body||v.version!==1||v.kind!==kind||v.subjectDigest!==subject||
  ![v.issuedAt,v.expiresAt,at].every(Number.isSafeInteger)||v.issuedAt<=0||v.issuedAt>at||v.expiresAt<=v.issuedAt||v.expiresAt-v.issuedAt>300000||fresh&&at>=v.expiresAt||
  sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig))throw fail();
 return v;
}
function head(x,namespace,generation){if(!exact(x,HEAD)||!pos(x.index)||!hex(x.authorityDigest)||!hex(x.headDigest)||typeof x.raw!=='string'||hash(x.raw)!==x.headDigest)throw fail();return protocol.nativeWriteLogDoHead(namespace,generation,x);}
const meta=h=>({index:h.index,authorityDigest:h.authorityDigest,headDigest:h.headDigest});
function entry(h,p,b,prior){const x=head(h,p.namespace,p.generation),v=canonical(x.raw);if(!exact(v,ENTRY)||v.version!==1||v.kind!=='native-independent-write-entry-v1'||v.namespace!==p.namespace||v.generation!==p.generation||v.index!==x.index||v.authorityDigest!==x.authorityDigest||x.authorityDigest!==b.authorityDigest||v.priorHeadDigest!==prior.headDigest||BigInt(x.index)!==BigInt(prior.index)+1n||typeof v.ciphertext!=='string')throw fail();const bytes=Buffer.from(v.ciphertext,'base64');if(bytes.length<29||bytes.toString('base64')!==v.ciphertext)throw fail();return x;}
function latestSubject(grant,c,h){return hash(JSON.stringify({kind:'native-write-log-latest-pin-v1',grantSubjectDigest:grant,namespace:c.pin.namespace,generation:c.pin.generation,head:meta(h)}));}
export function appAppendSubject(grant,authorityHeadDigest,expected,record){return hash(JSON.stringify({kind:'native-app-log-append-proof-v1',grantSubjectDigest:grant,authorityHeadDigest,expectedHead:meta(expected),record:meta(record)}));}
export function validateApplicationRequest(raw,p,c,role,at,checkAuthorityFloor){
 const x=canonical(raw,224*1024),base=['version','pinDigest','appPinDigest','authorityFloor','authorityFloorProof','op','binding','retainedHead','grantProof','latestHead','latestPinProof'];
 if(x.version!==1||x.pinDigest!==c.pin.authorityPinDigest||x.appPinDigest!==c.digest||!(x.op==='readSlot'&&exact(x,base)||x.op==='append'&&role==='append'&&exact(x,[...base,'expectedHead','record','appendProof',...(BigInt(x.record?.index??'0')===BigInt(x.retainedHead?.index??'0')+1n?['deadlineProof']:[])])))throw fail();
 checkAuthorityFloor(x.authorityFloor,x.authorityFloorProof,at);
 const b=x.binding,floor=head(x.retainedHead,c.pin.namespace,c.pin.generation),latest=head(x.latestHead,c.pin.namespace,c.pin.generation);if(!exact(b,BINDING)||JSON.stringify(Object.fromEntries(BINDING.map(k=>[k,b[k]])))!==JSON.stringify(b))throw fail();
 const grant=protocol.nativeWriteLogDoGrantSubject(b,floor); // pure validation, NO K
 if(b.deploymentDigest!==p.deploymentDigest||b.generation!==p.generation||b.journalDomain!=='Cloudflare DO'||b.journalResourceDigest!==c.pin.journalResourceDigest||b.journalKeyDigest!==c.pin.journalKeyDigest||c.pin.ownerResources[b.ownerProvider]!==b.ownerResourceDigest)throw fail();
 const distance=BigInt(latest.index)-BigInt(floor.index);
 if(distance<0n||distance>2n||distance===0n&&!same(latest,floor)||distance>0n&&latest.authorityDigest!==b.authorityDigest)throw fail();
 grantSignature(x.grantProof,grant,c.verifier,at,{fresh:x.op==='append'});
 signature(x.latestPinProof,'native-write-log-latest-pin-v1',latestSubject(grant,c,latest),c.verifier,at);
 let admittedDeadline=null;
 if(x.op==='append'){
  const expected=head(x.expectedHead,c.pin.namespace,c.pin.generation),record=entry(x.record,c.pin,b,expected);
  if(!same(expected,latest)||distance>1n||BigInt(record.index)>BigInt(floor.index)+2n)throw fail();
  const appendSubject=appAppendSubject(grant,x.authorityFloor.digest,expected,record);
  signature(x.appendProof,'native-app-log-append-proof-v1',appendSubject,c.verifier,at);
  if(distance===0n)admittedDeadline=verifyAdmissionDeadline(x.deadlineProof,c.verifier,grant,appendSubject,{at});
 }
 return {x,b,floor,latest,grant,bindingDigest:hash(JSON.stringify(b)),admittedDeadline};
}
// Preserve exact decimal text in transport, but order by qualified native
// INTEGER idx so 9 never sorts after 10.
const projection='SELECT CAST(idx AS TEXT) AS idx,authority_digest,head_digest,CASE WHEN length(CAST(raw AS BLOB))<=16384 THEN raw END AS raw,operation_handle,phase,binding_digest,grant_subject,authority_head_digest,CASE WHEN length(CAST(grant_proof AS BLOB))<=8192 THEN grant_proof END AS grant_proof,CASE WHEN length(CAST(latest_proof AS BLOB))<=8192 THEN latest_proof END AS latest_proof,CASE WHEN length(CAST(append_proof AS BLOB))<=8192 THEN append_proof END AS append_proof FROM application_history';
function marker(sql,c){const m=sql.exec('SELECT id,pin_raw,CAST(baseline_idx AS TEXT) AS baseline_idx,baseline_digest FROM application_marker LIMIT 2').toArray();if(m.length!==1||m[0].id!==1||m[0].pin_raw!==c.pinRaw||!pos(m[0].baseline_idx)||!hex(m[0].baseline_digest))throw fail();return m[0];}
function stored(r,c){if(!r||!exact(r,['idx','authority_digest','head_digest','raw','operation_handle','phase','binding_digest','grant_subject','authority_head_digest','grant_proof','latest_proof','append_proof']))throw fail();
 const h=head({index:r.idx,authorityDigest:r.authority_digest,headDigest:r.head_digest,raw:r.raw},c.pin.namespace,c.pin.generation);
 if(r.phase==='baseline'){if(canonical(h.raw).kind!=='native-independent-app-log-baseline-v1'||r.operation_handle!==''||[r.binding_digest,r.grant_subject,r.authority_head_digest,r.grant_proof,r.latest_proof,r.append_proof].some(v=>v!==''))throw fail();}
 else if(!['intent','result'].includes(r.phase)||!hex(r.operation_handle)||![r.binding_digest,r.grant_subject,r.authority_head_digest].every(hex)||![r.grant_proof,r.latest_proof,r.append_proof].every(v=>typeof v==='string'&&Buffer.byteLength(v)<=8192))throw fail();
 return {r,h};
}
function exactlyOne(rows,c){if(rows.length!==1)throw fail();return stored(rows[0],c);}
const byIndex=(sql,c,i)=>exactlyOne(sql.exec(projection+' WHERE idx=CAST(? AS INTEGER)',i).toArray(),c);
function verifyStored(sql,c,item,at){
 if(item.r.phase==='baseline')return item;
 if(BigInt(item.h.index)<=1n)throw fail();
 const prior=byIndex(sql,c,String(BigInt(item.h.index)-1n));
 entry(item.h,c.pin,{authorityDigest:item.h.authorityDigest},prior.h);
 if(item.r.phase==='result'&&(prior.r.phase!=='intent'||prior.r.operation_handle!==item.r.operation_handle||prior.r.grant_subject!==item.r.grant_subject||prior.r.binding_digest!==item.r.binding_digest))throw fail();
 if(item.r.phase==='intent'&&prior.r.phase==='intent')throw fail();
 grantSignature(canonical(item.r.grant_proof,8192),item.r.grant_subject,c.verifier,at,{fresh:false});
 signature(canonical(item.r.latest_proof,8192),'native-write-log-latest-pin-v1',latestSubject(item.r.grant_subject,c,prior.h),c.verifier,at,{fresh:false});
 const appendSubject=appAppendSubject(item.r.grant_subject,item.r.authority_head_digest,prior.h,item.h);
 const storedAppend=canonical(item.r.append_proof,8192);
 if(item.r.phase==='intent'){
  if(!exact(storedAppend,['appendProof','deadlineProof']))throw fail();
  signature(storedAppend.appendProof,'native-app-log-append-proof-v1',appendSubject,c.verifier,at,{fresh:false});
  verifyAdmissionDeadline(storedAppend.deadlineProof,c.verifier,item.r.grant_subject,appendSubject);
 }else{
  signature(storedAppend,'native-app-log-append-proof-v1',appendSubject,c.verifier,at,{fresh:false});
  verifyStored(sql,c,prior,at);
 }
 return item;
}
function global(sql,c,at){const m=marker(sql,c),base=byIndex(sql,c,m.baseline_idx);if(base.r.phase!=='baseline'||base.h.headDigest!==m.baseline_digest)throw fail();const item=verifyStored(sql,c,exactlyOne(sql.exec(projection+' ORDER BY application_history.idx DESC LIMIT 1').toArray(),c),at);if(BigInt(item.h.index)<BigInt(m.baseline_idx)||BigInt(item.h.index)-BigInt(m.baseline_idx)>MAX_APP_ROWS||item.r.phase==='baseline'&&!same(item.h,base.h))throw fail();return item;}
// Called in the authority CAS transaction: never leave an accepted intent
// unresolved across an authority transition. No force transfer/recovery.
export function appDrainSubject(c,authorityHeadDigest,h){return hash(JSON.stringify({kind:'native-app-log-drain-proof-v1',appPinDigest:c.digest,authorityHeadDigest,head:meta(h)}));}
export function validateApplicationDrain(c,drain,authorityHeadDigest,at){
 if(!exact(drain,['head','proof'])||!hex(authorityHeadDigest))throw fail();const h=head(drain.head,c.pin.namespace,c.pin.generation);
 signature(drain.proof,'native-app-log-drain-proof-v1',appDrainSubject(c,authorityHeadDigest,h),c.verifier,at);return h;
}
export function assertApplicationDrain(sql,c,at,drain,authorityHeadDigest){const expected=validateApplicationDrain(c,drain,authorityHeadDigest,at),actual=global(sql,c,at);if(actual.r.phase==='intent'||!same(actual.h,expected))throw fail();}
export function applicationTransaction(sql,p,c,validated,authority,at){
 const {x,b,floor,latest,grant,bindingDigest,admittedDeadline}=validated;
 if(authority.phase!=='active'||authority.owner!==b.ownerProvider||authority.epoch!==b.ownerEpoch||authority.digest!==b.authorityDigest)throw fail();
 const g=global(sql,c,at),start=verifyStored(sql,c,byIndex(sql,c,floor.index),at);
 if(!same(start.h,floor))throw fail();
 const slot=sql.exec(projection+' WHERE operation_handle=? ORDER BY application_history.idx LIMIT 3',b.operationHandle).toArray();
 if(slot.length>2)throw fail();const rows=[start.h];let prior=start;
 for(const [i,r] of slot.entries()){
  const item=verifyStored(sql,c,stored(r,c),at);
  if(item.r.phase!==(i===0?'intent':'result')||item.r.binding_digest!==bindingDigest||item.r.grant_subject!==grant||item.h.authorityDigest!==b.authorityDigest||!same(entry(item.h,c.pin,b,prior.h),item.h))throw fail();
  rows.push(item.h);prior=item;
 }
 if(!slot.length&&!same(g.h,floor)||!rows.some(h=>same(h,latest)))throw fail();
 const confirmed=same(latest,prior.h);
 const response=(changed,heads,g,latestConfirmed)=>({changed,heads,globalHead:meta(g),latestConfirmed});
 if(x.op==='readSlot')return response(false,rows,g.h,confirmed);
 if(!confirmed||!same(g.h,latest)||!same(x.expectedHead,latest)||slot.length===2)return response(false,rows,g.h,confirmed);
 const phase=slot.length===0?'intent':'result';
 if(phase==='intent'&&g.r.phase==='intent'||phase==='result'&&(g.r.phase!=='intent'||g.r.operation_handle!==b.operationHandle))throw fail();
 const h=entry(x.record,c.pin,b,g.h);if(BigInt(h.index)-BigInt(marker(sql,c).baseline_idx)>MAX_APP_ROWS)throw fail();
 const boundary=phase==='intent'&&admittedDeadline?enforceAdmissionClock(admittedDeadline,Date.now,at):null;
 if(phase==='intent'&&!boundary)throw fail();
 if(boundary)boundary();
 const insert=sql.exec('INSERT INTO application_history(idx,authority_digest,head_digest,raw,operation_handle,phase,binding_digest,grant_subject,authority_head_digest,grant_proof,latest_proof,append_proof) VALUES(CAST(? AS INTEGER),?,?,?,?,?,?,?,?,?,?,?) RETURNING CAST(idx AS TEXT) AS idx',h.index,h.authorityDigest,h.headDigest,h.raw,b.operationHandle,phase,bindingDigest,grant,x.authorityFloor.digest,JSON.stringify(x.grantProof),JSON.stringify(x.latestPinProof),JSON.stringify(phase==='intent'?{appendProof:x.appendProof,deadlineProof:x.deadlineProof}:x.appendProof)).toArray();
 if(boundary)boundary();
 if(insert.length!==1||insert[0].idx!==h.index)throw fail();
 const actual=verifyStored(sql,c,byIndex(sql,c,h.index),at);if(!same(actual.h,h))throw fail();
 let acceptedClockFloor=null;
 if(boundary){
  const finalAt=boundary();
  const updated=sql.exec("UPDATE authority_marker SET last_at=? WHERE id=1 AND last_at<=? RETURNING id",finalAt,finalAt).toArray();
  if(updated.length!==1||updated[0].id!==1)throw fail();
  acceptedClockFloor=boundary();
 }
 return {...response(true,[...rows,h],h,false),acceptedClockFloor};
}
