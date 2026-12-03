'use strict';
const fs=require('node:fs'),path=require('node:path');
function buildBasic(source){
 const replace=(s,a,b)=>{if(!s.includes(a))throw Error('Basic generator missing anchor: '+a.slice(0,70));return s.replace(a,b);};
 const between=(s,a,b,v)=>{let i=s.indexOf(a),j=s.indexOf(b,i+1);if(i<0||j<i)throw Error('Basic generator missing section: '+a);return s.slice(0,i)+v+s.slice(j);};
 let manifest=JSON.parse(source.manifest);manifest.name='YTM Remote Basic';manifest.description='Local bundled playback scripts. Manual extension updates only.';manifest.permissions=manifest.permissions.map(p=>p==='userScripts'?'scripting':p);manifest.action.default_title='YTM Remote Basic';
 const version=manifest.version;
 let bg=source.background;
 bg=between(bg,'// YT Music Remote - extension shell.','const SHELL_API',`// Generated Basic extension: all executable scripts are packaged locally.\n// No network code downloads and no Chrome User Scripts permission.\n`);
 bg=replace(bg,"typeof chrome.userScripts.register === 'function'","typeof chrome.scripting.registerContentScripts === 'function'");
 bg=replace(bg,"!!(chrome.userScripts &&","!!(chrome.scripting &&");
 bg=between(bg,'async function fetchBytes(', 'const hex =','');
 bg=between(bg,'function validateManifest(', '// The optional PC code','');
 bg=between(bg,'// ---- registering the payload with Chrome ----','// ---- the update check ----',`// Register only packaged files, in their proper worlds. Credentials stay in
// extension storage and isolated content scripts, never in the MAIN world.
function basicScripts(cfg){
  if(!cfg.relayUrl||!cfg.token)return [];
  return [
    {id:SCRIPT_PREFIX+'page',matches:siteMatches(),js:['page.js'],world:'MAIN',runAt:'document_idle',persistAcrossSessions:true},
    {id:SCRIPT_PREFIX+'content',matches:siteMatches(),js:['content.js'],world:'ISOLATED',runAt:'document_idle',persistAcrossSessions:true},
    ...(calendarOn?[{id:SCRIPT_PREFIX+'calendar',matches:[CAL],js:['calendar.js'],world:'ISOLATED',runAt:'document_idle',persistAcrossSessions:true}]:[])
  ];
}
async function registerBasic(cfg){
  const existing=(await chrome.scripting.getRegisteredContentScripts()).filter(x=>x.id.startsWith(SCRIPT_PREFIX)).map(x=>x.id);
  if(existing.length)await chrome.scripting.unregisterContentScripts({ids:existing});
  const wanted=basicScripts(cfg);
  if(wanted.length)await chrome.scripting.registerContentScripts(wanted);
  return wanted;
}
async function applyBasic(wanted){
  const urls=[...new Set(wanted.flatMap(x=>x.matches))];
  if(!urls.length)return true;
  let ok=true;
  for(const tab of await chrome.tabs.query({url:urls})){
    for(const s of wanted){
      if(!s.matches.some(p=>(tab.url||'').startsWith(p.slice(0,-1))))continue;
      try{await chrome.scripting.executeScript({target:{tabId:tab.id},world:s.world,files:s.js});}catch{ok=false;}
    }
  }
  return ok;
}
async function ensureRegistered(){return checkForUpdate({force:false});}

`);
 bg=between(bg,'async function doUpdate(', 'async function summary()',`async function doUpdate({force=false}={}){
  const cfg=await getConfig();
  if(!cfg.relayUrl||!cfg.token){await registerBasic({});await saveStatus({state:'not-configured',error:''});return summary();}
  let origin;try{origin=relayOrigin(cfg.relayUrl,cfg.allowHttp);}catch(e){await saveStatus({state:'bad-relay',error:e.message});return summary();}
  const key=cfgKey(origin,cfg.token),{ota={}}=await chrome.storage.local.get('ota');
  const wanted=basicScripts(cfg),registered=await chrome.scripting.getRegisteredContentScripts();
  const same=wanted.length===registered.filter(x=>x.id.startsWith(SCRIPT_PREFIX)).length&&wanted.every(x=>registered.some(y=>y.id===x.id&&JSON.stringify(y.matches)===JSON.stringify(x.matches)&&JSON.stringify(y.js)===JSON.stringify(x.js)&&y.world===x.world));
  if(force||ota.version!==SHELL_BUILD||ota.cfgKey!==key||!same){
    await registerBasic(cfg);
    const applied=await applyBasic(wanted);
    await chrome.storage.local.set({ota:{version:SHELL_BUILD,latest:SHELL_BUILD,cfgKey:key,installedAt:Date.now(),checkedAt:Date.now(),state:'ok',error:'',reloadNeeded:!applied}});
  }else await saveStatus({state:'ok',error:''});
  void ensureAgent().catch(()=>{});
  return summary();
}

`);
 bg=replace(bg,"canApplyLive: userScriptsReady() && typeof chrome.userScripts.execute === 'function'","canApplyLive: userScriptsReady(), mode:'basic'");
 bg=replace(bg,"type:'caps',yt:ytOn","type:'caps',mode:'basic',yt:ytOn");
 bg=replace(bg,"if (chrome.runtime.onUserScriptMessage) {\n  chrome.runtime.onUserScriptMessage.addListener((msg, sender, sendResponse) => {","if (chrome.runtime.onMessage) {\n  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {\n    if(!sender.tab||sender.frameId!==0||!/^https:\\/\\/(music\\.youtube\\.com|www\\.youtube\\.com|calendar\\.google\\.com)\\//.test(sender.url||''))return;");
 bg=replace(bg,"  if (!msg) return;\n  if (msg.type === 'ota-check')","  if (!msg || sender.tab) return;\n  if (msg.type === 'ota-check')");
 // Avoid repeated reinjections on the regular status poll and keep all optional permission gates.
 let options=source.options;
 options=replace(options,"s.userScriptsReady ? 'On' : 'Off (see below)'","s.userScriptsReady ? 'Local scripts ready' : 'Local scripts unavailable'");
 options=replace(options,"$('us-help').hidden = s.userScriptsReady;","$('us-help').hidden = true;");
 options=replace(options,"case 'ok': text = `Version ${s.version}, checked ${ago(s.checkedAt)}`;","case 'ok': text = `Bundled version ${s.version} · manual updates`;"); 
 let html=source.html;
 html=replace(html,"<dt>Code from relay</dt>","<dt>Bundled code</dt>");
 html=replace(html,"Check for update now","Check local connection");
 html=replace(html,"This extension downloads its code from the relay address above and runs it only on music.youtube.com (and www.youtube.com or calendar.google.com if you explicitly enable them above). Use a relay you control, and keep two-step verification on the accounts that can change it (your git host and your server host), because whoever can change those files can change what runs here.","This Basic extension runs only the code included in this installed folder. It never downloads executable code from the relay. To update, download a new Basic package from your trusted project and replace the files in the same folder, then reload the extension.");
 html=replace(html,"Anyone on that network could then change the code this extension runs.","Unencrypted traffic can expose commands or credentials to that network.");
 html=replace(html,"Enable only if you use the companion to install verified extension updates.","Normally leave this off in Basic mode; update the folder manually.");
 const content=`// Generated isolated bootstrap. Never put credentials into the page world.\n(async()=>{\n  const c=await chrome.storage.local.get(['relayUrl','token','allowHttp','pcCode','youtube']);\n  if(!c.token||!c.relayUrl||location.hostname==='www.youtube.com'&&!c.youtube)return;\n  let u;try{u=new URL(c.relayUrl);}catch{return;}\n  if(u.protocol!=='https:'&&!(u.protocol==='http:'&&(c.allowHttp||['localhost','127.0.0.1','[::1]'].includes(u.hostname))))return;\n  globalThis.__YTMR_CONFIG__={relay:u.origin,token:c.token,pcCode:c.pcCode||'',version:${JSON.stringify(version)}};\n  try{\n${source.content}\n  }finally{delete globalThis.__YTMR_CONFIG__;}\n})().catch(()=>{});\n`;
 return {'manifest.json':JSON.stringify(manifest,null,2)+'\n','background.js':bg,'options.js':options,'options.html':html,'content.js':content,'page.js':source.page,'calendar.js':source.calendar,'README.txt':'YTM Remote Basic\nManual updates; no remote code or User Scripts permission.\nExtract to a permanent folder, load unpacked in Chrome, configure your trusted relay, token and PC code. Keep the same folder for later updates. Do not install Basic over an existing OTA extension or point the companion updater at this folder.\n'};
}
const root=path.join(__dirname,'..');const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const files=buildBasic({manifest:read('extension/manifest.json'),background:read('extension/background.js'),options:read('extension/options.js'),html:read('extension/options.html'),content:read('server/public/ota/content.js'),page:read('server/public/ota/page.js'),calendar:read('server/public/ota/calendar.js')});
const dir=path.join(root,'server/basic-extension');fs.mkdirSync(dir,{recursive:true});
for(const [name,content] of Object.entries(files)){const p=path.join(dir,name);if(process.argv.includes('--check')){if(fs.readFileSync(p,'utf8')!==content)throw Error('Regenerate Basic: '+name);}else fs.writeFileSync(p,content);}
console.log('Basic package '+(process.argv.includes('--check')?'verified':'generated'));
module.exports={buildBasic};
