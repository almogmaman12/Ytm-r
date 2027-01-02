// Canonical dashboard observation contract. No provider management, token
// mint, secret read or network. No invented evidence issuer. The actual
// owner must independently review the authenticated dashboard observations
// and bind these exact digests in the native protected environment review.
import {createHash,pbkdf2Sync,timingSafeEqual} from 'node:crypto';
const fail=()=>Error('Turso v6 dashboard evidence unconfirmed'),must=x=>{if(x!==true)throw fail();};
const H=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const slug=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,99}$/.test(x);
const host=x=>typeof x==='string'&&x.length<=253&&x.endsWith('.turso.io')&&x.slice(0,-9).split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s));
const pos=x=>Number.isSafeInteger(x)&&x>0,natural=x=>Number.isSafeInteger(x)&&x>=0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const keys=['databases','storage_bytes','rows_read','rows_written','bytes_synced'];
const reference={databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000};
const reserve={databases:0,storage_bytes:64*1024*1024,rows_read:4096,rows_written:0,bytes_synced:0};
export const fixedReaderPlanV6=freeze({version:1,kind:'ytmr-turso-protected-scoped-reader-v6',provider:'Turso',mode:'read_only_scope_smoke',hardPerDatabaseCapVerified:false,
 maxRequests:5,maxRequestBytes:1024,maxResponseBytes:8192,maxRequestMs:6000,applicationRowsWritten:0,applicationPayloadBytes:0,syncBytes:0,
 storageReservationBytes:reserve.storage_bytes,readReservationRows:reserve.rows_read,sequence:['ownA','ownB','crossAB','crossBA','attachAB']});
export const readerPlanDigestV6=H(JSON.stringify(fixedReaderPlanV6));
export const dashboardEvidenceDigestV6=x=>H(JSON.stringify(x));
const inventoryFields=['idDigest','hostDigest','resourceDigest','groupDigest'];
const candidateFields=['role','name','id','host','groupUuid','createdAt','creationReceiptDigest'];
const quotaFields=['accountUuid','source','limitSource','observedAt','plan','catalogZeroPrice','organizationOverages','subscriptionOverages','inventoryComplete','usage','limits','receiptDigest','groupCount','locationCount','groupLimit','locationLimit'];
const preFields=['version','kind','accountUuid','groupUuid','groupLocations','before','middle','after','beforeQuota','middleQuota','afterQuota','candidates','inventoryReceiptDigest','groupReceiptDigest','issuedAt'];
// Actual separately approved supplemental branch ruleset, not a change to
// either preexisting ruleset or its known nonempty bypass list. Production
// source remains disarmed; activation anchor is independently observed.
export const nativeRepositoryV6=freeze({id:1430753147,name:'Ytm-r',fullName:'almogmaman12/Ytm-r'});
export const nativeOwnerV6=freeze({id:182154130,login:'almogmaman12'});
// Independently read back as empty with exact owner-only protected rule.
export const nativeEnvironmentV6=freeze({id:32967450417,name:'isolated-turso-scoped-reader-v6',branchPolicyId:73753441,observedAt:Date.parse('2027-01-02T14:35:11.004Z')});
export const supplementalHistoryProtectionV6=freeze({id:31095657,name:'YTM Remote main history protection',createdAt:'2027-01-02T14:05:10.394Z',
 updatedAt:'2027-01-02T14:05:10.418Z',observedAt:Date.parse('2027-01-02T14:05:10.953Z'),anchorSha:'bf0d3d6b77b55904db38870c743d3d165f9473c7'});
