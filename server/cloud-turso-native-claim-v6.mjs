// Source-only claim verifier for a future protected read-only Turso v6.
// No provider token access or provider requests, claim writer or production
// path. Only exact inert native target dispatch after runtime pin and source
// proof. v5 remains unchanged.
import {createHash,timingSafeEqual} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {validateProtectionObservationV6,supplementalHistoryProtectionV6,preexistingRulesetsV6,expectedMainRuleIdsV6,canonicalBypassActorsV6,expectedBypassActorsV6,expectedRuleTypesV6,nativeRepositoryV6,nativeOwnerV6,nativeEnvironmentV6} from './cloud-turso-native-evidence-v6.mjs';
// Source eligibility only. The exact approved empty protected environment
// is pinned; independently configured runtime pins remain mandatory.
// This is not a provider permit, production eligibility or automatic run.
export const nativeClaimV6Enabled=true;
// Explicit separate source review required before this optional fresh
// metadata transport can be armed. Original strict Reader remains active.
export const nativeRunnerFreshMetadataV6Enabled=true;
import {runnerFreshnessProvenanceV6} from './cloud-turso-runner-freshness-v6.mjs';
const nativeClaims=new WeakMap();
export const nativeClaimProvenanceV6=value=>nativeClaims.get(value)||null;
const REPO='almogmaman12/Ytm-r',OWNER='almogmaman12',ENV=nativeEnvironmentV6.name;
const DISPATCH='.github/workflows/turso-scoped-reader-v6-dispatch.yml',TARGET='.github/workflows/turso-scoped-reader-v6-hosted.yml';
const COMPAT='.github/workflows/installation-compatibility.yml';
const fail=()=>Error('Turso native claim v6 unconfirmed');
const must=x=>{if(x!==true)throw fail();};
const h=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const fields=['version','kind','sourceSha','staticPlanDigest','resourcePairDigest','preTokenEvidenceDigest','dispatcherRunId','targetRunId','targetAttempt','environmentId','reviewerId'];
// A top-level hash-only file makes historical path absence independently
// checkable against every actual first-parent root tree, without path-log
// simplification or a possibly missing nested tree object.
export function claimPath(pair){must(hex(pair));return 'ytmr-turso-claim-v6-'+pair+'.json';}
export function parseNativeClaimV6(raw){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<=4096);const c=JSON.parse(raw);
 must(exact(c,fields)&&JSON.stringify(Object.fromEntries(fields.map(k=>[k,c[k]])))===raw&&c.version===1&&c.kind==='ytmr-turso-read-only-one-shot-claim-v6'&&
  hex(c.sourceSha,40)&&[c.staticPlanDigest,c.resourcePairDigest,c.preTokenEvidenceDigest].every(v=>hex(v))&&
  [c.dispatcherRunId,c.targetRunId].every(pos)&&c.environmentId===nativeEnvironmentV6.id&&c.reviewerId===nativeOwnerV6.id&&c.dispatcherRunId!==c.targetRunId&&c.targetAttempt===1);
 return Object.freeze({...c,digest:h(raw),path:claimPath(c.resourcePairDigest)});
}
function gitReader(cwd){
 // Read only a full, ordinary Git checkout; don't lazy-fetch missing objects,
 // run filters, invoke shells or inherit arbitrary Git config overrides.
 const env={PATH:process.env.PATH,HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',LC_ALL:'C'};
 return (args,input)=>execFileSync('git',args,{cwd,env,input,encoding:'utf8',maxBuffer:32*1024*1024,timeout:30000,stdio:['pipe','pipe','pipe']});
}
function lines(s){must(typeof s==='string'&&s.endsWith('\n'));return s.slice(0,-1).split('\n');}
// Exact first-parent history check. The caller may use this pure checker
// during source tests; it is NOT a native authorization or provider permit.
export function validateFirstParentClaimSnapshots({history,snapshots,sourceSha,mainSha,claimBlob}={}){
 must(Array.isArray(history)&&history.length>=2&&history.length<=100000&&Array.isArray(snapshots)&&snapshots.length===history.length&&hex(sourceSha,40)&&hex(mainSha,40)&&hex(claimBlob,40));
 must(history.every(x=>Array.isArray(x)&&x.length>=1&&x.length<=9&&x.every(v=>hex(v,40)))&&new Set(history.map(x=>x[0])).size===history.length);
 must(history[0][0]===mainSha&&history[0][1]===sourceSha&&history[1][0]===sourceSha&&history.at(-1).length===1);
 for(let i=0;i<history.length-1;i++)must(history[i][1]===history[i+1][0]);
 must(snapshots[0]===claimBlob&&snapshots.slice(1).every(v=>v===null)); // no prior add/remove/readd
 return true;
}
export function verifyLocalClaimHistoryV6({cwd,sourceSha,mainSha,resourcePairDigest,expectedClaimDigest,activationAnchorSha=null}={}){
 must(typeof cwd==='string'&&hex(sourceSha,40)&&hex(mainSha,40)&&sourceSha!==mainSha&&hex(expectedClaimDigest));
 const git=gitReader(cwd),file=claimPath(resourcePairDigest);
 must(git(['rev-parse','HEAD']).trim()===sourceSha&&git(['rev-parse','--is-shallow-repository']).trim()==='false');
 // Exact git graph from currently authenticated claim main; reject grafts or
 // replacement refs, a partial checkout and any unknown/missing tree.
 must(git(['for-each-ref','--format=%(refname)','refs/replace']).trim()===''&&
  !existsSync(resolve(cwd,git(['rev-parse','--git-path','info/grafts']).trim())));
 const localConfig=git(['config','--local','--list']).toLowerCase();
 must(!/(?:^|\n)(?:extensions\.partialclone|remote\.[^=\n]+\.promisor)=/.test(localConfig));
 const history=lines(git(['rev-list','--first-parent','--parents',mainSha])).map(x=>x.split(' '));
 must(history.length>=2&&history.length<=100000&&history.every(v=>v.every(x=>hex(x,40))));
 // All root trees must actually exist, separately from a missing claim path.
 const trees=lines(git(['cat-file','--batch-check=%(objectname) %(objecttype)'],history.map(x=>x[0]+'^{tree}').join('\n')+'\n'));
 must(trees.length===history.length&&trees.every(x=>/^[a-f0-9]{40} tree$/.test(x)));
 const checks=lines(git(['cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)'],history.map(x=>x[0]+':'+file).join('\n')+'\n'));
 must(checks.length===history.length);const snapshots=checks.map((x,i)=>{
  if(x===history[i][0]+':'+file+' missing')return null;
  const m=/^([a-f0-9]{40}) blob ([0-9]+)$/.exec(x);must(!!m&&pos(Number(m[2]))&&Number(m[2])<=4096);return m[1];
 });
 const blob=snapshots[0];validateFirstParentClaimSnapshots({history,snapshots,sourceSha,mainSha,claimBlob:blob});
 if(activationAnchorSha!==null)must(hex(activationAnchorSha,40)&&history.some((x,i)=>i>=2&&x[0]===activationAnchorSha));
 // Ordinary protected merge is permitted only if its second parent is the
 // exact single-parent claim commit on the tested source and identical tree.
 let signedClaimSha=mainSha;
 if(history[0].length===3){
  signedClaimSha=history[0][2];const parent=git(['rev-list','--parents','-n','1',signedClaimSha]).trim().split(' ');
  must(parent.length===2&&parent[0]===signedClaimSha&&parent[1]===sourceSha);
  must(git(['rev-parse',signedClaimSha+'^{tree}']).trim()===git(['rev-parse',mainSha+'^{tree}']).trim());
 }else must(history[0].length===2);
 must(git(['diff-tree','--no-commit-id','--name-status','--no-renames','-r',sourceSha,mainSha])==='A\t'+file+'\n');
 must(git(['ls-tree',mainSha,'--',file])==='100644 blob '+blob+'\t'+file+'\n');
 const claim=parseNativeClaimV6(git(['cat-file','blob',blob]));
 must(claim.digest===expectedClaimDigest&&claim.path===file&&claim.sourceSha===sourceSha);
 return Object.freeze({claim,signedClaimSha,mainSha,sourceSha,sourceParents:Object.freeze(history[1].slice(1)),claimParents:Object.freeze(history[0].slice(1)),sourceParentSha:history[1][1]??null,historyEntries:history.length});
}
const bot=x=>x?.login==='github-actions[bot]'&&x?.type==='Bot';
const human=x=>x?.login===OWNER&&x?.type==='User'&&x.id===nativeOwnerV6.id;
const repoRun=(r,sha,path,actor)=>r?.head_sha===sha&&r.head_branch==='main'&&r.repository?.full_name===REPO&&r.repository.id===nativeRepositoryV6.id&&r.head_repository?.full_name===REPO&&r.head_repository.id===nativeRepositoryV6.id&&r.path===path&&r.event==='workflow_dispatch'&&r.run_attempt===1&&actor(r.actor)&&actor(r.triggering_actor);
function title(kind,c){return 'Turso scoped Reader v6 '+kind+' '+c.resourcePairDigest+' '+c.staticPlanDigest;}
const nativeTime=v=>{must(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v));const n=Date.parse(v);must(pos(n));return n;};
// Native started_at is often second-resolution. Exact owner review still
// binds the prior/request digests and actual millisecond timestamps. Only
// when native returns a whole-second value may its same second represent
// a job that began after them; no rounded allowance for ms precision.
export function verifyRunnerNativeJobStartV6(startedRaw,priorIssuedAt,requestIssuedAt,now){
 const started=nativeTime(startedRaw),latest=Math.max(priorIssuedAt,requestIssuedAt);
 must([priorIssuedAt,requestIssuedAt,now].every(pos)&&latest<=now&&started<=now&&
  (started>=latest||/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(startedRaw)&&latest-started<=999));
 return true;
}
async function signedPushGate(g,sha){
 const c=await g('git/commits/'+sha);must(c?.sha===sha&&c.verification?.verified===true&&c.verification.reason==='valid');
 const r=await g('actions/workflows/installation-compatibility.yml/runs?head_sha='+sha+'&event=push&status=success&per_page=10');
 must(Array.isArray(r?.workflow_runs)&&r.total_count===r.workflow_runs.length&&r.total_count>=1&&r.total_count<=10);
 const a=r.workflow_runs.find(x=>x?.event==='push'&&x.head_sha===sha&&x.head_branch==='main'&&x.repository?.full_name===REPO&&x.head_repository?.full_name===REPO&&x.path===COMPAT&&x.status==='completed'&&x.conclusion==='success'&&pos(x.id)&&pos(x.check_suite_id)&&x.run_attempt===1);
 must(!!a);const suite=await g('check-suites/'+a.check_suite_id);
 must(suite?.id===a.check_suite_id&&suite.head_sha===sha&&suite.head_branch==='main'&&suite.repository?.full_name===REPO&&suite.status==='completed'&&suite.conclusion==='success'&&suite.app?.id===15368);
 const jobs=await g('actions/runs/'+a.id+'/jobs?filter=all&per_page=100');
 must(Array.isArray(jobs?.jobs)&&jobs.total_count===jobs.jobs.length&&jobs.total_count<=100);
 const gate=jobs.jobs.filter(x=>x?.name==='Compatibility gate'&&x.status==='completed'&&x.conclusion==='success');must(gate.length===1&&gate[0].head_sha===sha&&gate[0].run_id===a.id);
 const completedAt=nativeTime(gate[0].completed_at);must(completedAt<=nativeTime(a.updated_at));return completedAt;
}
// Exact active rules. Existing nonempty bypass lists remain known and
// unchanged; the separate supplemental no-bypass rule protects main
// history even when other rules have their own bypass actors. It is never
// inferred empty from omission. Before a claim, only inert dispatch may
// proceed with unresolved omitted arrays; the approved native review and
// actual per-commit suite observations must precede any provider access.
function stable(v){
 if(v===null||typeof v!=='object')return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(stable).join(',')+']';
 return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
}
async function protectedMain(g,{observation=null,inertOnly=false}={}){
 const rules=await g('rules/branches/main');must(Array.isArray(rules)&&rules.length>0&&rules.length<=100);
 const relevant=['deletion','non_fast_forward','required_signatures','required_status_checks'];
 must(relevant.every(k=>rules.some(r=>r.type===k)));
 const ids=[...new Set(rules.map(r=>r.ruleset_id))].sort((a,b)=>a-b);
 must(JSON.stringify(ids)===JSON.stringify(expectedMainRuleIdsV6));
 if(observation)must(JSON.stringify(ids)===JSON.stringify(observation.mainRuleIds));
 const omitted=[],detail=[];
 for(const id of ids){
  const active=rules.filter(r=>r.ruleset_id===id);
  must(active.length>0&&active.every(r=>r.ruleset_source_type==='Repository'&&r.ruleset_source===REPO&&typeof r.type==='string'&&/^[a-z_]{1,64}$/.test(r.type)));
  const types=active.map(r=>r.type).sort();must(JSON.stringify(types)===JSON.stringify(expectedRuleTypesV6(id)));
  const rule=await g('rulesets/'+id),expected=id===supplementalHistoryProtectionV6.id?supplementalHistoryProtectionV6:preexistingRulesetsV6.find(r=>r.id===id);
  must(rule?.id===id&&rule.target==='branch'&&rule.enforcement==='active'&&rule.source_type==='Repository'&&rule.source===REPO&&
   rule.name===expected.name&&nativeTime(rule.created_at)===nativeTime(expected.createdAt)&&nativeTime(rule.updated_at)===nativeTime(expected.updatedAt)&&
   rule.conditions&&Array.isArray(rule.rules)&&rule.rules.length>0&&rule.rules.length<=32);
  if(id===supplementalHistoryProtectionV6.id){
   must(JSON.stringify(types)===JSON.stringify(['deletion','non_fast_forward'])&&stable(rule.conditions)===stable({ref_name:{include:['refs/heads/main'],exclude:[]}})&&
    rule.rules.length===2&&JSON.stringify(rule.rules.map(x=>x.type).sort())===JSON.stringify(types)&&
    rule.rules.every(x=>exact(x,['type'])||exact(x,['type','parameters'])&&(x.parameters===null||exact(x.parameters,[]))));
  }
  if(id===25779293)must(types.includes('required_signatures')&&rule.rules.filter(x=>x.type==='required_signatures').length===1);
  if(id===28782399){
   const status=rule.rules.filter(x=>x.type==='required_status_checks');
   must(types.includes('required_status_checks')&&status.length===1&&status[0].parameters?.strict_required_status_checks_policy===true&&status[0].parameters?.do_not_enforce_on_create===false&&
    Array.isArray(status[0].parameters?.required_status_checks)&&status[0].parameters.required_status_checks.length===1&&status[0].parameters.required_status_checks[0].context==='Compatibility gate'&&status[0].parameters.required_status_checks[0].integration_id===15368);
  }
  const actual={id,name:rule.name,target:rule.target,enforcement:rule.enforcement,sourceType:rule.source_type,source:rule.source,
    createdAt:expected.createdAt,updatedAt:expected.updatedAt,activeRuleTypes:types,conditions:rule.conditions,rules:rule.rules};
  if(observation){
   const seen=observation.rulesets.find(r=>r.id===id);
   must(!!seen&&['id','name','target','enforcement','sourceType','source','createdAt','updatedAt'].every(k=>seen[k]===actual[k])&&
    JSON.stringify(seen.activeRuleTypes)===JSON.stringify(types)&&stable(seen.conditions)===stable(rule.conditions)&&stable(seen.rules)===stable(rule.rules)&&
    JSON.stringify(canonicalBypassActorsV6(seen.bypassActors))===JSON.stringify(expectedBypassActorsV6(id)));
  }
  if(Object.hasOwn(rule,'bypass_actors'))must(JSON.stringify(canonicalBypassActorsV6(rule.bypass_actors))===JSON.stringify(expectedBypassActorsV6(id)));
  else{must(observation!==null||inertOnly===true);omitted.push(id);}
  detail.push(Object.freeze(actual));
 }
 return Object.freeze({ids:Object.freeze(ids),omitted:Object.freeze(omitted),detail:Object.freeze(detail),bypassUnresolved:omitted.length>0});
}
// Current verified old rules have no active global PR rule. Do not
// invent one: independently prove each exact ordinary native merged PR
// instead (two actual Git parents, base/head, owner merge and suite).
// Public repo PR endpoints are read without extra permissions/credential.
async function verifyOrdinaryPR(g,sha,parents,reviewerId=null){
 must(Array.isArray(parents)&&parents.length===2&&parents.every(v=>hex(v,40)));
 const list=await g('commits/'+sha+'/pulls?per_page=100',{publicPR:true});
 must(Array.isArray(list)&&list.length>0&&list.length<100);
 const matches=list.filter(p=>p?.merge_commit_sha===sha&&p.state==='closed'&&p.base?.ref==='main'&&p.base?.repo?.full_name===REPO);
 must(matches.length===1&&pos(matches[0].number));
 const p=await g('pulls/'+matches[0].number,{publicPR:true});
 must(p?.number===matches[0].number&&p.state==='closed'&&p.merged===true&&p.merge_commit_sha===sha&&p.base?.ref==='main'&&p.base?.repo?.full_name===REPO&&
  p.base?.sha===parents[0]&&p.head?.sha===parents[1]&&p.head?.repo?.full_name===REPO&&human(p.merged_by)&&(reviewerId===null||p.merged_by.id===reviewerId));
 return Object.freeze({number:p.number,mergedAt:nativeTime(p.merged_at),beforeSha:parents[0],headSha:parents[1]});
}
async function verifyObservedSuite(g,observed){
 // Owner-observed exact native PASS suite may cover read-only runner
 // unavailability only through separate native review. A visible mismatch,
 // malformed record, nonPASS or bypass is terminal. Never ask for broader
 // runner credentials or infer PASS from HTTP 403/404.
 const r=await g('rulesets/rule-suites/'+observed.id,{ownerSuiteUnavailable:true});
 if(r?.ownerSuiteUnavailable===true)return Object.freeze({id:observed.id,ownerObservationRequired:true});
 must(r?.id===observed.id&&r.before_sha===observed.beforeSha&&r.after_sha===observed.afterSha&&r.ref===observed.ref&&
  r.actor_id===observed.actorId&&r.actor_name===observed.actorName&&r.repository_id===observed.repositoryId&&r.repository_name===observed.repositoryName&&nativeTime(r.pushed_at)===observed.pushedAt&&
  r.result==='pass'&&!Object.hasOwn(r,'evaluation_result')&&Array.isArray(r.rule_evaluations)&&r.rule_evaluations.length===observed.evaluations.length&&
  r.rule_evaluations.length<=100&&r.rule_evaluations.every(e=>e.rule_source?.type==='ruleset'&&e.enforcement==='active'&&e.result==='pass'));
 const observedShape=r.rule_evaluations.map(e=>({rulesetId:e.rule_source.id,rulesetName:e.rule_source.name,enforcement:e.enforcement,result:e.result,ruleType:e.rule_type}));
 const order=x=>[...x].sort((a,b)=>a.rulesetId-b.rulesetId||a.ruleType.localeCompare(b.ruleType));
 must(JSON.stringify(order(observedShape))===JSON.stringify(order(observed.evaluations)));
 return Object.freeze({id:observed.id,ownerObservationRequired:false});
}
function ownerComment(c,mainSha,finalEvidenceDigest,protectionEvidenceDigest,freshness=null){
 return 'Approve only Turso read-only claim v6 '+JSON.stringify({dashboardEvidenceReviewed:true,ownerRulesetInspectionReviewed:true,explicitEmptySupplementalBypassActorsConfirmed:true,existingRuleBypassesPreserved:true,actualOrdinarySourceAndClaimPRsRequired:true,actualSourceAndClaimRuleSuitesPassedReviewed:true,readOnlyOnly:true,providerHardCapUnavailableAccepted:true,sourceSha:c.sourceSha,claimMainSha:mainSha,claimDigest:c.digest,staticPlanDigest:c.staticPlanDigest,resourcePairDigest:c.resourcePairDigest,
  preTokenEvidenceDigest:c.preTokenEvidenceDigest,finalEvidenceDigest,protectionEvidenceDigest,dispatcherRunId:c.dispatcherRunId,targetRunId:c.targetRunId,targetAttempt:c.targetAttempt,
 ...(freshness?{runnerFinalMetadataOnly:true,priorOwnerEvidenceReviewedAt:runnerFreshnessProvenanceV6(freshness).prior.record.issuedAt,
  freshOfficialQuotaRequired:true,metadataProofDigest:freshness.proofDigest,metadataConfigDigest:freshness.configDigest,metadataRequestDigest:freshness.requestDigest,
  metadataAdmissionDigest:freshness.admissionDigest,metadataPriorReceiptDigest:freshness.priorReceiptDigest,metadataBootId:freshness.bootId,metadataNonce:freshness.nonce,metadataExpiresAt:freshness.expiresAt}:{} )});
}
// Text to show the authenticated native owner for explicit review. This
// helper does not sign/submit approval or establish dashboard provenance.
export function nativeOwnerReviewCommentV6({claimRaw,claimMainSha,finalEvidenceDigest,protectionEvidenceDigest}={}){
 const c=parseNativeClaimV6(claimRaw);
 must(hex(claimMainSha,40)&&claimMainSha!==c.sourceSha&&hex(finalEvidenceDigest)&&hex(protectionEvidenceDigest));
 return ownerComment(c,claimMainSha,finalEvidenceDigest,protectionEvidenceDigest);
}
export function nativeRunnerFinalReviewCommentV6({claimRaw,claimMainSha,binding}={}){
 const c=parseNativeClaimV6(claimRaw),p=runnerFreshnessProvenanceV6(binding);
 must(!!p&&binding.config.claimDigest===c.digest&&binding.config.claimMainSha===claimMainSha&&binding.config.targetRunId===c.targetRunId&&
  p.prior.record.claimDigest===c.digest&&p.plan.staticPlanDigest===c.staticPlanDigest&&p.pre.resourcePairDigest===c.resourcePairDigest);
 return ownerComment(c,claimMainSha,p.prior.finalEvidenceDigest,p.prior.protectionEvidenceDigest,binding);
}
// A future reviewed caller would validate the independently authenticated
// dashboard pre-token and final evidence and two scoped tokens separately.
// This verifier intentionally DOES NOT produce a provider permit; v6 must
// independently review exact native environment and runtime evidence.
function githubReadOnly(token,fetchImpl,clock){
 must(typeof token==='string'&&/^[\x21-\x7e]{20,8192}$/.test(token)&&typeof fetchImpl==='function'&&typeof clock==='function');
 const root='https://api.github.com/repos/'+REPO+'/',started=clock();let last=started,calls=0;
 must(pos(started));
 const time=()=>{const at=clock();must(pos(at)&&at>=last&&at-started<45000);last=at;return at;};
 return async(path,{ownerSuiteUnavailable=false,publicPR=false}={})=>{
  const at=time();must(++calls<=84&&typeof path==='string'&&/^[A-Za-z0-9._/?=&-]+$/.test(path)&&!path.includes('..')&&!path.startsWith('/'));
  must(!publicPR||/^commits\/[a-f0-9]{40}\/pulls\?per_page=100$|^pulls\/[1-9][0-9]*$/.test(path));
  const url=root+path,r=await fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(8000,45000-(at-started))),
   headers:{...(publicPR?{}:{Authorization:'Bearer '+token}),Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'}});
  must(r?.redirected!==true&&r.url===url);
 if(ownerSuiteUnavailable&&/^rulesets\/rule-suites\/[0-9]+$/.test(path)&&[403,404].includes(r.status)){
  await r.body?.cancel();time();return Object.freeze({ownerSuiteUnavailable:true,status:r.status});
 }
 must(r.status===200);
 const stream=r.body?.getReader();must(!!stream);let size=0;const chunks=[];
  try{for(;;){const {done,value}=await stream.read();if(done)break;size+=value.byteLength;must(size<=1024*1024);chunks.push(Buffer.from(value));}}
  finally{await stream.cancel().catch(()=>{});stream.releaseLock();}
  time();return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 };
}
async function verifyPinnedEnvironmentV6(g){
 const e=await g('environments/'+ENV),required=e?.protection_rules;
 must(e?.id===nativeEnvironmentV6.id&&e.name===ENV&&e.can_admins_bypass===false&&e.deployment_branch_policy?.protected_branches===false&&e.deployment_branch_policy.custom_branch_policies===true&&
  Array.isArray(required)&&required.length===2&&required.filter(r=>r?.type==='required_reviewers').length===1&&required.filter(r=>r?.type==='branch_policy').length===1);
 // GitHub returns the branch-policy protection rule marker separately from
 // the custom deployment-branch policy resource. Both are mandatory; the
 // marker's opaque IDs are not the separately pinned main branch policy ID.
 const reviewer=required.find(r=>r.type==='required_reviewers'),branch=required.find(r=>r.type==='branch_policy');
 must(exact(branch,['id','node_id','type'])&&branch.id===79180995&&branch.node_id==='GA_kwDOVUePe84EuDTD'&&
  exact(reviewer,['id','node_id','prevent_self_review','reviewers','type'])&&reviewer.id===79180994&&reviewer.node_id==='GA_kwDOVUePe84EuDTC'&&reviewer.prevent_self_review===true&&reviewer.reviewers?.length===1&&reviewer.reviewers[0].type==='User'&&human(reviewer.reviewers[0].reviewer));
 const branches=await g('environments/'+ENV+'/deployment-branch-policies?per_page=100');
 must(branches?.total_count===1&&branches.branch_policies?.length===1&&branches.branch_policies[0].id===nativeEnvironmentV6.branchPolicyId&&branches.branch_policies[0].name==='main'&&branches.branch_policies[0].type==='branch');
}
async function verifyNativeClaimContract({cwd,env,fetchImpl,clock,finalEvidenceDigest,protectionEvidenceDigest,protectionRaw,activationAnchorSha,freshness=null}={}){
 const review=freshness?runnerFreshnessProvenanceV6(freshness):null;
 if(freshness)must(!!review&&review.prior.finalEvidenceDigest===finalEvidenceDigest&&review.prior.protectionEvidenceDigest===protectionEvidenceDigest&&review.protectionRaw===protectionRaw&&clock()<freshness.expiresAt);
 const sourceSha=env?.EXPECTED_SOURCE_SHA,mainSha=env?.YTMR_TURSO_V6_CLAIM_MAIN_SHA,pair=env?.EXPECTED_RESOURCE_PAIR_DIGEST;
 must(hex(finalEvidenceDigest)&&hex(protectionEvidenceDigest)&&env.YTMR_TURSO_V6_FINAL_EVIDENCE_DIGEST===finalEvidenceDigest&&env.YTMR_TURSO_V6_ENVIRONMENT_ID===String(nativeEnvironmentV6.id)&&env.YTMR_TURSO_V6_REVIEWER_ID===String(nativeOwnerV6.id));
 const github=githubReadOnly(env.GITHUB_TOKEN,fetchImpl,clock);
 const x=verifyLocalClaimHistoryV6({cwd,sourceSha,mainSha,resourcePairDigest:pair,expectedClaimDigest:env.YTMR_TURSO_V6_CLAIM_DIGEST,activationAnchorSha}),c=x.claim;
 // Full checkout must actually contain the newly approved claim main ref
 // while HEAD remains exact tested source. Missing/stale remote tracking
 // ref is not repaired/fetched here; require an exact checkout contract.
 must(gitReader(cwd)(['rev-parse','refs/remotes/origin/main']).trim()===mainSha);
 must(typeof protectionRaw==='string'&&h(protectionRaw)===protectionEvidenceDigest);
 if(review)must(freshness.config.claimDigest===c.digest&&freshness.config.claimMainSha===mainSha&&freshness.config.targetRunId===c.targetRunId&&
  review.pre.resourcePairDigest===pair&&review.plan.staticPlanDigest===c.staticPlanDigest&&env.YTMR_TURSO_V6_RUNNER_FINAL_PROOF_DIGEST===freshness.proofDigest);
 const observationNow=()=>{
  const at=clock();if(review)must(at>=review.prior.record.issuedAt&&at<freshness.expiresAt);
  // Old reviewed protection observation is a dated owner statement ONLY;
  // exact current native metadata is re-read and compared below each call.
  return validateProtectionObservationV6(protectionRaw,{sourceSha,claimMainSha:mainSha,resourcePairDigest:pair,at:review?review.prior.record.issuedAt:at,activationAnchorSha});
 };
 const observation=observationNow();
 must(observation.sourceSuite.beforeSha===x.sourceParentSha&&observation.claimSuite.beforeSha===sourceSha);
 must(env.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===REPO+'/'+TARGET+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&
  env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_ACTOR==='github-actions[bot]'&&env.GITHUB_TRIGGERING_ACTOR==='github-actions[bot]'&&env.GITHUB_SHA===sourceSha&&env.GITHUB_RUN_ID===String(c.targetRunId)&&
  env.EXPECTED_PLAN_DIGEST===c.staticPlanDigest&&env.EXPECTED_DISPATCHER_RUN_ID===String(c.dispatcherRunId)&&env.YTMR_TURSO_V6_ARMED_TARGET_RUN_ID===String(c.targetRunId)&&env.YTMR_TURSO_V6_ENVIRONMENT_ID===String(c.environmentId)&&env.YTMR_TURSO_V6_REVIEWER_ID===String(c.reviewerId));
 const verifyMain=async(g=github)=>{const r=await g('git/ref/heads/main');must(r?.ref==='refs/heads/main'&&r.object?.type==='commit'&&r.object.sha===mainSha);};
 await verifyMain();const initialProtection=await protectedMain(github,{observation}),mainRuleIds=initialProtection.ids,sourcePushCompletedAt=await signedPushGate(github,sourceSha),claimPushCompletedAt=await signedPushGate(github,mainSha);
 if(x.signedClaimSha!==mainSha){const r=await github('git/commits/'+x.signedClaimSha);must(r?.sha===x.signedClaimSha&&r.verification?.verified===true&&r.verification.reason==='valid');}
 const sourcePR=await verifyOrdinaryPR(github,sourceSha,x.sourceParents,c.reviewerId),claimPR=await verifyOrdinaryPR(github,mainSha,x.claimParents,c.reviewerId);
 must(sourcePR.number!==claimPR.number&&sourcePR.mergedAt>=nativeEnvironmentV6.observedAt&&sourcePR.mergedAt<=sourcePushCompletedAt&&claimPR.mergedAt<=claimPushCompletedAt);
 const d=await github('actions/runs/'+c.dispatcherRunId),r=await github('actions/runs/'+c.targetRunId);
 must(d?.id===c.dispatcherRunId&&repoRun(d,sourceSha,DISPATCH,human)&&d.status==='completed'&&d.conclusion==='success'&&d.display_title===title('dispatch',c));
 must(r?.repository?.id===observation.sourceSuite.repositoryId&&d?.repository?.id===observation.sourceSuite.repositoryId);
 must(r?.id===c.targetRunId&&repoRun(r,sourceSha,TARGET,bot)&&r.status==='in_progress'&&r.display_title===title('hosted',c));
 const jobs=await github('actions/runs/'+c.targetRunId+'/jobs?per_page=10');
 must(jobs?.total_count===1&&Array.isArray(jobs.jobs)&&jobs.jobs.length===1&&jobs.jobs[0].name==='read'&&jobs.jobs[0].status==='in_progress'&&jobs.jobs[0].run_attempt===1&&jobs.jobs[0].head_sha===sourceSha&&jobs.jobs[0].run_id===c.targetRunId);
 await verifyPinnedEnvironmentV6(github);
 if(review)must(verifyRunnerNativeJobStartV6(jobs.jobs[0].started_at,review.prior.record.issuedAt,freshness.request.issuedAt,clock()));
 const a=await github('actions/runs/'+c.targetRunId+'/approvals'),comment=ownerComment(c,mainSha,finalEvidenceDigest,protectionEvidenceDigest,freshness);
 must(Array.isArray(a)&&a.length===1&&a[0].state==='approved'&&a[0].bypass!==true&&a[0].bypassed!==true&&a[0].admin_bypass!==true&&human(a[0].user)&&a[0].user.id===c.reviewerId&&a[0].environments?.length===1&&
  a[0].environments[0].id===c.environmentId&&a[0].environments[0].name===ENV&&typeof a[0].comment==='string'&&Buffer.byteLength(a[0].comment)===Buffer.byteLength(comment)&&timingSafeEqual(Buffer.from(a[0].comment),Buffer.from(comment)));
 // Only here has the distinct actual owner native approval attested the
 // exact observation/final evidence. Recheck live rule provenance after
 // approval, including explicit nonempty actor denial, before branding.
 const checkedProtection=await protectedMain(github,{observation:observationNow()});
 const sourceSuite=await verifyObservedSuite(github,observation.sourceSuite),claimSuite=await verifyObservedSuite(github,observation.claimSuite);
 must(JSON.stringify(checkedProtection.detail)===JSON.stringify(initialProtection.detail));
 await verifyMain();
 const targetCreatedAt=nativeTime(r.created_at),dispatcherCreatedAt=nativeTime(d.created_at);
 must(sourcePushCompletedAt<=dispatcherCreatedAt&&dispatcherCreatedAt<=targetCreatedAt&&targetCreatedAt<claimPushCompletedAt&&observation.observedAt>=claimPushCompletedAt&&observation.sourceSuite.pushedAt<=sourcePushCompletedAt&&observation.claimSuite.pushedAt>targetCreatedAt&&observation.claimSuite.pushedAt<=claimPushCompletedAt);
 let rechecks=0;
 const recheckMain=async()=>{
  // Fresh mode retains ≤7 fixed live rechecks, each bounded by the
  // absolute presigned/token/fresh quota deadline in the Reader. Do not
  // reset or expand the old strict path's native request/time budget.
  if(review)must(++rechecks<=7&&clock()<freshness.expiresAt);
  const g=review?githubReadOnly(env.GITHUB_TOKEN,fetchImpl,clock):github;
  await verifyMain(g);await verifyPinnedEnvironmentV6(g);const liveProtection=await protectedMain(g,{observation:observationNow()});
  must(JSON.stringify(liveProtection.detail)===JSON.stringify(initialProtection.detail));observationNow();
 };
 return Object.freeze({claim:c,mainSha,sourceSha,finalEvidenceDigest,protectionEvidenceDigest,mainRuleIds,ownerObservedOmittedBypassRuleIds:checkedProtection.omitted,ownerObservedRuleSuiteIds:[sourceSuite,claimSuite].filter(s=>s.ownerObservationRequired).map(s=>s.id),sourcePR,claimPR,
  sourcePushCompletedAt,claimPushCompletedAt,targetCreatedAt,dispatcherCreatedAt,recheckMain,...(review?{freshnessProofDigest:freshness.proofDigest}: {})});
}
export async function verifyNativeClaimAuthorizationV6(options={}){
 must(nativeClaimV6Enabled===true); // reviewed source eligible; no env override
 // Actual production path cannot use an injected synthetic transport.
 must((options.fetchImpl===undefined||options.fetchImpl===globalThis.fetch)&&(options.clock===undefined||options.clock===Date.now)&&options.env===process.env&&options.cwd===process.cwd());
 must(hex(supplementalHistoryProtectionV6.anchorSha,40)&&options.freshness===undefined);
 const verified=await verifyNativeClaimContract({...options,fetchImpl:globalThis.fetch,clock:options.clock??Date.now,activationAnchorSha:supplementalHistoryProtectionV6.anchorSha});
 const value=Object.freeze({status:'native_claim_provenance_verified_only',claimDigest:verified.claim.digest,mainSha:verified.mainSha,sourceSha:verified.sourceSha,providerPermit:false,productionEligible:false});
 nativeClaims.set(value,verified);return value;
}
export async function verifyNativeRunnerFreshAuthorizationV6(options={}){
 must(nativeRunnerFreshMetadataV6Enabled===true&&nativeClaimV6Enabled===true);
 const p=runnerFreshnessProvenanceV6(options.binding);
 must(!!p&&(options.fetchImpl===undefined||options.fetchImpl===globalThis.fetch)&&(options.clock===undefined||options.clock===Date.now)&&
  options.env===process.env&&options.cwd===process.cwd()&&options.env.YTMR_TURSO_V6_RUNNER_FINAL_READ==='1'&&options.env.YTMR_TURSO_V6_RUNNER_FINAL_PROOF_DIGEST===options.binding.proofDigest);
 const verified=await verifyNativeClaimContract({cwd:options.cwd,env:options.env,fetchImpl:globalThis.fetch,clock:Date.now,
  finalEvidenceDigest:p.prior.finalEvidenceDigest,protectionEvidenceDigest:p.prior.protectionEvidenceDigest,protectionRaw:p.protectionRaw,
  activationAnchorSha:supplementalHistoryProtectionV6.anchorSha,freshness:options.binding});
 const value=Object.freeze({status:'native_claim_runner_final_provenance_verified_only',claimDigest:verified.claim.digest,mainSha:verified.mainSha,sourceSha:verified.sourceSha,
  providerPermit:false,productionEligible:false});
 nativeClaims.set(value,verified);return value;
}
// Exact synthetic contract exercise has no provider path and never returns
// or installs the private native provenance brand. The fixture token is
// deliberately unusable and a real fetch cannot be supplied.
export async function verifySyntheticNativeClaimContractV6(options={}){
 must(options.env?.GITHUB_TOKEN==='ytmr-synthetic-fixture-token-only'&&typeof options.fetchImpl==='function'&&options.fetchImpl!==globalThis.fetch);
 const v=await verifyNativeClaimContract(options);
 return Object.freeze({status:'synthetic_native_claim_contract_verified',claimDigest:v.claim.digest,mainSha:v.mainSha,sourceSha:v.sourceSha,
  sourcePushCompletedAt:v.sourcePushCompletedAt,claimPushCompletedAt:v.claimPushCompletedAt,targetCreatedAt:v.targetCreatedAt,dispatcherCreatedAt:v.dispatcherCreatedAt,ownerObservedOmittedBypassRuleIds:v.ownerObservedOmittedBypassRuleIds,ownerObservedRuleSuiteIds:v.ownerObservedRuleSuiteIds,sourcePR:v.sourcePR,claimPR:v.claimPR,
  providerPermit:false,productionEligible:false,fixtureOnly:true});
}

