'use strict';
// Exact owner-authorized, default-off administrative configuration probe.
// No public endpoint, candidate data-plane token, normal DB call or routing.
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {createSizeConfigurationProofV4,allowedProofBatch}=require('./cloud-turso-size-proof-v4');
const {preflightV2,lifecycleSizeConfigurationV4}=require('./turso-isolated-preflight');
const {safeReport:baseReport}=require('./cloud-turso-v2-admin');
const MAX_REQUESTS=12,READ_REQUESTS=3,MAX_AUTH_WINDOW_MS=30*60_000,EMERGENCY_FRACTION=.25;
const ownReasons=new Set(['v3_size_retry_not_qualified','explicit_size_v4_opt_in_required','configuration_proof_unconfirmed','authorization_window_invalid','attachment_control_unconfirmed']);
const kinds=new Set(['json','http_error','redirect','timeout','invalid_json','body_limit','missing_body','body_unconfirmed','network_or_redirect']);
function safeManagement(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const out={};
  for(const key of ['create','initialConfiguration','patch','readback']){
    const r=value[key];if(!r||typeof r!=='object'||Array.isArray(r))continue;
    out[key]={httpStatus:Number.isSafeInteger(r.httpStatus)&&r.httpStatus>=100&&r.httpStatus<=599?r.httpStatus:null,kind:kinds.has(r.kind)?r.kind:'unknown'};
  }
  return out;
}
function safeReport(r){
  const report=baseReport(r),managementEvidence=safeManagement(r?.managementEvidence);
  if(ownReasons.has(r?.reason))report.reason=r.reason;
  const read=managementEvidence?.readback??managementEvidence?.initialConfiguration;
  const sizeCapVerified=read?.kind==='json'&&read.httpStatus>=200&&read.httpStatus<=299&&report.candidateConfiguration?.sizeWithinTestLimit==='within'&&['bytes','units','numeric_bytes'].includes(report.candidateConfiguration?.sizeSyntax)&&report.candidateConfiguration?.endpointStatus==='available';
  const attachmentVerified=sizeCapVerified&&report.candidateConfiguration?.allowAttach==='false';
  return {...report,...(managementEvidence?{managementEvidence}:{}),kind:'size_configuration_only',sizeCapVerified:!!sizeCapVerified,attachmentVerified:!!attachmentVerified,
    applicationCertified:false,eligible:false,batches:0,tables:0,fenceVerified:false};
}
function createTursoSizeV4Admin({env=process.env,store,crypt,now=Date.now,monotonicNow=()=>performance.now(),
  makeAtomic=()=>require('./cloud-atomic').tursoHTTP(env,globalThis.fetch,{maxResponseBytes:256*1024}),
  metadata=()=>preflightV2(env,{now}),makeProof=createSizeConfigurationProofV4,makeLifecycle=lifecycleSizeConfigurationV4,log=console.log}={}){
  let started=false,active=false,flight=null;
  const result=(status,reason)=>({status,reason,eligible:false,applicationCertified:false,kind:'size_configuration_only'});
  function budget(count,observed){
    const q=store?.info?.();
    return store?.configured===true&&q&&Number.isSafeInteger(count)&&count>=1&&count<=MAX_REQUESTS-observed&&
      Number.isFinite(q.limit)&&Number.isFinite(q.used)&&q.blockedUntil<=now()&&q.limit-q.used>=count+Math.ceil(q.limit*EMERGENCY_FRACTION);
  }
  let authorizationWindow,authorizationFailed=false;
  const authorization=()=>{
    const value=env.CLOUD_TURSO_SIZE_V4_AUTHORIZED_UNTIL,at=now(),mono=monotonicNow();
    if(authorizationFailed)return false;
    const fail=()=>{authorizationFailed=true;return false;};
    if(typeof value!=='string'||!/^\d{13}$/.test(value)||!Number.isSafeInteger(at)||!Number.isFinite(mono)||mono<0)return fail();
    const until=Number(value),remaining=until-at;
    if(remaining<=0||remaining>MAX_AUTH_WINDOW_MS)return fail();
    if(!authorizationWindow){authorizationWindow={value,wall:at,mono,deadline:mono+remaining};}
    const w=authorizationWindow;
    // Invalid or backwards clocks, changing authorization, or elapsed
    // monotonic deadline cannot resurrect an expired mutation permission.
    if(value!==w.value||at<w.wall||mono<w.mono||mono>=w.deadline)return fail();
    w.wall=at;w.mono=mono;return true;
  };
  function run(){
    if(flight)return flight;
    if(started)return Promise.resolve(result('deferred','already_checked'));
    started=true;
    const testing=env.CLOUD_TURSO_SIZE_V4_TEST==='1',reading=env.CLOUD_TURSO_SIZE_V4_REPORT==='1';
    if(!testing&&!reading)return Promise.resolve(result('deferred','disabled'));
    const finish=r=>{const report=safeReport(r);log(reading?'Turso isolated v4 size configuration stored evidence':'Turso isolated v4 size configuration qualification',JSON.stringify(report));return report;};
    if(testing&&reading)return Promise.resolve(finish(result('blocked','ambiguous_admin_mode')));
    if(['CLOUD_TURSO_SYNTHETIC_TEST','CLOUD_TURSO_SYNTHETIC_V2_TEST','CLOUD_TURSO_SYNTHETIC_V2_REPORT','CLOUD_TURSO_CONFIG_V3_TEST','CLOUD_TURSO_CONFIG_V3_REPORT'].some(k=>env[k]==='1'))return Promise.resolve(finish(result('blocked','legacy_probe_enabled')));
    if(testing&&!authorization())return Promise.resolve(finish(result('blocked','authorization_window_invalid')));
    const cap=reading?READ_REQUESTS:MAX_REQUESTS;
    if(!env.TURSO_DATABASE_URL)return Promise.resolve(finish(result('blocked','live_database_url_missing')));
    if(!crypt||!budget(cap,0))return Promise.resolve(finish(result('blocked','quota_or_proof_store_unavailable')));
    active=true;
    flight=(async()=>{
      let observed=0;
      try{
        const m=await metadata();
        if(!m?.readyForIsolatedCheck||m.plan!=='free'||m.overages!=='disabled'||m.accountScopeVerified!==true||
          !Number.isSafeInteger(m.checkedAt)||now()<m.checkedAt||now()-m.checkedAt>60_000){
          const stale=Number.isSafeInteger(m?.checkedAt)&&(now()<m.checkedAt||now()-m.checkedAt>60_000);
          return finish({...result('blocked',m?.reason||(stale?'metadata_stale':'metadata_unconfirmed')),metadataFailure:m});
        }
        if(!budget(cap,observed))return finish(result('deferred','quota_reserved'));
        if(testing&&!authorization())return finish(result('blocked','authorization_window_invalid'));
        const atomic=makeAtomic();
        const available=count=>count<=cap-observed&&budget(count,observed);
        const proof=makeProof({
          run:batch=>{if(!available(1)||!allowedProofBatch(batch,reading))throw Error('configuration proof quota or statement scope');observed++;return store.run(()=>atomic(batch));},
          scope:createHash('sha256').update(env.TURSO_DATABASE_URL).digest('hex'),codec:crypt,now,allowConfigurationV4:testing,budget:available,
          makeLifecycle:claimAttempt=>{if(reading)throw Error('stored evidence only');return makeLifecycle(env,{now,
            allowConfigurationV4:true,permitMutation:authorization,claimAttempt:async claim=>{
              // Authorization is checked again immediately before the durable
              // claim. The lifecycle rechecks before each new provider mutation;
              // exact-identity cleanup may still finish after expiry.
              if(!authorization()||!available(6))return false;return claimAttempt(claim);
            }});}
        });
        return finish(await (reading?proof.stored():proof.check()));
      }catch{return finish(result('blocked','proof_unconfirmed'));}
    })().finally(()=>{active=false;flight=null;});
    return flight;
  }
  return {run,active:()=>active};
}
module.exports={createTursoSizeV4Admin,safeReport,MAX_REQUESTS,MAX_AUTH_WINDOW_MS};
