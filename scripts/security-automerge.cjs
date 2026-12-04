'use strict';
// Privileged job reads PR metadata and JSON only. Never checks out PR code,
// installs dependencies, runs artifacts, touches signing environments or publishes releases.
const {isDeepStrictEqual:equal}=require('node:util'),{execFileSync}=require('node:child_process'),fs=require('node:fs');
const repo=process.env.GITHUB_REPOSITORY,token=process.env.GH_TOKEN,event=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
const api=async endpoint=>{const r=await fetch('https://api.github.com'+endpoint,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});if(!r.ok)throw Error('API verification failed: '+r.status+' '+endpoint.split('?')[0]);return r.json();};
const skip=msg=>console.log('Manual review: '+msg);
const patch=v=>/^(\d+)\.(\d+)\.(\d+)$/.test(v||'')?v.split('.').map(Number):null;
const without=(x,keys)=>Object.fromEntries(Object.entries(x||{}).filter(([k])=>!keys.includes(k)));
const content=async (file,sha)=>JSON.parse(Buffer.from((await api('/repos/'+repo+'/contents/'+file+'?ref='+sha)).content,'base64').toString());
(async()=>{
 const run=event.workflow_run;
 if(!run||run.event!=='pull_request'||run.conclusion!=='success'||run.name!=='Installation compatibility'||run.path!=='.github/workflows/installation-compatibility.yml')return skip('not a successful compatibility pull request run');
 const candidates=run.pull_requests||[];
 if(candidates.length!==1)return skip('no unambiguous pull request in the workflow run');
 const p=candidates[0],pr=await api('/repos/'+repo+'/pulls/'+p.number);
 if(pr.state!=='open'||pr.draft||pr.user?.login!=='dependabot[bot]'||pr.user?.type!=='Bot'||pr.base.ref!=='main'||pr.head.repo?.full_name!==repo||pr.head.sha!==p.head?.sha||pr.base.sha!==p.base?.sha||pr.head.sha!==run.head_sha)return skip('bot identity, exact tested head or base could not be verified');
 const main=await api('/repos/'+repo+'/branches/main');
 if(main.commit.sha!==pr.base.sha)return skip('base moved; re-run compatibility');
 const jobs=await api('/repos/'+repo+'/actions/runs/'+run.id+'/jobs?per_page=100');
 if(!jobs.jobs.some(j=>j.name==='Compatibility gate'&&j.conclusion==='success'))return skip('compatibility gate not verified');
 const changed=await api('/repos/'+repo+'/pulls/'+pr.number+'/files?per_page=100');
 if(changed.length!==pr.changed_files||!changed.length||changed.some(f=>f.status!=='modified'||!['server/package.json','server/package-lock.json'].includes(f.filename)))return skip('change is outside the narrowly allowed npm files');
 const a=await content('server/package.json',pr.base.sha),b=await content('server/package.json',pr.head.sha),la=await content('server/package-lock.json',pr.base.sha),lb=await content('server/package-lock.json',pr.head.sha);
 if(!equal(without(a,['dependencies']),without(b,['dependencies']))||!equal(without(a.dependencies,['ws']),without(b.dependencies,['ws'])))return skip('manifest changes are not solely ws');
 const x=la.packages?.['node_modules/ws'],y=lb.packages?.['node_modules/ws'],old=patch(x?.version),next=patch(y?.version);
 if(!old||!next||old[0]!==next[0]||old[1]!==next[1]||next[2]<=old[2])return skip('not a patch-only upgrade');
 if(!equal(without(la,['packages']),without(lb,['packages']))||!equal(without(la.packages,['','node_modules/ws']),without(lb.packages,['','node_modules/ws']))||!equal(without(la.packages[''],['dependencies']),without(lb.packages[''],['dependencies']))||!equal(without(la.packages[''].dependencies,['ws']),without(lb.packages[''].dependencies,['ws']))||!equal(without(x,['version','resolved','integrity']),without(y,['version','resolved','integrity'])))return skip('lockfile changes extend beyond ws version and integrity');
 if(![a.dependencies.ws,'^'+y.version,y.version].includes(b.dependencies.ws)||lb.packages[''].dependencies.ws!==b.dependencies.ws||y.resolved!=='https://registry.npmjs.org/ws/-/ws-'+y.version+'.tgz'||!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(y.integrity))return skip('unexpected manifest range, registry URL or integrity');
 const advisories=await api('/advisories?ecosystem=npm&affects='+encodeURIComponent('ws@'+x.version)+'&per_page=100');
 const remaining=await api('/advisories?ecosystem=npm&affects='+encodeURIComponent('ws@'+y.version)+'&per_page=100');
 if(!Array.isArray(advisories)||!advisories.some(a=>!a.withdrawn_at&&a.vulnerabilities?.some(v=>v.package?.name==='ws'&&v.package?.ecosystem==='npm'))||!Array.isArray(remaining)||remaining.some(a=>!a.withdrawn_at))return skip('a verified advisory fix was not established');
 const r=await api('/repos/'+repo),rules=await api('/repos/'+repo+'/rules/branches/main');
 if(!r.allow_auto_merge||!rules.some(x=>x.type==='required_status_checks'&&x.parameters?.strict_required_status_checks_policy===true&&x.parameters?.required_status_checks?.some(c=>c.context==='Compatibility gate')))return skip('strict required-check ruleset and repository auto-merge must be enabled');
 // GitHub must enforce the required check on the current base/head at merge time.
 execFileSync('gh',['pr','merge',String(pr.number),'--repo',repo,'--auto','--squash','--match-head-commit',pr.head.sha],{stdio:'inherit',env:process.env});
 console.log('Requested GitHub-managed auto-merge for verified patch security update #'+pr.number);
})().catch(e=>{skip(e.message);process.exitCode=0;});
