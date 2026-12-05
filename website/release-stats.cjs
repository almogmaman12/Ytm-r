'use strict';
const fs=require('node:fs'),path=require('node:path');
const out=path.resolve(process.argv[2]||'site-dist'),repo='almogmaman12/Ytm-r',base='https://github.com/'+repo;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ver=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<4;i++){const d=(x[i]||0)-(y[i]||0);if(d)return d;}return 0;};
const header={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(process.env.GH_TOKEN?{Authorization:'Bearer '+process.env.GH_TOKEN}:{})};
async function api(suffix){const r=await fetch('https://api.github.com/repos/'+repo+suffix,{headers:header,signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('GitHub API '+r.status);return r.json();}
const shell=JSON.parse(fs.readFileSync(path.join(__dirname,'../extension/manifest.json'),'utf8')).version;
const basic=JSON.parse(fs.readFileSync(path.join(__dirname,'../server/basic-extension/manifest.json'),'utf8')).version;
const sourceCompanion=JSON.parse(fs.readFileSync(path.join(__dirname,'../companion/release/companion-request.json'),'utf8')).version;
const when=new Date().toISOString();
fs.mkdirSync(path.join(out,'badges'),{recursive:true});
function badge(name,label,message,color){fs.writeFileSync(path.join(out,'badges',name+'.json'),JSON.stringify({schemaVersion:1,label,message,color,cacheSeconds:3600})+'\n');}
badge('extension','extension','unavailable','lightgrey');
badge('companion','companion','unavailable','lightgrey');
const link=(url,label)=>'<a href="'+esc(url)+'">'+esc(label)+'</a>';
const table=(rows)=>'<div class="table-scroll"><table><thead><tr><th>Version</th><th>Package downloads</th><th>Package</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.version)+'</td><td>'+Number(r.downloads).toLocaleString('en-US')+'</td><td>'+link(r.url,r.label)+'</td></tr>').join('')+'</tbody></table></div>';
function write(inner){fs.writeFileSync(path.join(out,'releases.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Published versions and downloads · YTM Remote</title><link rel="stylesheet" href="style.css"><main><a href="./">← Home</a><h1>Releases &amp; downloads</h1><p>Source versions and published release metadata are different. Download counts are asset requests, not unique users or successful installations.</p>'+inner+'<section><h2>Source at this build</h2><div class="cards"><article><h3>Basic</h3><p>Shell '+esc(basic)+'</p></article><article><h3>OTA</h3><p>Shell '+esc(shell)+'</p></article><article><h3>Full</h3><p>Companion release request '+esc(sourceCompanion)+'</p></article></div><p>Source and request versions are not proof of a signed release. See the installation and update documentation before upgrading.</p></section><p>'+link(base+'/releases','Open current GitHub releases')+' · '+link('changes.html','Source history and curated notes')+'</p></main></html>');}
(async()=>{
 try{
  const all=[];let complete=false;
  for(let page=1;page<=10;page++){const rows=await api('/releases?per_page=100&page='+page);if(!Array.isArray(rows))throw Error('Invalid release response');all.push(...rows);if(rows.length<100){complete=true;break;}}
  if(!complete)throw Error('Release history exceeds bounded pagination; review script');
  const latest=await api('/releases/latest'),channel=await api('/releases/tags/companion-channel');
  const extension=all.filter(r=>!r.draft&&!r.prerelease&&/^extension-v\d+\.\d+\.\d+$/.test(r.tag_name)).flatMap(r=>(r.assets||[]).filter(a=>a.name==='extension.zip'&&(r.assets||[]).some(x=>x.name==='extension-release.sig')&&(r.assets||[]).some(x=>x.name==='extension-release.json')).map(a=>({version:r.tag_name.slice(11),downloads:a.download_count,url:base+'/releases/download/'+r.tag_name+'/extension.zip',label:'ZIP'}))).sort((a,b)=>ver(b.version,a.version));
  const assets=[];let assetsComplete=false;
  for(let page=1;page<=10;page++){const rows=await api('/releases/'+channel.id+'/assets?per_page=100&page='+page);if(!Array.isArray(rows))throw Error('Invalid asset response');assets.push(...rows);if(rows.length<100){assetsComplete=true;break;}}
  if(!assetsComplete)throw Error('Asset history exceeds bounded pagination');
  const windows=assets.filter(a=>/^YtmCompanion-\d+\.\d+\.\d+\.\d+\.msix$/.test(a.name)).map(a=>({version:a.name.slice(13,-5),downloads:a.download_count,url:base+'/releases/download/companion-channel/'+a.name,label:'MSIX'})).sort((a,b)=>ver(b.version,a.version));
  const latestExt=extension.find(r=>'extension-v'+r.version===latest.tag_name);
  // The descriptor is the active Windows channel pointer, not the maximum asset version.
  let current=null;
  try{
   const r=await fetch(base+'/releases/download/companion-channel/YtmCompanion.appinstaller',{signal:AbortSignal.timeout(12000)});
   if(r.ok){const xml=await r.text(),match=xml.match(/<MainPackage\b[^>]*\bVersion="(\d+\.\d+\.\d+\.\d+)"/);if(match&&windows.some(x=>x.version===match[1]))current=match[1];}
  }catch{}
  if(latestExt)badge('extension','extension',latestExt.version,'blue');
  if(current)badge('companion','companion',current,'blue');
  const total=rows=>rows.reduce((n,r)=>n+Number(r.downloads||0),0).toLocaleString('en-US');
  write('<p class="fine">GitHub API snapshot: '+esc(when)+' · refreshed on successful site builds and weekly refreshes.</p><div class="cards"><article><h3>Latest signed extension channel</h3><p>'+esc(latestExt?.version||'Unavailable')+'</p><p>'+total(extension)+' total ZIP downloads</p>'+link(base+'/releases/latest','Latest extension release')+'</article><article><h3>Windows channel</h3><p>'+esc(current||'Descriptor version unavailable')+'</p><p>'+total(windows)+' total MSIX downloads</p>'+link(base+'/releases/tag/companion-channel','Companion release channel')+'</article><article><h3>Live release assets</h3><p>Newest available MSIX: '+esc(windows[0]?.version||'Unavailable')+'</p><p>Manifest/signature/certificate requests are excluded from package totals. The page does not verify signatures.</p></article></div><section><h2>Extension releases</h2>'+table(extension)+'</section><section><h2>Windows packages</h2>'+table(windows)+'</section>');
  console.log('PASS: GitHub release and package download inventory generated');
 }catch(e){console.warn('Release metadata temporarily unavailable: '+e.message);write('<p>GitHub release statistics could not be retrieved at build time. Use the live release links below; no guessed values are displayed.</p>');}
})();
