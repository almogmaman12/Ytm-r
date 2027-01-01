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
  'durable_attempt_unavailable','fencing_proof_unconfirmed','legacy_probe_enabled','quota_or_proof_store_unavailable','already_checked','disabled','ambiguous_admin_mode','free_plan_or_access_unconfirmed',
  'free_plan_catalog_or_subscription_unconfirmed','inventory_or_usage_unconfirmed','invalid_inventory_or_usage',
  'partial_inventory','live_database_unmatched','existing_group_unconfirmed','metadata_unconfirmed','other_blocked',
  'organization_slug_missing','organization_slug_invalid','management_token_missing','management_token_invalid',
  'live_database_url_missing','live_database_url_invalid','organization_mismatch','organization_denied','organization_not_found',
  'organization_conflict','organization_rate_limited','organization_unknown','ambiguous_inventory','invalid_nonce',
  'candidate_name_unconfirmed','candidate_absence_unconfirmed']);
const cleanupStates=new Set(['verified','unconfirmed','not_requested','absence_unconfirmed']);
const fixed=(v,set)=>set.includes(v)?v:'unknown';
function safeConfiguration(c){if(!c||typeof c!=='object')return null;const evidence={endpointStatus:fixed(c.endpointStatus,['available','denied','not_found','conflict','rate_limited','unknown']),sizeSyntax:fixed(c.sizeSyntax,['absent','null','units','bytes','numeric_bytes','invalid']),sizeWithinTestLimit:fixed(c.sizeWithinTestLimit,['unconfirmed','within','exceeds'])};
  for(const k of ['allowAttach','blockReads','blockWrites','deleteProtection'])evidence[k]=fixed(c[k],['absent','false','true','null','invalid']);return evidence;
}
function safeConfigurationRepair(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const initial=safeConfiguration(value.initial);
  if(!initial)return null;
  const stage=fixed(value.stage,['not_needed','ineligible_initial','pre_patch_identity_unconfirmed','patch_unconfirmed','post_patch_identity_unconfirmed','readback_unconfirmed','verified']);
  return {initial,stage,...(Object.hasOwn(value,'patchStatus')?{patchStatus:fixed(value.patchStatus,['available','unknown','not_found','denied','conflict','rate_limited'])}:{})};
}
// Preflight returns fixed internal reason codes plus optional subchecks.
// Preserve only the closed diagnostic enums on a blocked admin operation;
// never log provider reply bodies, URLs, identifiers, credentials or usage.
function safeMetadataFailure(m){
  if(!m||typeof m!=='object'||Array.isArray(m))return null;
  const endpoint=['available','denied','not_found','conflict','rate_limited','unknown'];
  const flag=v=>v===true?'yes':v===false?'no':'unknown';
  const e={plan:fixed(m.plan,['free','non_free_or_unknown','unknown']),overages:fixed(m.overages,['disabled','enabled','unknown']),
    accountScopeVerified:flag(m.accountScopeVerified),liveGroupVerified:flag(m.liveGroupVerified)};
  if(m.planEvidence&&typeof m.planEvidence==='object'&&!Array.isArray(m.planEvidence)){
    const p=m.planEvidence;e.billing={catalogStatus:fixed(p.catalogStatus,endpoint),subscriptionStatus:fixed(p.subscriptionStatus,endpoint),verified:flag(p.verified),
      check:fixed(p.check,['billing_verified','billing_endpoint_unconfirmed','billing_catalog_shape','billing_subscription_plan','billing_subscription_overages',
        'billing_catalog_identity','billing_catalog_price','billing_subscription_timeline','billing_catalog_quota'])};
    if(Object.hasOwn(p,'timelineEvidence'))e.billing.timelineEvidence=fixed(p.timelineEvidence,['not_applicable','one_unspecified','explicit_agreement','invalid','conflict']);
  }
  if(m.groupEvidence&&typeof m.groupEvidence==='object'&&!Array.isArray(m.groupEvidence)){
    const g=m.groupEvidence;e.group={databaseStatus:fixed(g.databaseStatus,endpoint),groupStatus:fixed(g.groupStatus,endpoint),
      check:fixed(g.check,['group_verified','unconfirmed','group_endpoint_unconfirmed','database_metadata_invalid','database_identity_mismatch',
        'group_name_mismatch','group_uuid_invalid','group_locations_invalid','selected_group_multi_location','group_plan_quota_exceeded',
        'group_inventory_unconfirmed','group_inventory_ambiguous','group_inventory_usage_mismatch'])};
    if(Object.hasOwn(g,'inventoryStatus'))e.group.inventoryStatus=fixed(g.inventoryStatus,endpoint);
  }
  return e;
}
function safeReport(r){
  const repair=safeConfigurationRepair(r?.configurationRepair),metadataFailure=r?.status==='blocked'?safeMetadataFailure(r.metadataFailure):null;
  return {status:statuses.has(r?.status)?r.status:'blocked',reason:r?.reason?(reasons.has(r.reason)?r.reason:'other_blocked'):null,
    cleanup:cleanupStates.has(r?.cleanup)?r.cleanup:'not_requested',tables:Number.isSafeInteger(r?.tables)&&r.tables>=0&&r.tables<=18?r.tables:0,
    batches:Number.isSafeInteger(r?.batches)&&r.batches>=0&&r.batches<=36?r.batches:0,
    fenceVerified:r?.status==='verified'&&!!r?.fencing&&['staleRejected','unfencedRejected','rollbackVerified','singleWinner','ticketCleared'].every(k=>r.fencing[k]===true),
    ...(r?.candidateConfiguration?{candidateConfiguration:safeConfiguration(r.candidateConfiguration)}:{}),...(repair?{configurationRepair:repair}:{}),...(metadataFailure?{metadataFailure}:{}),eligible:false};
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
    const testing=env.CLOUD_TURSO_SYNTHETIC_V2_TEST==='1',reading=env.CLOUD_TURSO_SYNTHETIC_V2_REPORT==='1';
    if(!testing&&!reading)return Promise.resolve(result('deferred','disabled'));
    const finish=r=>{const report=safeReport(r);log(reading?'Turso isolated v2 stored evidence':'Turso isolated v2 qualification',JSON.stringify(report));return report;};
    if(testing&&reading)return Promise.resolve(finish(result('blocked','ambiguous_admin_mode')));
    const cap=reading?8:MAX_REQUESTS;
    if(env.CLOUD_TURSO_SYNTHETIC_TEST==='1')return Promise.resolve(finish(result('blocked','legacy_probe_enabled')));
    if(!env.TURSO_DATABASE_URL)return Promise.resolve(finish(result('blocked','live_database_url_missing')));
    if(!crypt||!budget(cap,0))return Promise.resolve(finish(result('blocked','quota_or_proof_store_unavailable')));
    active=true;
    flight=(async()=>{
      let observed=0;
      try{
        // Fresh provider-reported account/plan/overage/inventory and
        // conservative row headroom checks before any proof DB operation.
        const m=await metadata();
        if(!m?.readyForIsolatedCheck||m.plan!=='free'||m.overages!=='disabled'||m.accountScopeVerified!==true||
          !Number.isSafeInteger(m.checkedAt)||now()<m.checkedAt||now()-m.checkedAt>60_000){
          const stale=Number.isSafeInteger(m?.checkedAt)&&(now()<m.checkedAt||now()-m.checkedAt>60_000);
          return finish({...result('blocked',m?.reason|| (stale?'metadata_stale':'metadata_unconfirmed')),metadataFailure:m});
        }
        if(!budget(cap,observed))return finish(result('deferred','quota_reserved'));
        const atomic=makeAtomic();
        const available=count=>count<=cap-observed&&budget(count,observed);
        const permitBatch=()=>{if(reading||!available(1))return false;observed++;store.observe();return true;};
        const proof=makeProof({
          run:batch=>{if(!available(1)||reading&&batch.some(x=>!/^SELECT\s/i.test(x.sql)))throw Error('proof quota reserved');observed++;return store.run(()=>atomic(batch));},
          scope:createHash('sha256').update(env.TURSO_DATABASE_URL).digest('hex'),codec:crypt,now,allowV2:testing,
          budget:available,
          makeLifecycle:claimAttempt=>{if(reading)throw Error('stored evidence only');return makeLifecycle(env,{now,claimAttempt:async claim=>{
            // Full independent lifecycle preflight precedes this callback.
            // Reserve enough for all remaining fixed data and proof requests.
            if(!available(44))return false;return claimAttempt(claim);
          },allowV2:true,permitBatch});}
        });
        return finish(await (reading?proof.stored():proof.check()));
      }catch{return finish(result('blocked','proof_unconfirmed'));}
    })().finally(()=>{active=false;flight=null;});
    return flight;
  }
  return {run,active:()=>active};
}
module.exports={createTursoV2Admin,MAX_REQUESTS,safeReport};
