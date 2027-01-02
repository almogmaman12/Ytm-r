'use strict';
// Protected Reader-only fixed Turso scope smoke. This module has no
// management API URL, management secret/env lookup, resource creation,
// token creation/revocation, delete, application writes, or deployment.
// The independent dashboard evidence issuer, owner approval key and
// protected persistent one-shot state are externally qualified dependencies.
const crypto=require('node:crypto'),fs=require('node:fs/promises'),{constants}=require('node:fs'),path=require('node:path');
const fail=()=>Error('Turso scoped Reader outcome unconfirmed');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const slug=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,99}$/.test(x);
const host=x=>typeof x==='string'&&x.length<=253&&x.endsWith('.turso.io')&&x.slice(0,-9).split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const time=x=>Number.isSafeInteger(x)&&x>0;
const natural=x=>Number.isSafeInteger(x)&&x>=0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const keys=['databases','storage_bytes','rows_read','rows_written','bytes_synced'];
const reference={databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000};
const reserve={databases:0,storage_bytes:64*1024*1024,rows_read:4096,rows_written:0,bytes_synced:0};
const FIXED_PLAN=Object.freeze({version:1,kind:'ytmr-turso-protected-scoped-reader-v5',provider:'Turso',hardPerDatabaseCapVerified:false,
 mode:'read_only_scope_smoke',maxRequests:5,maxRequestBytes:1024,maxResponseBytes:8192,maxRequestMs:6000,applicationRowsWritten:0,applicationPayloadBytes:0,syncBytes:0,
 storageReservationBytes:reserve.storage_bytes,readReservationRows:reserve.rows_read,sequence:Object.freeze(['ownA','ownB','crossAB','crossBA','attachAB'])});
