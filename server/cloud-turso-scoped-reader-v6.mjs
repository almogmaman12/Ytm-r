// Exact five fixed read-only scoped smoke calls. No management API, token
// issuance/revocation, DB creation/deletion, app writes, or production route.
// Immutable v6 claim gate remains disarmed; no env flag can enable it.
import {createHash} from 'node:crypto';
import {readFile,mkdir,lstat,realpath,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve,join} from 'node:path';
import {nativeClaimV6Enabled,nativeRunnerFreshMetadataV6Enabled,verifyNativeClaimAuthorizationV6,verifyNativeRunnerFreshAuthorizationV6,nativeClaimProvenanceV6} from './cloud-turso-native-claim-v6.mjs';
import {fixedReaderPlanV6,readerPlanDigestV6,validatePreTokenEvidenceV6,validateStaticPlanV6,validateFinalEvidenceV6,verifyNativeChronologyV6} from './cloud-turso-native-evidence-v6.mjs';
import {validatePriorRunnerOwnerEvidenceV6,validateRunnerFreshnessBindingV6,validateRunnerReceiverV6,openRunnerFinalMetadataV6,runnerFinalMetadataEndpointV6,runnerFinalMetadataAdmissionHeaderV6} from './cloud-turso-runner-freshness-v6.mjs';
const fail=()=>Error('Protected Turso v6 read unconfirmed'),must=x=>{if(x!==true)throw fail();};
const H=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const pos=x=>Number.isSafeInteger(x)&&x>0,natural=x=>Number.isSafeInteger(x)&&x>=0;
const checksZero=()=>({ownA:false,ownB:false,crossAB:false,crossBA:false,attachAB:false});
const defaultElapsed=()=>performance.now();
const flags={cleanupRequired:true,qualification:false,eligible:false,productionEligible:false,fullAccessIsolationVerified:false,providerHardPerDatabaseCapVerified:false};
async function bounded(r){
 const reader=r.body?.getReader();must(!!reader);let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;must(size<=fixedReaderPlanV6.maxResponseBytes);chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
// Pure exact response semantics for the fixed probes, not general SQL.
export function verifyScopedResponseV6(kind,status,out){
 if(kind==='cross')return [401,403].includes(status);
 if(status!==200||!(exact(out,['results'])||exact(out,['results','baton'])&&out.baton===null)||!Array.isArray(out.results)||out.results.length!==2)return false;
 const [first,close]=out.results;
 if(!exact(close,['type','response'])||close.type!=='ok'||!exact(close.response,['type'])||close.response.type!=='close')return false;
 if(kind==='own'){
  if(!exact(first,['type','response'])||first.type!=='ok'||!exact(first.response,['type','result'])||first.response.type!=='execute')return false;
  const row=first.response.result;
  return !!row&&Object.keys(row).every(k=>['affected_row_count','cols','rows','last_insert_rowid','replication_index','rows_read','rows_written','query_duration_ms'].includes(k))&&
   row.affected_row_count===0&&row.cols?.length===1&&row.cols[0].name==='probe'&&
   (exact(row.cols[0],['name'])||exact(row.cols[0],['name','decltype'])&&(row.cols[0].decltype===null||typeof row.cols[0].decltype==='string'&&row.cols[0].decltype.length<=32))&&
   row.rows?.length===1&&row.rows[0]?.length===1&&exact(row.rows[0][0],['type','value'])&&row.rows[0][0].type==='integer'&&row.rows[0][0].value==='7391'&&
   natural(row.rows_read)&&row.rows_read<=Math.floor(fixedReaderPlanV6.readReservationRows/2)&&row.rows_written===0&&
   (row.last_insert_rowid===undefined||row.last_insert_rowid===null);
 }
 if(kind!=='attach'||!exact(first,['type','error'])||first.type!=='error'||!exact(first.error,['code','message']))return false;
 const {code,message}=first.error;
 if(typeof code!=='string'||!/^[A-Z0-9_]{1,64}$/.test(code)||typeof message!=='string'||message.length<1||Buffer.byteLength(message)>512)return false;
 return ['SQLITE_AUTH','SQLITE_PERM','AUTHORIZATION_DENIED'].includes(code)||
  ['SQLITE_ERROR','SQLITE_MISUSE'].includes(code)&&/\battach\b/i.test(message)&&/\b(?:not supported|unsupported|disabled|not authorized|not permitted|not allowed)\b/i.test(message);
}
// Internal exact request schedule. Only accepted own SELECT responses
// with explicit native rows_read and zero rows_written contribute to the
// cumulative 4096 reservation. HTTP authorization/protocol ATTACH denials
// establish no successful application execution, NOT metered billing zero;
// never claim provider account-meter consumption from these responses.
async function runFixedProbes({candidates,tokens,tokenExpiry,current,recheckMain,fetchImpl,clock,progress}){
 const [da,db]=candidates;
 const sequence=[['ownA',da,0,'SELECT 7391 AS probe','own'],['ownB',db,1,'SELECT 7391 AS probe','own'],
  ['crossAB',db,0,'SELECT 7391 AS probe','cross'],['crossBA',da,1,'SELECT 7391 AS probe','cross'],['attachAB',da,0,'ATTACH "'+db.id+'" AS ytmr_scope_probe','attach']];
 for(const [check,target,i,sql,kind] of sequence){
  current();await recheckMain();const wait=Math.min(fixedReaderPlanV6.maxRequestMs,current(),tokenExpiry[i]-clock());
  must(Number.isSafeInteger(wait)&&wait>0&&progress.requests<fixedReaderPlanV6.maxRequests);
  const url='https://'+target.host+'/v2/pipeline',body=JSON.stringify({requests:[{type:'execute',stmt:{sql,want_rows:true}},{type:'close'}]});
  must(Buffer.byteLength(body)<=fixedReaderPlanV6.maxRequestBytes);
  progress.requests++;
  const r=await fetchImpl(url,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(wait),headers:{Authorization:'Bearer '+tokens[i],'Content-Type':'application/json'},body});
  current();must(r?.redirected!==true&&r.url===url);
  let out=null;if(r.status===200&&kind!=='cross')out=await bounded(r);else await r.body?.cancel();
  must(verifyScopedResponseV6(kind,r.status,out));
  if(kind==='own'){
   const read=out.results[0].response.result.rows_read;
   must(natural(read)&&progress.meteredOwnRowsRead+read<=fixedReaderPlanV6.readReservationRows);
   progress.meteredOwnRowsRead+=read;
  }
  progress.checks[check]=true;current();
 }
 await recheckMain();current();must(progress.requests===5&&Object.values(progress.checks).every(v=>v===true));
}
// Fixture-only exact transport contract, deliberately invalid hosts/tokens
// and a synthetic fetch. It has no caller-selected URL, token or SQL, no
// actual native provenance brand, and cannot open the production route.
export async function verifySyntheticFixedProbeContractV6(fetchImpl){
 must(typeof fetchImpl==='function'&&fetchImpl!==globalThis.fetch);
 const progress={requests:0,meteredOwnRowsRead:0,checks:checksZero()};
 try{
  await runFixedProbes({candidates:[{host:'fixture-a.turso.invalid',id:'00000000-0000-4000-8000-000000000001'},
   {host:'fixture-b.turso.invalid',id:'00000000-0000-4000-8000-000000000002'}],tokens:['synthetic-a','synthetic-b'],tokenExpiry:[60000,60000],
   current:()=>5000,recheckMain:async()=>{},fetchImpl,clock:()=>1000,progress});
  return Object.freeze({status:'synthetic_fixed_probe_contract_verified',requests:progress.requests,meteredOwnRowsRead:progress.meteredOwnRowsRead,providerPermit:false,fixtureOnly:true});
 }catch{return Object.freeze({status:'synthetic_fixed_probe_contract_blocked',requests:progress.requests,meteredOwnRowsRead:progress.meteredOwnRowsRead,providerPermit:false,fixtureOnly:true});}
}
// One exact direct HTTPS call after genuine private native review brand.
// No reusable request signing key, management bearer, redirects, retries,
// arbitrary endpoint or token sent to Render. Metadata is not data-plane.
async function retrieveRunnerFreshMetadata({binding,recipientPrivateKey,pre,prior,receipt,fetchImpl,clock,current}){
 const native=nativeClaimProvenanceV6(receipt);
 must(nativeRunnerFreshMetadataV6Enabled===true&&fetchImpl===globalThis.fetch&&!!native&&
  native.freshnessProofDigest===binding.proofDigest&&native.claim.digest===binding.config.claimDigest&&native.claim.targetRunId===binding.config.targetRunId);
 validateRunnerReceiverV6(binding,recipientPrivateKey);
 await native.recheckMain();const ms=Math.min(18000,current()),requestStartedAt=clock();
 must(ms>=1000);
 const r=await fetchImpl(runnerFinalMetadataEndpointV6,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(ms),
  headers:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(binding.requestRaw)),[runnerFinalMetadataAdmissionHeaderV6]:binding.admissionBase64},body:binding.requestRaw});
 must(r?.status===200&&r.redirected===false&&r.url===runnerFinalMetadataEndpointV6);
 const reader=r.body?.getReader();must(!!reader);let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();current();if(done)break;size+=value.byteLength;must(size<=140*1024);chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const sealed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 current();return openRunnerFinalMetadataV6({binding,recipientPrivateKey,sealed,pre,prior,requestStartedAt,receivedAt:clock()});
}
export async function runProtectedTursoReaderV6({bundle,env,tokenA,tokenB,runnerTemp,cwd,fetchImpl=globalThis.fetch,clock=Date.now,elapsed=defaultElapsed}={}){
 const blocked=(requests=0)=>Object.freeze({status:'blocked',requests,...flags});
 // Never even read protected environment/token parameters if disarmed.
 if(nativeClaimV6Enabled!==true)return blocked();
 let tmp=null,handle=null,dir=null,tokens=[];
 const progress={requests:0,meteredOwnRowsRead:0,checks:checksZero()};
 try{
  must(fetchImpl===globalThis.fetch&&clock===Date.now&&elapsed===defaultElapsed&&env===process.env&&cwd===process.cwd()&&runnerTemp===env.RUNNER_TEMP&&typeof bundle==='string'&&Buffer.byteLength(bundle)<=256*1024&&typeof runnerTemp==='string'&&resolve(runnerTemp)===runnerTemp&&typeof cwd==='string'&&resolve(cwd)===cwd&&Number.isInteger(process.getuid?.()));
  const b=JSON.parse(bundle);
  const freshMode=exact(b,['preTokenRaw','staticPlanRaw','finalRaw','protectionRaw','freshnessRaw','recipientPrivateKey']);
  must((exact(b,['preTokenRaw','staticPlanRaw','finalRaw','protectionRaw'])&&env.YTMR_TURSO_V6_RUNNER_FINAL_READ!=='1'&&!env.YTMR_TURSO_V6_RUNNER_FINAL_PROOF_DIGEST||freshMode&&nativeRunnerFreshMetadataV6Enabled===true&&env.YTMR_TURSO_V6_RUNNER_FINAL_READ==='1')&&JSON.stringify(b)===bundle);
  const pre=validatePreTokenEvidenceV6(b.preTokenRaw),plan=validateStaticPlanV6(b.staticPlanRaw,pre),started=clock(),monoStart=elapsed();
  must(pos(started)&&Number.isFinite(monoStart)&&plan.record.sourceSha===env.EXPECTED_SOURCE_SHA&&plan.staticPlanDigest===env.EXPECTED_PLAN_DIGEST&&
   pre.resourcePairDigest===env.EXPECTED_RESOURCE_PAIR_DIGEST&&pre.accountDigest===env.YTMR_TURSO_V6_ACCOUNT_DIGEST&&
   plan.record.environmentId===Number(env.YTMR_TURSO_V6_ENVIRONMENT_ID)&&plan.record.reviewerId===Number(env.YTMR_TURSO_V6_REVIEWER_ID));
  const digests=await Promise.all(['./cloud-turso-native-claim-v6.mjs','./cloud-turso-native-evidence-v6.mjs','./cloud-turso-scoped-reader-v6.mjs'].map(x=>readFile(new URL(x,import.meta.url)).then(H)));
  must(digests[0]===plan.record.claimSourceDigest&&digests[1]===plan.record.evidenceSourceDigest&&digests[2]===plan.record.readerSourceDigest);
  const evidenceArgs={pre,plan,finalRaw:b.finalRaw,protectionRaw:b.protectionRaw,tokenA,tokenB,at:started};
  const final=freshMode?validatePriorRunnerOwnerEvidenceV6(evidenceArgs):validateFinalEvidenceV6(evidenceArgs);
  must(final.record.claimMainSha===env.YTMR_TURSO_V6_CLAIM_MAIN_SHA&&final.record.claimDigest===env.YTMR_TURSO_V6_CLAIM_DIGEST);
  const binding=freshMode?validateRunnerFreshnessBindingV6({raw:b.freshnessRaw,pre,plan,prior:final,claim:{digest:final.record.claimDigest,targetRunId:Number(env.YTMR_TURSO_V6_ARMED_TARGET_RUN_ID)},at:started}):null;
  if(binding)must(binding.proofDigest===env.YTMR_TURSO_V6_RUNNER_FINAL_PROOF_DIGEST);
  const receipt=binding?await verifyNativeRunnerFreshAuthorizationV6({cwd,env,fetchImpl,clock,binding}):await verifyNativeClaimAuthorizationV6({cwd,env,fetchImpl,clock,finalEvidenceDigest:final.finalEvidenceDigest,protectionEvidenceDigest:final.protectionEvidenceDigest,protectionRaw:b.protectionRaw});
  const native=nativeClaimProvenanceV6(receipt);
  must(!!native&&native.finalEvidenceDigest===final.finalEvidenceDigest&&native.protectionEvidenceDigest===final.protectionEvidenceDigest&&verifyNativeChronologyV6({pre,final,...native}));
  let deadline=binding?Math.min(binding.expiresAt,...final.record.tokens.map(t=>t.tokenExpiresAt)):final.validUntil,monoDeadline=monoStart+deadline-started;
  let high=started,mono=monoStart;
  const current=()=>{const at=clock(),m=elapsed();must(pos(at)&&at>=high&&at<deadline&&Number.isFinite(m)&&m>=mono&&m<monoDeadline);high=at;mono=m;return Math.min(deadline-at,Math.floor(monoDeadline-m));};
  // Supplemental local one-shot marker; global durability comes ONLY from
  // verified signed-main claim, not this ephemeral runner directory.
  current();tmp=join(runnerTemp,'ytmr-turso-v6-'+native.claim.digest);await mkdir(tmp,{mode:0o700});const st=await lstat(tmp);
  must(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700&&await realpath(tmp)===tmp);
  dir=await open(tmp,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  handle=await open(join(tmp,'claimed.jsonl'),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  const common={version:1,kind:'ytmr-turso-native-reader-outcome-v6',sourceSha:native.sourceSha,claimMainSha:native.mainSha,claimDigest:native.claim.digest,
   staticPlanDigest:plan.staticPlanDigest,resourcePairDigest:pre.resourcePairDigest,finalEvidenceDigest:final.finalEvidenceDigest,readerPlanDigest:readerPlanDigestV6};
  await handle.writeFile(JSON.stringify({...common,state:'claimed'})+'\n');await handle.sync();await dir.sync();current();
  let fresh=null;
  if(binding){
   fresh=await retrieveRunnerFreshMetadata({binding,recipientPrivateKey:b.recipientPrivateKey,pre,prior:final,receipt,fetchImpl,clock,current});
   b.recipientPrivateKey=null;deadline=Math.min(deadline,fresh.validUntil);monoDeadline=Math.min(monoDeadline,monoStart+deadline-started);current();
   await handle.writeFile(JSON.stringify({state:'fresh_metadata_verified',receiptDigest:fresh.receiptDigest,observedAt:fresh.observedAt})+'\n');await handle.sync();await dir.sync();current();
  }
  tokens=[tokenA,tokenB];
  await runFixedProbes({candidates:pre.record.candidates,tokens,tokenExpiry:final.record.tokens.map(t=>t.tokenExpiresAt),
   current,recheckMain:native.recheckMain,fetchImpl,clock,progress});
  const payload=Object.freeze({...common,status:'read_only_scope_verified_pending_dashboard_cleanup',requests:progress.requests,
   meteredOwnRowsRead:progress.meteredOwnRowsRead,providerAccountMeterConsumptionVerified:false,...(fresh?{freshMetadataReceiptDigest:fresh.receiptDigest}:{}),checks:Object.freeze({...progress.checks}),...flags});
  const result=Object.freeze({...payload,outcomeDigest:H(JSON.stringify(payload))});
  await handle.writeFile(JSON.stringify({state:'settled',result})+'\n');await handle.sync();await dir.sync();current();return result;
 }catch{return blocked(progress.requests);}
 finally{tokens.fill(null);await handle?.close().catch(()=>{});await dir?.close().catch(()=>{});/* retain local spent marker for this runner, no retry */}
}
