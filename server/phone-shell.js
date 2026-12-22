'use strict';
// Keep the delivered phone shell self-contained so existing service workers and
// installations continue to work while source files are maintained independently.
// Order matters: CSS cascade and shared lexical scope are unchanged.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=__dirname,publicDir=path.join(root,'public');
const cssFiles=[
  "base.css",
  "calendar-base.css",
  "phone-base.css",
  "dashboard.css",
  "design-system.css",
  "editorial.css",
  "studio.css",
  "listening.css",
  "rtl.css",
  "pc-files.css",
  "ai-documents.css",
  "setup-guide.css"
];
const jsFiles=[
  "localization.js",
  "core.js",
  "connection.js",
  "player.js",
  "collections.js",
  "calendar.js",
  "pairing-settings.js",
  "phone-settings.js",
  "system-center.js",
  "dashboard.js",
  "preferences.js",
  "mini-player.js",
  "listening.js",
  "setup-guide.js",
  "pc-files.js",
  "ai-link-wallet.js",
  "ai-documents.js",
  "direct.js",
  "password-vault.js",
  "bootstrap.js"
];
function readGroup(kind,files){return files.map(name=>fs.readFileSync(path.join(root,'phone',kind,name),'utf8')).join('');}
function readPhoneShell(){
  const template=fs.readFileSync(path.join(publicDir,'index.html'),'utf8');
  const cssMarker='<!-- PHONE_STYLES -->',jsMarker='<!-- PHONE_SCRIPTS -->';
  if(template.split(cssMarker).length!==2||template.split(jsMarker).length!==2)throw Error('Invalid phone shell template');
  const css=readGroup('css',cssFiles),js=readGroup('js',jsFiles);
  if(/<\/style\s*>/i.test(css)||/<\/script\s*>/i.test(js))throw Error('Unsafe closing tag in phone source');
  return template.replace(cssMarker,()=>css).replace(jsMarker,()=>js);
}
function phoneBuild(shell=readPhoneShell()){
  const hash=crypto.createHash('sha256').update(shell);
  for(const name of ['sw.js','manifest.json','icon.svg','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png']){
    hash.update('\0'+name+'\0').update(fs.readFileSync(path.join(publicDir,name)));
  }
  return hash.digest('hex').slice(0,16);
}
module.exports={readPhoneShell,phoneBuild,cssFiles,jsFiles};