// Dispatcher is separate native owner run. No provider credential and no
// POST until actual immutable source/pair arming, complete history and
// current protected-main gates agree. Even a dispatched target is inert:
// the later independent signed-main claim binds exactly one target run.
function verifyUnclaimedHistoryV6(cwd,sha,pair,anchor){
 const git=gitReader(cwd),file=claimPath(pair);
 must(git(['rev-parse','HEAD']).trim()===sha&&git(['rev-parse','--is-shallow-repository']).trim()==='false'&&
 git(['for-each-ref','--format=%(refname)','refs/replace']).trim()===''&&!existsSync(resolve(cwd,git(['rev-parse','--git-path','info/grafts']).trim())));
 must(!/(?:^|\n)(?:extensions\.partialclone|remote\.[^=\n]+\.promisor)=/.test(git(['config','--local','--list']).toLowerCase()));
 const history=lines(git(['rev-list','--first-parent','--parents',sha])).map(x=>x.split(' '));
 must(hex(anchor,40)&&history.some((x,i)=>i>=1&&x[0]===anchor)&&history.length>=1&&history.length<=100000&&history[0][0]===sha&&history.at(-1).length===1&&history.every(x=>x.length>=1&&x.length<=9&&x.every(v=>hex(v,40)))&&
 new Set(history.map(x=>x[0])).size===history.length);
 for(let i=0;i<history.length-1;i++)must(history[i][1]===history[i+1][0]);
 const trees=lines(git(['cat-file','--batch-check=%(objectname) %(objecttype)'],history.map(x=>x[0]+'^{tree}').join('\n')+'\n'));
 must(trees.length===history.length&&trees.every(x=>/^[a-f0-9]{40} tree$/.test(x)));
 const checks=lines(git(['cat-file','--batch-check=%(objectname) %(objecttype)'],history.map(x=>x[0]+':'+file).join('\n')+'\n'));
 must(checks.length===history.length&&checks.every((v,i)=>v===history[i][0]+':'+file+' missing'));
}
export async function dispatchNativeTursoV6({cwd,env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 let stage='source_eligibility';
 try{
 must(nativeClaimV6Enabled===true); // reviewed source eligible; no env override
 stage='execution_identity';must(fetchImpl===globalThis.fetch&&clock===Date.now&&env===process.env&&cwd===process.cwd());
 stage='runtime_arm';const sourceSha=env.EXPECTED_SOURCE_SHA,staticPlanDigest=env.EXPECTED_PLAN_DIGEST,resourcePairDigest=env.EXPECTED_RESOURCE_PAIR_DIGEST,runId=Number(env.GITHUB_RUN_ID);
 must(hex(sourceSha,40)&&hex(staticPlanDigest)&&hex(resourcePairDigest)&&pos(runId)&&String(runId)===env.GITHUB_RUN_ID&&env.GITHUB_REPOSITORY===REPO&&
 env.GITHUB_WORKFLOW_REF===REPO+'/'+DISPATCH+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_RUN_ATTEMPT==='1'&&
 env.GITHUB_SHA===sourceSha&&env.GITHUB_ACTOR===OWNER&&env.GITHUB_TRIGGERING_ACTOR===OWNER&&env.YTMR_TURSO_V6_ARMED_SOURCE_SHA===sourceSha&&
 env.YTMR_TURSO_V6_ARMED_PLAN_DIGEST===staticPlanDigest&&env.YTMR_TURSO_V6_ARMED_PAIR_DIGEST===resourcePairDigest);
 stage='unclaimed_history';verifyUnclaimedHistoryV6(cwd,sourceSha,resourcePairDigest,supplementalHistoryProtectionV6.anchorSha);
 stage='github_read_configuration';const g=githubReadOnly(env.GITHUB_TOKEN,fetchImpl,clock);
 const main=async()=>{const x=await g('git/ref/heads/main');must(x?.ref==='refs/heads/main'&&x.object?.type==='commit'&&x.object.sha===sourceSha);};
 stage='main_ref';await main();stage='environment_policy';await verifyPinnedEnvironmentV6(g);stage='main_protection';const inertProtection=await protectedMain(g,{inertOnly:true});stage='signed_push_gate';const sourcePushCompletedAt=await signedPushGate(g,sourceSha);
 stage='source_pr';const parents=gitReader(cwd)(['rev-list','--parents','-n','1',sourceSha]).trim().split(' ').slice(1);const sourcePR=await verifyOrdinaryPR(g,sourceSha,parents);must(sourcePR.mergedAt>=nativeEnvironmentV6.observedAt&&sourcePR.mergedAt<=sourcePushCompletedAt);
 const list=async(p,kind)=>{
  const x=await g('actions/workflows/'+p.split('/').at(-1)+'/runs?event=workflow_dispatch&per_page=100');
  must(Array.isArray(x?.workflow_runs)&&x.total_count===x.workflow_runs.length&&x.total_count<=100&&x.workflow_runs.every(r=>r?.path===p&&r.event==='workflow_dispatch'&&
   r.repository?.full_name===REPO&&r.repository.id===nativeRepositoryV6.id&&r.head_repository?.full_name===REPO&&r.head_repository.id===nativeRepositoryV6.id&&r.head_branch==='main'&&r.run_attempt===1&&typeof r.display_title==='string'&&new RegExp('^Turso scoped Reader v6 '+kind+' [a-f0-9]{64} [a-f0-9]{64}$').test(r.display_title)));
  return x.workflow_runs;
 };
 stage='dispatch_history';const ds=await list(DISPATCH,'dispatch');stage='target_history';const ts=await list(TARGET,'hosted'),titlePrefix=kind=>'Turso scoped Reader v6 '+kind+' '+resourcePairDigest+' ';
 stage='duplicate_and_self_gate';const self=ds.find(x=>x.id===runId);
 must(!!self&&repoRun(self,sourceSha,DISPATCH,human)&&self.status==='in_progress'&&self.display_title===title('dispatch',{resourcePairDigest,staticPlanDigest})&&
 ds.filter(x=>x.id!==runId).every(x=>x.status==='completed'&&!x.display_title.startsWith(titlePrefix('dispatch')))&&
 ts.every(x=>x.status==='completed'&&!x.display_title.startsWith(titlePrefix('hosted'))));
 stage='final_main_ref';await main();stage='final_environment_policy';await verifyPinnedEnvironmentV6(g);
 const url='https://api.github.com/repos/'+REPO+'/actions/workflows/'+TARGET.split('/').at(-1)+'/dispatches';
 // Exactly one native POST after all gates; never retry unknown response.
 stage='single_post';const r=await fetchImpl(url,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
 headers:{Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2026-03-10'},
 body:JSON.stringify({ref:'main',return_run_details:true,inputs:{source_sha:sourceSha,plan_digest:staticPlanDigest,resource_pair_digest:resourcePairDigest,dispatcher_run_id:String(runId)}})});
 stage='post_response';must(r?.status===200&&r.redirected!==true&&r.url===url);
 const body=r.body?.getReader();must(!!body);let size=0;const chunks=[];
 try{for(;;){const {done,value}=await body.read();if(done)break;size+=value.length;must(size<=8192);chunks.push(Buffer.from(value));}}
 finally{await body.cancel().catch(()=>{});body.releaseLock();}
 const answer=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 must(pos(answer?.workflow_run_id)&&answer.run_url==='https://api.github.com/repos/'+REPO+'/actions/runs/'+answer.workflow_run_id&&answer.html_url==='https://github.com/'+REPO+'/actions/runs/'+answer.workflow_run_id);
 stage='target_readback';const target=await g('actions/runs/'+answer.workflow_run_id);must(target?.id===answer.workflow_run_id&&repoRun(target,sourceSha,TARGET,bot)&&target.display_title===title('hosted',{resourcePairDigest,staticPlanDigest})&&
 ['queued','requested','waiting','pending','in_progress'].includes(target.status));
 return Object.freeze({status:'inert_native_target_created_claim_required',targetRunId:target.id,dispatcherRunId:runId,sourceSha,staticPlanDigest,resourcePairDigest,bypassStatus:inertProtection.bypassUnresolved?'bypass_unresolved_native_owner_observation_required':'supplemental_empty_old_bypasses_preserved_current_only',providerCalls:0,productionEligible:false});
 }catch{throw Object.assign(fail(),{dispatchStage:stage});}
}