const actor=(actor_id,actor_type)=>({actor_id,actor_type,bypass_mode:'always'});
export const preexistingRulesetsV6=freeze([
 {id:25779293,name:'rule',createdAt:'2026-10-24T10:59:23.288Z',updatedAt:'2026-11-26T11:44:09.555Z',bypassActors:[actor(14658,'Integration'),actor(1144995,'Integration'),actor(1236702,'Integration'),actor(5,'RepositoryRole')]},
 {id:28782399,name:'Main protection',createdAt:'2026-12-04T20:35:13.742Z',updatedAt:'2026-12-04T20:35:13.902Z',bypassActors:[actor(5,'RepositoryRole')]}
]);
const actorFields=['actor_id','actor_type','bypass_mode'];
export function canonicalBypassActorsV6(actors){
 must(Array.isArray(actors)&&actors.length<=32&&actors.every(a=>exact(a,actorFields)&&pos(a.actor_id)&&typeof a.actor_type==='string'&&/^[A-Za-z]{1,32}$/.test(a.actor_type)&&
  ['always','pull_request'].includes(a.bypass_mode)));
 const normalized=actors.map(a=>Object.fromEntries(actorFields.map(k=>[k,a[k]]))).sort((a,b)=>a.actor_type.localeCompare(b.actor_type)||a.actor_id-b.actor_id||a.bypass_mode.localeCompare(b.bypass_mode));
 must(new Set(normalized.map(a=>a.actor_type+':'+a.actor_id)).size===normalized.length);return normalized;
}
export const expectedRuleTypesV6=id=>id===31095657?['deletion','non_fast_forward']:id===25779293?['deletion','non_fast_forward','required_signatures','required_status_checks']:id===28782399?['deletion','non_fast_forward','required_status_checks']:null;
export const expectedMainRuleIdsV6=freeze([...preexistingRulesetsV6.map(r=>r.id),supplementalHistoryProtectionV6.id].sort((a,b)=>a-b));
export const expectedBypassActorsV6=id=>id===supplementalHistoryProtectionV6.id?[]:canonicalBypassActorsV6(preexistingRulesetsV6.find(r=>r.id===id)?.bypassActors);
const planFields=['version','kind','sourceSha','claimSourceDigest','evidenceSourceDigest','readerSourceDigest','readerPlanDigest','accountDigest','resourcePairDigest','preTokenEvidenceDigest','supplementalRuleId','activationAnchorSha','environmentId','reviewerId'];
const finalFields=['version','kind','sourceSha','claimMainSha','claimDigest','staticPlanDigest','preTokenEvidenceDigest','resourcePairDigest','accountUuid','groupUuid','after','quota','tokens',
 'inventoryReceiptDigest','groupReceiptDigest','protectionEvidenceDigest','issuedAt','expiresAt'];
