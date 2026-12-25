'use strict';
// Explicit single administrative synthetic qualification. No public entry,
// user data, PostgreSQL readiness dependence, automatic provider election,
// secret export or retry timer. Existing v1 encrypted proof must certify
// the exact zero-batch configuration failure and successful cleanup.
const {createHash}=require('node:crypto');
const {createAppProofV2}=require('./cloud-turso-app-proof-v2');
const {preflightV2,lifecycleV2}=require('./turso-isolated-preflight');
const MAX_REQUESTS=64,EMERGENCY_FRACTION=.25;
const statuses=new Set(['verified','blocked','deferred','not_run','metadata_verified']);
const reasons=new Set(['creation_not_authorized','v1_retry_not_qualified','previous_probe_unconfirmed',
  'proof_unconfirmed','explicit_v2_opt_in_required','quota_reserved','test_database_configuration_unconfirmed',
  'creation_denied','creation_conflict','creation_unconfirmed','metadata_stale','group_identity_changed',
  'created_identity_unconfirmed','created_inventory_unconfirmed','candidate_host_unconfirmed',
  'ephemeral_token_unconfirmed','synthetic_test_unconfirmed','synthetic_batch_unconfirmed','cleanup_unconfirmed',
  'durable_attempt_unavailable','fencing_proof_unconfirmed','legacy_probe_enabled','quota_or_proof_store_unavailable','already_checked','disabled','free_plan_or_access_unconfirmed',
  'free_plan_catalog_or_subscription_unconfirmed','inventory_or_usage_unconfirmed','invalid_inventory_or_usage',
  'partial_inventory','live_database_unmatched','existing_group_unconfirmed','metadata_unconfirmed','other_blocked']);
const cleanupStates=new Set(['verified','unconfirmed','not_requested','absence_unconfirmed']);
function safeReport(r){
  return {status:statuses.has(r?.status)?r.status:'blocked',reason:r?.reason?(reasons.has(r.reason)?r.reason:'other_blocked'):null,
    cleanup:cleanupStates.has(r?.cleanup)?r.cleanup:'not_requested',tables:Number.isSafeInteger(r?.tables)&&r.tables>=0&&r.tables<=18?r.tables:0,
    batches:Number.isSafeInteger(r?.batches)&&r.batches>=0&&r.batches<=36?r.batches:0,
    fenceVerified:r?.status==='verified'&&!!r?.fencing&&['staleRejected','unfencedRejected','rollbackVerified','singleWinner','ticketCleared'].every(k=>r.fencing[k]===true),
    eligible:false};
}
function createTursoV2Admin({env=process.env,store,crypt,now=Date.now,
  makeAtomic=()=>require('./cloud-atomic').tursoHTTP(env,globalThis.fetch,{maxResponseBytes:256*1024}),metadata=()=>preflightV2(env,{now}),
  makeProof=createAppProofV2,makeLifecycle=lifecycleV2,log=console.log}={}){
  let started=false,active=false,flight=null;
  const result=(status,reason)=>({status,reason,eligible:false});
  function budget(count,observed){
    const q=store?.info?.();
    return store?.configured===true&&q&&Number.isSafeInteger(count)&&count>=1&&count<=MAX_REQUESTS-observed&&
      Number.isFinite(q.limit)&&Number.isFinite(q.used)&&q.blockedUntil<=now()&&
      q.limit-q.used>=count+Math.ceil(q.limit*EMERGENCY_FRACTION);
  }
  function run(){
    if(flight)return flight;
    if(started)return Promise.resolve(result('deferred','already_checked'));
    started=true;
    if(env.CLOUD_TURSO_SYNTHETIC_V2_TEST!=='1')return Promise.resolve(result('deferred','disabled'));
    const finish=r=>{const report=safeReport(r);log('Turso isolated v2 qualification',JSON.stringify(report));return report;};
    if(env.CLOUD_TURSO_SYNTHETIC_TEST==='1')return Promise.resolve(finish(result('blocked','legacy_probe_enabled')));
    if(!crypt||!env.TURSO_DATABASE_URL||!budget(MAX_REQUESTS,0))return Promise.resolve(finish(result('blocked','quota_or_proof_store_unavailable')));
    active=true;
    flight=(async()=>{
      let observed=0;
      try{
        // Fresh provider-reported account/plan/overage/inventory and
        // conservative row headroom checks before any proof DB operation.
        const m=await metadata();
        if(!m?.readyForIsolatedCheck||m.plan!=='free'||m.overages!=='disabled'||m.accountScopeVerified!==true||
          !Number.isSafeInteger(m.checkedAt)||now()<m.checkedAt||now()-m.checkedAt>60_000)return finish(result('blocked',m?.reason||'metadata_unconfirmed'));
        if(!budget(MAX_REQUESTS,observed))return finish(result('deferred','quota_reserved'));
        const atomic=makeAtomic();
        const permitBatch=()=>{if(!budget(1,observed))return false;observed++;store.observe();return true;};
        const proof=makeProof({
          run:batch=>{if(!budget(1,observed))throw Error('proof quota reserved');observed++;return store.run(()=>atomic(batch));},
          scope:createHash('sha256').update(env.TURSO_DATABASE_URL).digest('hex'),codec:crypt,now,allowV2:true,
          budget:count=>budget(count,observed),
          makeLifecycle:claimAttempt=>makeLifecycle(env,{now,claimAttempt:async claim=>{
            // Full independent lifecycle preflight precedes this callback.
            // Reserve enough for all remaining fixed data and proof requests.
            if(!budget(44,observed))return false;return claimAttempt(claim);
          },allowV2:true,permitBatch})
        });
        return finish(await proof.check());
      }catch{return finish(result('blocked','proof_unconfirmed'));}
    })().finally(()=>{active=false;flight=null;});
    return flight;
  }
  return {run,active:()=>active};
}
module.exports={createTursoV2Admin,MAX_REQUESTS,safeReport};
