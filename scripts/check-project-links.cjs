'use strict';
// Local link checks are deterministic and part of the compatibility gate.
// Remote checks are separate, to avoid blocking releases on network/rate limits.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),out=path.resolve(process.argv[2]||path.join(root,'site-dist'));
const remote=process.argv.includes('--remote');
const docs=['README.md','README.he.md','CHANGELOG.md','ROADMAP.md','docs/FAQ.md','docs/repository-settings.md','docs/INSTALL.md','CONTRIBUTING.md','SECURITY.md'];
const site=['index.html','demo.html','changes.html','releases.html','social-card.html'];
const links=[];
const extract=(file,source,kind)=>{
 for(const m of source.matchAll(/(?:\[[^\]\n]*\]\(([^)\s]+)\)|(?:href|src)=["']([^"']+)["'])/g))links.push({file,url:m[1]||m[2],kind});
};
for(const name of docs)extract(path.join(root,name),fs.readFileSync(path.join(root,name),'utf8'),'repo');
for(const name of site)extract(path.join(out,name),fs.readFileSync(path.join(out,name),'utf8'),'site');
const errors=[],external=new Set(),pages='https://almogmaman12.github.io/Ytm-r/';
for(const {file,url,kind} of links){
 if(url.startsWith(pages)){const rel=url.slice(pages.length).split(/[?#]/)[0];if(!fs.existsSync(path.join(out,rel||'index.html')))errors.push(path.relative(root,file)+': missing published path '+url);external.add(url);continue;}
 if(/^https?:\/\//i.test(url)){external.add(url);continue;}
 if(/^[a-z]+:/i.test(url)||url.startsWith('#'))continue;
 const local=decodeURIComponent(url.split(/[?#]/)[0]);
 const target=path.resolve(path.dirname(file),local);
 if(!fs.existsSync(target))errors.push(path.relative(root,file)+': missing '+url);
}
assert.deepEqual(errors,[],'Broken local links');console.log('PASS: '+links.length+' README, documentation and built site links checked');
if(remote)(async()=>{
 const failed=[],unknown=[];
 // Check only stable public project links; badges and third-party external services
 // are excluded. 404/410 is a broken link; network or rate-limiting is inconclusive.
 for(const url of external){
  if(!url.startsWith(pages)&&!url.startsWith('https://github.com/almogmaman12/Ytm-r'))continue;
  try{const r=await fetch(url,{method:'HEAD',redirect:'follow',signal:AbortSignal.timeout(12000)});if(r.status===404||r.status===410)failed.push(r.status+' '+url);else if(!r.ok)unknown.push(r.status+' '+url);}catch(e){unknown.push('Unavailable '+url);}
 }
 for(const x of unknown)console.warn(x);assert.deepEqual(failed,[],'Broken public links');console.log('PASS: reachable public project links; '+unknown.length+' inconclusive');
})().catch(e=>{console.error(e);process.exitCode=1;});