const ruleFields=['id','name','target','enforcement','sourceType','source','createdAt','updatedAt','bypassActors','activeRuleTypes','conditions','rules','observationReceiptDigest'];
const relevantRules=['deletion','non_fast_forward','required_signatures','required_status_checks']; // actual PR receipts independently mandatory
const tokenFields=['role','resourceDigest','tokenDigest','tokenIssuedAt','tokenExpiresAt','issuanceReceiptDigest','authorization','scope'];
const protectionFields=['version','kind','sourceSha','claimMainSha','resourcePairDigest','observationReceiptDigest','mainRuleIds','rulesets','supplementalRuleId','activationAnchorSha','explicitEmptySupplementalBypassActors','existingBypassActorsPreserved','sourceSuite','claimSuite','deletionBlocked','nonFastForwardBlocked','observedAt'];
function canonical(raw,fields,max=128*1024){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<=max);const v=JSON.parse(raw);
 must(exact(v,fields)&&JSON.stringify(Object.fromEntries(fields.map(k=>[k,v[k]])))===raw);return v;
}
export function resourceIdentityV6(account,db){
 must(uuid(account)&&uuid(db.id)&&host(db.host)&&slug(db.name)&&uuid(db.groupUuid));
 return {idDigest:H(db.id),hostDigest:H(db.host),resourceDigest:H(JSON.stringify(['ytmr-turso-db-identity-v6',account,db.id,db.host,db.name,db.groupUuid])),groupDigest:H(db.groupUuid)};
}
function inventory(rows){
 must(Array.isArray(rows)&&rows.length>=1&&rows.length<=100&&rows.every(r=>exact(r,inventoryFields)&&inventoryFields.every(k=>hex(r[k])))&&
 ['idDigest','hostDigest','resourceDigest'].every(k=>new Set(rows.map(r=>r[k])).size===rows.length));
 return rows.map(x=>Object.fromEntries(inventoryFields.map(k=>[k,x[k]]))).sort((a,b)=>a.resourceDigest.localeCompare(b.resourceDigest));
}
function quota(q,account,at,count,newDBs){
 must(exact(q,quotaFields)&&q.accountUuid===account&&q.source==='authenticated_provider_account'&&q.limitSource==='authenticated_provider_plan'&&
 ['free','starter'].includes(q.plan)&&q.catalogZeroPrice===true&&q.organizationOverages===false&&q.subscriptionOverages===false&&q.inventoryComplete===true&&
 pos(q.observedAt)&&q.observedAt<=at&&at-q.observedAt<=60000&&exact(q.usage,keys)&&exact(q.limits,keys)&&hex(q.receiptDigest)&&
 [q.groupCount,q.locationCount,q.groupLimit,q.locationLimit].every(pos)&&q.groupCount===1&&q.locationCount===1&&q.groupCount<=q.groupLimit&&q.locationCount<=q.locationLimit&&q.usage.databases===count);
 for(const k of keys)must(natural(q.usage[k])&&pos(q.limits[k])&&q.usage[k]+(k==='databases'?newDBs:reserve[k])<Math.min(reference[k],q.limits[k])*.8);
 return q;
}
export function validatePreTokenEvidenceV6(raw){
 const x=canonical(raw,preFields);
 must(x.version===1&&x.kind==='ytmr-turso-dashboard-pretoken-evidence-v6'&&uuid(x.accountUuid)&&uuid(x.groupUuid)&&Array.isArray(x.groupLocations)&&x.groupLocations.length===1&&slug(x.groupLocations[0])&&
 pos(x.issuedAt)&&[x.inventoryReceiptDigest,x.groupReceiptDigest].every(v=>hex(v))&&Array.isArray(x.candidates)&&x.candidates.length===2);
 const b=inventory(x.before),m=inventory(x.middle),a=inventory(x.after);
 const cs=x.candidates.map((v,i)=>{
  must(exact(v,candidateFields)&&v.role===['A','B'][i]&&slug(v.name)&&v.name.startsWith('ytmr-scope-'+['a','b'][i]+'-')&&uuid(v.id)&&host(v.host)&&v.groupUuid===x.groupUuid&&
   pos(v.createdAt)&&v.createdAt<=x.issuedAt&&hex(v.creationReceiptDigest));
  const id=resourceIdentityV6(x.accountUuid,v);must(!b.some(r=>r.idDigest===id.idDigest||r.hostDigest===id.hostDigest||r.resourceDigest===id.resourceDigest));return v;
 });
 must(['name','id','host','creationReceiptDigest'].every(k=>cs[0][k]!==cs[1][k])&&b.every(v=>v.groupDigest===H(x.groupUuid))&&
 same(m,inventory([...b,resourceIdentityV6(x.accountUuid,cs[0])]))&&same(a,inventory([...b,...cs.map(v=>resourceIdentityV6(x.accountUuid,v))])));
 const [bt,mt,at]=[x.beforeQuota?.observedAt,x.middleQuota?.observedAt,x.afterQuota?.observedAt];
 must([bt,mt,at].every(pos)&&bt<=cs[0].createdAt&&cs[0].createdAt-bt<=60000&&mt>=cs[0].createdAt&&mt<=cs[1].createdAt&&cs[1].createdAt-mt<=60000&&
 at>=cs[1].createdAt&&at<=x.issuedAt&&x.issuedAt-at<=60000&&x.issuedAt-bt<=600000);
 quota(x.beforeQuota,x.accountUuid,bt,b.length,2);quota(x.middleQuota,x.accountUuid,mt,m.length,1);quota(x.afterQuota,x.accountUuid,x.issuedAt,a.length,0);
 const receipts=[x.inventoryReceiptDigest,x.groupReceiptDigest,...cs.map(v=>v.creationReceiptDigest),x.beforeQuota.receiptDigest,x.middleQuota.receiptDigest,x.afterQuota.receiptDigest];
 must(new Set(receipts).size===receipts.length);
 const pairDigest=H(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v6',x.accountUuid,...cs.map(v=>v.id).sort()]));
 return freeze({record:x,preTokenEvidenceDigest:H(raw),resourcePairDigest:pairDigest,accountDigest:H(x.accountUuid),normalizedAfter:a,receipts});
}
// Token commitment uses a strong costed domain-bound KDF, never raw token
// or plaintext-derived credential fingerprint in claim/source/GitHub logs.
export function scopedTokenCommitmentV6(token,{claimDigest,resourceDigest}){
 must(typeof token==='string'&&token.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)&&hex(claimDigest)&&hex(resourceDigest));
 const bytes=Buffer.from(token,'utf8');
 try{return pbkdf2Sync(bytes,JSON.stringify(['ytmr-turso-v6-scoped-token-pin-v1',claimDigest,resourceDigest]),600000,32,'sha256').toString('hex');}
 finally{bytes.fill(0);}
}
function tokenMatches(token,t,claimDigest,at){
 const commitment=scopedTokenCommitmentV6(token,{claimDigest,resourceDigest:t.resourceDigest});
 must(timingSafeEqual(Buffer.from(commitment,'hex'),Buffer.from(t.tokenDigest,'hex')));
 const payload=token.split('.')[1],bytes=Buffer.from(payload,'base64url');
 must(bytes.toString('base64url')===payload&&bytes.length<=4096);
 const claims=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 must(natural(claims.exp)&&claims.exp*1000===t.tokenExpiresAt&&t.tokenExpiresAt-at>=10000);
}
export function validateStaticPlanV6(raw,pre,{activationAnchorSha=supplementalHistoryProtectionV6.anchorSha}={}){
 const p=canonical(raw,planFields);
 must(p.version===1&&p.kind==='ytmr-turso-native-reader-static-plan-v6'&&hex(p.sourceSha,40)&&[p.claimSourceDigest,p.evidenceSourceDigest,p.readerSourceDigest].every(v=>hex(v))&&
 p.readerPlanDigest===readerPlanDigestV6&&p.resourcePairDigest===pre.resourcePairDigest&&p.preTokenEvidenceDigest===pre.preTokenEvidenceDigest&&p.accountDigest===pre.accountDigest&&
 p.supplementalRuleId===supplementalHistoryProtectionV6.id&&hex(activationAnchorSha,40)&&p.activationAnchorSha===activationAnchorSha&&p.sourceSha!==activationAnchorSha&&
 pre.record.beforeQuota.observedAt>=nativeEnvironmentV6.observedAt&&p.environmentId===nativeEnvironmentV6.id&&p.reviewerId===nativeOwnerV6.id);
 return freeze({record:p,staticPlanDigest:H(raw)});
}
const evalFields=['rulesetId','rulesetName','enforcement','result','ruleType'];
const suiteFields=['id','beforeSha','afterSha','ref','actorId','actorName','repositoryId','repositoryName','pushedAt','result','evaluations','observationReceiptDigest'];
export function validateObservedSuiteV6(s,afterSha){
 must(exact(s,suiteFields)&&pos(s.id)&&hex(s.beforeSha,40)&&s.afterSha===afterSha&&s.beforeSha!==s.afterSha&&s.ref==='refs/heads/main'&&
  s.actorId===nativeOwnerV6.id&&s.actorName===nativeOwnerV6.login&&s.repositoryId===nativeRepositoryV6.id&&s.repositoryName===nativeRepositoryV6.name&&pos(s.pushedAt)&&s.pushedAt>=supplementalHistoryProtectionV6.observedAt&&s.result==='pass'&&
  Array.isArray(s.evaluations)&&s.evaluations.length>0&&s.evaluations.length<=100&&s.evaluations.every(e=>exact(e,evalFields)&&expectedMainRuleIdsV6.includes(e.rulesetId)&&
   e.rulesetName===(e.rulesetId===supplementalHistoryProtectionV6.id?supplementalHistoryProtectionV6.name:preexistingRulesetsV6.find(r=>r.id===e.rulesetId)?.name)&&expectedRuleTypesV6(e.rulesetId)?.includes(e.ruleType)&&e.enforcement==='active'&&e.result==='pass'&&typeof e.ruleType==='string'&&/^[a-z_]{1,64}$/.test(e.ruleType))&&hex(s.observationReceiptDigest));
 must(new Set(s.evaluations.map(e=>e.rulesetId+':'+e.ruleType)).size===s.evaluations.length);
 for(const [id,name,type] of [[supplementalHistoryProtectionV6.id,supplementalHistoryProtectionV6.name,'deletion'],[supplementalHistoryProtectionV6.id,supplementalHistoryProtectionV6.name,'non_fast_forward'],[25779293,'rule','required_signatures'],[28782399,'Main protection','required_status_checks']])must(s.evaluations.filter(e=>e.rulesetId===id&&e.rulesetName===name&&e.ruleType===type).length===1);
 return s;
}
function ruleIdentity(r){
 const expected=r.id===supplementalHistoryProtectionV6.id?supplementalHistoryProtectionV6:preexistingRulesetsV6.find(x=>x.id===r.id);
 must(!!expected&&r.name===expected.name&&r.createdAt===expected.createdAt&&r.updatedAt===expected.updatedAt&&same(canonicalBypassActorsV6(r.bypassActors),expectedBypassActorsV6(r.id))&&same(r.activeRuleTypes,expectedRuleTypesV6(r.id)));
 if(r.id===supplementalHistoryProtectionV6.id){
  must(same(r.conditions,{ref_name:{include:['refs/heads/main'],exclude:[]}})&&same(r.activeRuleTypes,['deletion','non_fast_forward'])&&
    Array.isArray(r.rules)&&r.rules.length===2&&same(r.rules.map(x=>x.type).sort(),['deletion','non_fast_forward'])&&r.rules.every(x=>exact(x,['type'])||exact(x,['type','parameters'])&&(x.parameters===null||exact(x.parameters,[]))));
 }
}
// Actual authenticated owner-observed protection record, only trusted
// after exact separate native owner review. Existing nonempty bypass lists
// are explicitly preserved, never attested empty. The new independent
// supplemental deletion/non-fast-forward ruleset has *no* bypass actors.
export function validateProtectionObservationV6(raw,{sourceSha,claimMainSha,resourcePairDigest,at,activationAnchorSha=supplementalHistoryProtectionV6.anchorSha}={}){
 const p=canonical(raw,protectionFields);
 must(p.version===1&&p.kind==='ytmr-turso-native-main-protection-observation-v6'&&p.sourceSha===sourceSha&&p.claimMainSha===claimMainSha&&p.resourcePairDigest===resourcePairDigest&&
  hex(sourceSha,40)&&hex(claimMainSha,40)&&sourceSha!==claimMainSha&&hex(resourcePairDigest)&&hex(p.observationReceiptDigest)&&
  same(p.mainRuleIds,expectedMainRuleIdsV6)&&p.supplementalRuleId===supplementalHistoryProtectionV6.id&&hex(activationAnchorSha,40)&&p.activationAnchorSha===activationAnchorSha&&
  Array.isArray(p.rulesets)&&p.rulesets.length===p.mainRuleIds.length&&p.rulesets.every((r,i)=>exact(r,ruleFields)&&
   r.id===p.mainRuleIds[i]&&r.target==='branch'&&r.enforcement==='active'&&r.sourceType==='Repository'&&r.source==='almogmaman12/Ytm-r'&&
   Array.isArray(r.activeRuleTypes)&&r.activeRuleTypes.length>0&&r.activeRuleTypes.length<=32&&
   r.activeRuleTypes.every(x=>typeof x==='string'&&/^[a-z_]{1,64}$/.test(x))&&new Set(r.activeRuleTypes).size===r.activeRuleTypes.length&&
   same(r.activeRuleTypes,[...r.activeRuleTypes].sort())&&r.conditions&&typeof r.conditions==='object'&&Array.isArray(r.rules)&&r.rules.length>0&&r.rules.length<=32&&hex(r.observationReceiptDigest))&&
  relevantRules.every(type=>p.rulesets.some(r=>r.activeRuleTypes.includes(type)))&&
  p.explicitEmptySupplementalBypassActors===true&&p.existingBypassActorsPreserved===true&&p.deletionBlocked===true&&p.nonFastForwardBlocked===true&&pos(p.observedAt)&&pos(at)&&p.observedAt<=at&&at-p.observedAt<=60000);
 for(const r of p.rulesets)ruleIdentity(r);
 validateObservedSuiteV6(p.sourceSuite,sourceSha);validateObservedSuiteV6(p.claimSuite,claimMainSha);
 must(p.sourceSuite.id!==p.claimSuite.id&&p.sourceSuite.repositoryId===p.claimSuite.repositoryId&&p.claimSuite.beforeSha===sourceSha&&p.sourceSuite.pushedAt<p.claimSuite.pushedAt&&p.claimSuite.pushedAt<=p.observedAt&&
  new Set([p.observationReceiptDigest,...p.rulesets.map(r=>r.observationReceiptDigest),p.sourceSuite.observationReceiptDigest,p.claimSuite.observationReceiptDigest]).size===p.rulesets.length+3);
 return freeze(p);
}
export function validateFinalEvidenceV6({pre,plan,finalRaw,protectionRaw,tokenA,tokenB,at,activationAnchorSha=supplementalHistoryProtectionV6.anchorSha}={}){
 const x=canonical(finalRaw,finalFields),p=validateProtectionObservationV6(protectionRaw,{sourceSha:x.sourceSha,claimMainSha:x.claimMainSha,resourcePairDigest:x.resourcePairDigest,at,activationAnchorSha});
 must(x.version===1&&x.kind==='ytmr-turso-dashboard-final-evidence-v6'&&x.sourceSha===plan.record.sourceSha&&hex(x.claimMainSha,40)&&x.claimMainSha!==x.sourceSha&&hex(x.claimDigest)&&
 x.staticPlanDigest===plan.staticPlanDigest&&x.preTokenEvidenceDigest===pre.preTokenEvidenceDigest&&x.resourcePairDigest===pre.resourcePairDigest&&
 x.accountUuid===pre.record.accountUuid&&x.groupUuid===pre.record.groupUuid&&same(inventory(x.after),pre.normalizedAfter)&&
 pos(at)&&pos(x.issuedAt)&&pos(x.expiresAt)&&x.issuedAt<=at&&at<x.expiresAt&&x.expiresAt-x.issuedAt<=60000&&
 x.protectionEvidenceDigest===H(protectionRaw)&&[x.inventoryReceiptDigest,x.groupReceiptDigest].every(v=>hex(v))&&Array.isArray(x.tokens)&&x.tokens.length===2);
 must(p.observedAt<=x.issuedAt);
 quota(x.quota,x.accountUuid,at,pre.normalizedAfter.length,0);
 must(x.quota.observedAt>=pre.record.issuedAt&&x.quota.observedAt<=x.issuedAt&&tokenA!==tokenB);
 for(let i=0;i<2;i++){
  const t=x.tokens[i],resource=resourceIdentityV6(x.accountUuid,pre.record.candidates[i]);
  must(exact(t,tokenFields)&&t.role===['A','B'][i]&&t.resourceDigest===resource.resourceDigest&&hex(t.tokenDigest)&&hex(t.issuanceReceiptDigest)&&t.authorization==='read-only'&&t.scope==='database'&&
   pos(t.tokenIssuedAt)&&t.tokenIssuedAt>x.quota.observedAt&&t.tokenIssuedAt<=x.issuedAt&&pos(t.tokenExpiresAt)&&t.tokenExpiresAt>at&&t.tokenExpiresAt-t.tokenIssuedAt<=300000);
  tokenMatches([tokenA,tokenB][i],t,x.claimDigest,at);
 }
 must(x.tokens[0].tokenDigest!==x.tokens[1].tokenDigest);
 const receipts=[...pre.receipts,x.inventoryReceiptDigest,x.groupReceiptDigest,x.quota.receiptDigest,p.observationReceiptDigest,...p.rulesets.map(r=>r.observationReceiptDigest),p.sourceSuite.observationReceiptDigest,p.claimSuite.observationReceiptDigest,...x.tokens.map(t=>t.issuanceReceiptDigest)];
 must(new Set(receipts).size===receipts.length);
 return freeze({record:x,protection:p,finalEvidenceDigest:H(finalRaw),protectionEvidenceDigest:H(protectionRaw),validUntil:Math.min(x.expiresAt,x.quota.observedAt+60000,p.observedAt+60000,...x.tokens.map(t=>t.tokenExpiresAt))});
}
// Actual native API timestamps, never supplied by dashboard record alone.
export function verifyNativeChronologyV6({pre,final,claim,targetCreatedAt,dispatcherCreatedAt,sourcePushCompletedAt,claimPushCompletedAt,mainRuleIds}={}){
 must([targetCreatedAt,dispatcherCreatedAt,sourcePushCompletedAt,claimPushCompletedAt].every(pos)&&
 sourcePushCompletedAt<=dispatcherCreatedAt&&pre.record.issuedAt<=dispatcherCreatedAt&&dispatcherCreatedAt<=targetCreatedAt&&targetCreatedAt<claimPushCompletedAt&&
 final.record.quota.observedAt>=claimPushCompletedAt&&final.record.tokens.every(t=>t.tokenIssuedAt>claimPushCompletedAt)&&
 final.protection.observedAt>=claimPushCompletedAt&&final.protection.sourceSuite.pushedAt<=sourcePushCompletedAt&&final.protection.claimSuite.pushedAt>targetCreatedAt&&final.protection.claimSuite.pushedAt<=claimPushCompletedAt&&same([...final.protection.mainRuleIds].sort((a,b)=>a-b),[...mainRuleIds].sort((a,b)=>a-b))&&
 claim.sourceSha===final.record.sourceSha&&claim.digest===final.record.claimDigest&&claim.staticPlanDigest===final.record.staticPlanDigest&&claim.resourcePairDigest===final.record.resourcePairDigest&&
 claim.preTokenEvidenceDigest===pre.preTokenEvidenceDigest);
 return true;
}

