'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),mode=process.argv[2];
assert(['basic','ota'].includes(mode),'Pass basic or ota');
const dir=path.join(root,mode==='basic'?'server/basic-extension':'extension'),manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
assert.equal(manifest.manifest_version,3);
assert(fs.existsSync(path.join(dir,manifest.background.service_worker)));
for(const file of fs.readdirSync(dir).filter(x=>x.endsWith('.js')))new vm.Script(fs.readFileSync(path.join(dir,file),'utf8'),{filename:file});
const background=fs.readFileSync(path.join(dir,manifest.background.service_worker),'utf8');
if(mode==='basic'){
 assert(manifest.permissions.includes('scripting'));assert(!manifest.permissions.includes('userScripts'));assert(!background.includes('chrome.userScripts'));assert(!background.includes('/ota/manifest.json'));
 cp.execFileSync(process.execPath,[path.join(root,'scripts/build-basic.js'),'--check'],{stdio:'inherit'});
}else{
 assert(manifest.permissions.includes('userScripts'));assert(background.includes('chrome.userScripts'));
 for(const f of ['content.js','page.js','calendar.js'])new vm.Script(fs.readFileSync(path.join(root,'server/public/ota',f),'utf8'),{filename:f});
}
console.log('PASS: '+mode+' manifest, JavaScript and delivery contract');