const PLAN_DIGEST=sha(JSON.stringify(FIXED_PLAN));
function keyOf(pem,digest){
 let k;try{k=crypto.createPublicKey(pem);}catch{throw fail();}
 if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==pem||sha(k.export({type:'spki',format:'der'}))!==digest)throw fail();return k;
}
function signed(envelope,key,max=65536){
 if(!exact(envelope,['body','signature'])||typeof envelope.body!=='string'||Buffer.byteLength(envelope.body)>max||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const s=Buffer.from(envelope.signature,'base64url');if(s.length!==64||s.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(envelope.body),key,s))throw fail();
 const x=JSON.parse(envelope.body);if(JSON.stringify(x)!==envelope.body)throw fail();return x;
}
const freshness=(issuedAt,expiresAt,at,max)=>[issuedAt,expiresAt,at].every(time)&&issuedAt<=at&&at<expiresAt&&expiresAt-issuedAt<=max;
const inventoryFields=['idDigest','hostDigest','resourceDigest','groupDigest'];
const candidateFields=['role','name','id','host','groupUuid','createdAt','creationReceiptDigest','tokenDigest','tokenIssuedAt','tokenExpiresAt','issuanceReceiptDigest','authorization','scope'];
function identity(account,db){
 return {idDigest:sha(db.id),hostDigest:sha(db.host),resourceDigest:sha(JSON.stringify(['ytmr-turso-db-identity-v5',account,db.id,db.host,db.name,db.groupUuid])),groupDigest:sha(db.groupUuid)};
}
function inventory(rows){
 if(!Array.isArray(rows)||rows.length<1||rows.length>100||!rows.every(x=>exact(x,inventoryFields)&&inventoryFields.every(k=>hex(x[k])))||
  ['idDigest','hostDigest','resourceDigest'].some(k=>new Set(rows.map(x=>x[k])).size!==rows.length))throw fail();
 return rows.map(x=>Object.fromEntries(inventoryFields.map(k=>[k,x[k]]))).sort((a,b)=>a.resourceDigest.localeCompare(b.resourceDigest));
}
const quotaFields=['accountUuid','source','limitSource','observedAt','plan','catalogZeroPrice','organizationOverages','subscriptionOverages','inventoryComplete','usage','limits','receiptDigest','groupCount','locationCount','groupLimit','locationLimit'];
function quota(x,account,at,expectedCount,newDatabases){
 if(!exact(x,quotaFields)||x.accountUuid!==account||x.source!=='authenticated_provider_account'||x.limitSource!=='authenticated_provider_plan'||
 !['free','starter'].includes(x.plan)||x.catalogZeroPrice!==true||x.organizationOverages!==false||x.subscriptionOverages!==false||x.inventoryComplete!==true||
 !time(x.observedAt)||x.observedAt>at||at-x.observedAt>60000||!exact(x.usage,keys)||!exact(x.limits,keys)||!hex(x.receiptDigest)||
 ![x.groupCount,x.locationCount,x.groupLimit,x.locationLimit].every(time)||x.groupCount!==1||x.locationCount!==1||x.groupCount>x.groupLimit||x.locationCount>x.locationLimit||x.usage.databases!==expectedCount)throw fail();
 for(const k of keys){
  if(!natural(x.usage[k])||!time(x.limits[k])||x.usage[k]+(k==='databases'?newDatabases:reserve[k])>=Math.min(reference[k],x.limits[k])*.8)throw fail();
 }
 return x;
}
const evidenceFields=['version','kind','sourceDigest','planDigest','accountUuid','groupUuid','groupLocations','before','middle','after','beforeQuota','middleQuota','afterQuota','candidates','inventoryReceiptDigest','groupReceiptDigest','issuedAt','expiresAt','nonce'];
function evidenceOf(envelope,key,sourceDigest,at,accountPin){
 const x=signed(envelope,key);
 if(!exact(x,evidenceFields)||x.version!==1||x.kind!=='ytmr-turso-dashboard-scoped-evidence-v5'||x.sourceDigest!==sourceDigest||x.planDigest!==PLAN_DIGEST||x.accountUuid!==accountPin||
 !uuid(x.accountUuid)||!uuid(x.groupUuid)||!Array.isArray(x.groupLocations)||x.groupLocations.length!==1||!slug(x.groupLocations[0])||
 ![x.inventoryReceiptDigest,x.groupReceiptDigest,x.nonce].every(hex)||!freshness(x.issuedAt,x.expiresAt,at,60000)||!Array.isArray(x.candidates)||x.candidates.length!==2)throw fail();
 const before=inventory(x.before),middle=inventory(x.middle),after=inventory(x.after);
 const candidates=x.candidates.map((v,i)=>{
  if(!exact(v,candidateFields)||v.role!==['A','B'][i]||!slug(v.name)||!v.name.startsWith('ytmr-scope-'+['a','b'][i]+'-')||!uuid(v.id)||!host(v.host)||
    v.groupUuid!==x.groupUuid||!time(v.createdAt)||v.createdAt>v.tokenIssuedAt||!hex(v.creationReceiptDigest)||!hex(v.tokenDigest)||!hex(v.issuanceReceiptDigest)||v.authorization!=='read-only'||v.scope!=='database'||
    !freshness(v.tokenIssuedAt,v.tokenExpiresAt,at,300000)||v.tokenIssuedAt>x.issuedAt)throw fail();
  const id=identity(x.accountUuid,v);
  if(before.some(b=>b.idDigest===id.idDigest||b.hostDigest===id.hostDigest||b.resourceDigest===id.resourceDigest))throw fail();
  return Object.freeze({...v});
 });
 if(['name','id','host','tokenDigest'].some(k=>candidates[0][k]===candidates[1][k]))throw fail();
 if(!before.every(v=>v.groupDigest===sha(x.groupUuid))||!same(middle,inventory([...before,identity(x.accountUuid,candidates[0])]))||!same(after,inventory([...before,...candidates.map(v=>identity(x.accountUuid,v))])))throw fail();
 // Before quota evidence is an independently retained pre-create account
 // observation with two candidate allocations reserved. After quota is
 // fresh with exact two candidates already included and read headroom.
 const beforeAt=x.beforeQuota?.observedAt,middleAt=x.middleQuota?.observedAt;
 if(!time(beforeAt)||!time(middleAt)||beforeAt>candidates[0].createdAt||candidates[0].createdAt-beforeAt>60000||middleAt<candidates[0].createdAt||middleAt>candidates[1].createdAt||candidates[1].createdAt-middleAt>60000||x.issuedAt-beforeAt>600000)throw fail();
 quota(x.beforeQuota,x.accountUuid,beforeAt,before.length,2);
 quota(x.middleQuota,x.accountUuid,middleAt,middle.length,1);
 quota(x.afterQuota,x.accountUuid,at,after.length,0);
 if(x.afterQuota.observedAt<candidates[1].createdAt||x.afterQuota.observedAt>x.issuedAt||candidates.some(v=>v.tokenIssuedAt<=x.afterQuota.observedAt)||new Set([x.beforeQuota.receiptDigest,x.middleQuota.receiptDigest,x.afterQuota.receiptDigest]).size!==3)throw fail();
 return Object.freeze({accountUuid:x.accountUuid,groupUuid:x.groupUuid,candidates:Object.freeze(candidates),before:Object.freeze(before),after:Object.freeze(after),
  evidenceDigest:sha(envelope.body),validUntil:Math.min(x.expiresAt,x.afterQuota.observedAt+60000,...candidates.map(v=>v.tokenExpiresAt)),issuedAt:x.issuedAt});
}
const ownerFields=['version','kind','sourceDigest','planDigest','evidenceDigest','accountDigest','approvalDigest','nonce','issuedAt','expiresAt','providerHardCapUnavailableAccepted','readOnlyOnly','nativeBotScopeDigest'];
function approvalOf(envelope,key,scope,evidence,sourceDigest,at){
 const a=signed(envelope,key,4096);
 if(!exact(a,ownerFields)||a.version!==1||a.kind!=='ytmr-turso-native-reader-owner-approval-v5'||a.sourceDigest!==sourceDigest||a.planDigest!==PLAN_DIGEST||a.evidenceDigest!==evidence.evidenceDigest||
  a.accountDigest!==sha(evidence.accountUuid)||a.nativeBotScopeDigest!==scope||!hex(a.approvalDigest)||!hex(a.nonce)||a.providerHardCapUnavailableAccepted!==true||a.readOnlyOnly!==true||
  !freshness(a.issuedAt,a.expiresAt,at,60000)||a.issuedAt<evidence.issuedAt||a.expiresAt>evidence.validUntil)throw fail();
 return Object.freeze({...a,digest:sha(envelope.body)});
}
function tokenOf(value,db,at){
 if(typeof value!=='string'||value.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)||sha(value)!==db.tokenDigest)throw fail();
 const claims=JSON.parse(Buffer.from(value.split('.')[1],'base64url').toString('utf8'));
 if(!natural(claims.exp)||claims.exp*1000!==db.tokenExpiresAt||db.tokenExpiresAt-at<10000)throw fail();
 return value;
}
async function bounded(response,max){
 const reader=response.body?.getReader?.();if(!reader)throw fail();
 const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const checksZero=()=>({ownA:false,ownB:false,crossAB:false,crossBA:false,attachAB:false});
const redacted=(base,fields)=>Object.freeze({...base,...fields,qualification:false,eligible:false,productionEligible:false,fullAccessIsolationVerified:false,providerHardPerDatabaseCapVerified:false});
async function createProtectedScopedTursoReader({evidenceEnvelope,ownerApprovalEnvelope,evidenceVerificationKey,evidenceVerificationKeyDigest,
 ownerVerificationKey,ownerVerificationKeyDigest,accountUuid,nativeBotScopeDigest,approvedSourceDigest,tokenA,tokenB,stateDir,
 fetchImpl=globalThis.fetch,now=Date.now,monotonic=()=>performance.now()}={}){
 if(!uuid(accountUuid)||!hex(nativeBotScopeDigest)||!hex(approvedSourceDigest)||evidenceVerificationKeyDigest===ownerVerificationKeyDigest||
 typeof fetchImpl!=='function'||typeof now!=='function'||typeof monotonic!=='function'||typeof stateDir!=='string'||!path.isAbsolute(stateDir)||!Number.isInteger(process.getuid?.()))throw fail();
 const actual=sha(await fs.readFile(__filename));if(actual!==approvedSourceDigest)throw fail();
 const ekey=keyOf(evidenceVerificationKey,evidenceVerificationKeyDigest),okey=keyOf(ownerVerificationKey,ownerVerificationKeyDigest),start=now(),startMono=monotonic();
 if(!time(start)||!Number.isFinite(startMono)||startMono<0)throw fail();
 const e=evidenceOf(evidenceEnvelope,ekey,actual,start,accountUuid),a=approvalOf(ownerApprovalEnvelope,okey,nativeBotScopeDigest,e,actual,start);
 const tokens=[tokenOf(tokenA,e.candidates[0],start),tokenOf(tokenB,e.candidates[1],start)];
 const deadline=Math.min(e.validUntil,a.expiresAt),monoDeadline=startMono+deadline-start;
 const st=await fs.lstat(stateDir);if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700||await fs.realpath(stateDir)!==stateDir)throw fail();
 // Stable attempt by signed exact evidence and source, not merely different
 // approval nonce. A second approval cannot silently repeat same scope.
 const attemptDigest=sha(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v5',e.accountUuid,...e.candidates.map(v=>v.id).sort()]));
 const stateFile=path.join(stateDir,'turso-reader-v5-'+attemptDigest+'.jsonl');
 try{await fs.lstat(stateFile);throw fail();}catch(err){if(err?.code!=='ENOENT')throw fail();}
 let high=start,monoHigh=startMono,closed=false,flight=null,requests=0;
 const current=()=>{const at=now(),m=monotonic();if(closed||!time(at)||at<high||!Number.isFinite(m)||m<monoHigh||at>=deadline||m>=monoDeadline){closed=true;throw fail();}high=at;monoHigh=m;return Math.min(deadline-at,Math.floor(monoDeadline-m));};
 const common={version:1,kind:'ytmr-turso-scoped-reader-outcome-v5',sourceDigest:actual,planDigest:PLAN_DIGEST,evidenceDigest:e.evidenceDigest,ownerApprovalDigest:a.digest,attemptDigest};
 async function run(){
  if(flight)return flight;
  if(closed)throw fail();
  flight=(async()=>{
   const checks=checksZero();let handle,dir;let status='blocked',claim=false;
   try{
    current();dir=await fs.open(stateDir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    handle=await fs.open(stateFile,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW|constants.O_APPEND,0o600);
    await handle.writeFile(JSON.stringify({...common,state:'claimed'})+'\n');await handle.sync();await dir.sync();claim=true;current();
    const [da,db]=e.candidates;
    const sequence=[['ownA',da,0,'SELECT 7391 AS probe','own'],['ownB',db,1,'SELECT 7391 AS probe','own'],
     ['crossAB',db,0,'SELECT 7391 AS probe','cross'],['crossBA',da,1,'SELECT 7391 AS probe','cross'],['attachAB',da,0,'ATTACH "'+db.id+'" AS ytmr_scope_probe','attach']];
    for(const [check,target,i,sql,kind] of sequence){
     const wait=Math.min(FIXED_PLAN.maxRequestMs,current(),e.candidates[i].tokenExpiresAt-now());
     if(!Number.isSafeInteger(wait)||wait<1||requests>=FIXED_PLAN.maxRequests)throw fail();
     const url='https://'+target.host+'/v2/pipeline',body=JSON.stringify({requests:[{type:'execute',stmt:{sql,want_rows:true}},{type:'close'}]});
     if(Buffer.byteLength(body)>FIXED_PLAN.maxRequestBytes)throw fail();
     requests++;
     const response=await fetchImpl(url,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(wait),headers:{Authorization:'Bearer '+tokens[i],'Content-Type':'application/json'},body});
     current();if(response.redirected||response.url!==url)throw fail();
     if(kind==='cross'&&[401,403].includes(response.status)){await response.body?.cancel();checks[check]=true;}
     else if(response.status===200){
      const out=await bounded(response,FIXED_PLAN.maxResponseBytes),r=out?.results;
      if(!(exact(out,['results'])||exact(out,['results','baton'])&&out.baton===null)||!Array.isArray(r)||r.length!==2||!exact(r[1],['type','response'])||r[1].type!=='ok'||!exact(r[1].response,['type'])||r[1].response.type!=='close')throw fail();
      const first=r[0];
      if(kind==='own'){
       if(!exact(first,['type','response'])||first.type!=='ok'||!exact(first.response,['type','result'])||first.response.type!=='execute')throw fail();
       const row=first.response.result;
       // Exact known Hrana result fields; optional documented native
       // metadata is constrained, never counted as a billed usage sample.
       if(!row||Object.keys(row).some(k=>!['affected_row_count','cols','rows','last_insert_rowid','replication_index','rows_read','rows_written','query_duration_ms'].includes(k))||
        row.affected_row_count!==0||row.cols?.length!==1||row.cols[0].name!=='probe'||!(exact(row.cols[0],['name'])||exact(row.cols[0],['name','decltype'])&&(row.cols[0].decltype===null||typeof row.cols[0].decltype==='string'&&row.cols[0].decltype.length<=32))||
        row.rows?.length!==1||row.rows[0]?.length!==1||!exact(row.rows[0][0],['type','value'])||row.rows[0][0].type!=='integer'||row.rows[0][0].value!=='7391'||
        row.rows_read!==undefined&&(!natural(row.rows_read)||row.rows_read>reserve.rows_read)||row.rows_written!==undefined&&row.rows_written!==0||row.last_insert_rowid!==undefined&&row.last_insert_rowid!==null)throw fail();
       checks[check]=true;
      }else if(exact(first,['type','error'])&&first.type==='error'&&exact(first.error,['code','message'])){
       const code=first.error?.code,message=first.error?.message;
       // Cross denial requires direct HTTP 401/403, not parser/SQL error.
       if(kind==='attach')checks[check]=['SQLITE_AUTH','SQLITE_PERM','AUTHORIZATION_DENIED'].includes(code)||
        typeof message==='string'&&message.length<=512&&/\battach\b/i.test(message)&&/\b(?:not supported|unsupported|disabled|not authorized|not permitted|not allowed)\b/i.test(message);
      }
     }else await response.body?.cancel();
     current();if(!checks[check])throw fail();
    }
    if(requests===5&&Object.values(checks).every(Boolean))status='read_only_scope_verified_pending_dashboard_cleanup';
   }catch{}
   finally{
    // Only hashes, fixed outcomes and aggregate counts stored/output. No
    // host, DB identity, token or provider body/response error text.
    closed=true;tokens.fill(null);
    const payload=redacted(common,{status,checks:Object.freeze({...checks}),requests,cleanup:'pending_dashboard_evidence'});
    const result=Object.freeze({...payload,outcomeDigest:sha(JSON.stringify(payload))});
    try{if(!claim||!handle)throw fail();await handle.writeFile(JSON.stringify({state:'settled',result})+'\n');await handle.sync();await dir.sync();return result;}
    catch{return redacted(common,{status:'blocked',requests,cleanup:'pending_dashboard_evidence',reason:'durable_outcome_unconfirmed'});}
    finally{await handle?.close().catch(()=>{});await dir?.close().catch(()=>{});}
   }
  })();
  return flight;
 }
 return Object.freeze({run,planDigest:PLAN_DIGEST,productionEligible:false});
}
// Dashboard cleanup is separate. Fresh signed exact two invalidation ACKs,
// exact deleted identities/404 and original inventory restoration mandatory.
// This never mutates provider resources and does not upgrade app eligibility.
function verifyScopedReaderCleanup({readerResult,readerOutcomeEnvelope,cleanupEnvelope,evidenceEnvelope,evidenceVerificationKey,evidenceVerificationKeyDigest,
 ownerVerificationKey,ownerVerificationKeyDigest,nativeBotScopeDigest,approvedSourceDigest,accountUuid,now=Date.now}={}){
 const key=keyOf(evidenceVerificationKey,evidenceVerificationKeyDigest),ownerKey=keyOf(ownerVerificationKey,ownerVerificationKeyDigest),at=now();
 if(evidenceVerificationKeyDigest===ownerVerificationKeyDigest||!hex(nativeBotScopeDigest))throw fail();
 const signedResult=signed(evidenceEnvelope,key);
 // Reuse original evidence exact validation at signed issuance, not at
 // cleanup time (short-lived DB tokens may already be expired).
 const e=evidenceOf(evidenceEnvelope,key,approvedSourceDigest,signedResult.issuedAt,accountUuid);
 if(!readerResult||readerResult.status!=='read_only_scope_verified_pending_dashboard_cleanup'||readerResult.requests!==5||
  readerResult.sourceDigest!==approvedSourceDigest||readerResult.planDigest!==PLAN_DIGEST||readerResult.evidenceDigest!==e.evidenceDigest||
  !hex(readerResult.outcomeDigest)||sha(JSON.stringify(Object.fromEntries(Object.entries(readerResult).filter(([k])=>k!=='outcomeDigest'))))!==readerResult.outcomeDigest||
  !exact(readerResult.checks,Object.keys(checksZero()))||!Object.values(readerResult.checks).every(v=>v===true)||readerResult.qualification!==false||readerResult.eligible!==false)throw fail();
 const receipt=signed(readerOutcomeEnvelope,ownerKey,4096);
 const receiptFields=['version','kind','sourceDigest','planDigest','evidenceDigest','outcomeDigest','attemptDigest','nativeBotScopeDigest','issuedAt','expiresAt'];
 if(!exact(receipt,receiptFields)||receipt.version!==1||receipt.kind!=='ytmr-turso-native-reader-outcome-receipt-v5'||receipt.sourceDigest!==approvedSourceDigest||receipt.planDigest!==PLAN_DIGEST||receipt.evidenceDigest!==e.evidenceDigest||receipt.outcomeDigest!==readerResult.outcomeDigest||receipt.attemptDigest!==readerResult.attemptDigest||receipt.nativeBotScopeDigest!==nativeBotScopeDigest||!freshness(receipt.issuedAt,receipt.expiresAt,at,60000)||receipt.issuedAt<e.issuedAt)throw fail();
 const x=signed(cleanupEnvelope,key);
 const fields=['version','kind','sourceDigest','planDigest','accountUuid','evidenceDigest','outcomeDigest','rotated','deleted','restoredInventory','inventoryReceiptDigest','groupReceiptDigest','issuedAt','expiresAt'];
 if(!exact(x,fields)||x.version!==1||x.kind!=='ytmr-turso-dashboard-cleanup-v5'||x.sourceDigest!==approvedSourceDigest||x.planDigest!==PLAN_DIGEST||x.accountUuid!==accountUuid||
  x.evidenceDigest!==e.evidenceDigest||x.outcomeDigest!==readerResult.outcomeDigest||!freshness(x.issuedAt,x.expiresAt,at,60000)||x.issuedAt<receipt.issuedAt||
  !hex(x.inventoryReceiptDigest)||!hex(x.groupReceiptDigest)||!same(inventory(x.restoredInventory),e.before)||!Array.isArray(x.rotated)||!Array.isArray(x.deleted)||x.rotated.length!==2||x.deleted.length!==2)throw fail();
 for(const db of e.candidates){
  const resourceDigest=identity(accountUuid,db).resourceDigest;
  const r=x.rotated.find(v=>v.resourceDigest===resourceDigest),d=x.deleted.find(v=>v.resourceDigest===resourceDigest);
  if(!exact(r,['resourceDigest','acknowledged','receiptDigest'])||r.acknowledged!==true||!hex(r.receiptDigest)||
   !exact(d,['resourceDigest','deleted','absentReadback','receiptDigest'])||d.deleted!==true||d.absentReadback!==true||!hex(d.receiptDigest))throw fail();
 }
 return redacted({version:1,kind:'ytmr-turso-scoped-reader-cleanup-outcome-v5',sourceDigest:approvedSourceDigest,planDigest:PLAN_DIGEST,evidenceDigest:e.evidenceDigest,outcomeDigest:readerResult.outcomeDigest},
  {status:'read_only_scope_and_dashboard_cleanup_verified',cleanupEvidenceDigest:sha(cleanupEnvelope.body),deleted:2,rotationAcknowledged:2});
}
module.exports={createProtectedScopedTursoReader,verifyScopedReaderCleanup,FIXED_PLAN,PLAN_DIGEST};