// Exact live official metadata-only observation. Prior dashboard evidence
// is still separately owner-reviewed; this fresh check does not refresh
// historical receipts, token scope, or native ownership/protection proof.
function validateRunnerMetadataQuota({pre,prior=null,observation:o,requestStartedAt,receivedAt,phase}={}){
 const fields=['status','version','kind','phase','observedAt','completedAt','accountUuid','groupUuid','groupLocations','inventory','quota','candidates','inventoryReceiptDigest','groupReceiptDigest','billingInfrastructure','calls','providerPermit','qualification'];
 must(exact(o,fields)&&o.status==='metadata_verified'&&o.version===1&&o.kind==='ytmr-turso-owner-metadata-observation-v6'&&o.phase===phase&&
  pos(requestStartedAt)&&pos(receivedAt)&&pos(o.observedAt)&&pos(o.completedAt)&&o.observedAt>=requestStartedAt-2000&&o.observedAt<=o.completedAt&&o.completedAt<=receivedAt&&
  o.observedAt>(prior?prior.record.quota.observedAt:pre.record.issuedAt)&&receivedAt-o.observedAt<=60000&&o.accountUuid===pre.record.accountUuid&&o.groupUuid===pre.record.groupUuid&&same(o.groupLocations,pre.record.groupLocations)&&
  same(inventory(o.inventory),pre.normalizedAfter)&&o.quota.observedAt===o.observedAt&&o.providerPermit===false&&o.qualification===false&&o.calls===9&&
  exact(o.billingInfrastructure,['groups','locations'])&&natural(o.billingInfrastructure.groups)&&natural(o.billingInfrastructure.locations)&&
  o.billingInfrastructure.groups<=o.quota.groupLimit&&o.billingInfrastructure.locations<=o.quota.locationLimit&&
  Array.isArray(o.candidates)&&o.candidates.length===2&&hex(o.inventoryReceiptDigest)&&hex(o.groupReceiptDigest));
 quota(o.quota,o.accountUuid,receivedAt,pre.normalizedAfter.length,0);
 for(let i=0;i<2;i++){
  const d=o.candidates[i],p=pre.record.candidates[i];
  must(exact(d,['role','name','id','host','groupUuid','observationReceiptDigest'])&&['role','name','id','host','groupUuid'].every(k=>d[k]===p[k])&&hex(d.observationReceiptDigest));
 }
 const receipts=[...pre.receipts,...(prior?[prior.record.inventoryReceiptDigest,prior.record.groupReceiptDigest,prior.record.quota.receiptDigest,prior.protection.observationReceiptDigest,
  ...prior.protection.rulesets.map(r=>r.observationReceiptDigest),prior.protection.sourceSuite.observationReceiptDigest,prior.protection.claimSuite.observationReceiptDigest,...prior.record.tokens.map(t=>t.issuanceReceiptDigest)]:[]),
  o.inventoryReceiptDigest,o.groupReceiptDigest,o.quota.receiptDigest,...o.candidates.map(c=>c.observationReceiptDigest)];
 must(new Set(receipts).size===receipts.length);
 return freeze({observedAt:o.observedAt,validUntil:o.observedAt+60000});
}

export const validateFreshRunnerQuotaV6=options=>validateRunnerMetadataQuota({...options,phase:'final'});
export const validatePriorRunnerQuotaV6=options=>validateRunnerMetadataQuota({...options,prior:null,phase:'prior'});
