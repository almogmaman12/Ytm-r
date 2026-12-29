const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/phone/js/collections.js','utf8');
function fixture(lang='en'){
 const calls=[],nodes=new Map(),cleared=[];
 const $=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'',blur(){}});return nodes.get(id);};
 $('q').value='Fictional track';
 const ctx=vm.createContext({$,view:'search',ws:{relayDegraded:true},phoneLocale:lang,phoneLibSnapshot:null,searchTimer:42,clearTimeout:n=>cleared.push(n),cmd:(...args)=>{calls.push(args);return false;},phoneBrowse:false,remember(){},searchKind:'song',lastQuery:'',prevSearch:null,phoneDrawRecent(){},drawLibrary(m){ctx.phoneLibSnapshot=m;},setTimeout(){throw Error('unexpected retry')},localStorage:{getItem:()=>null}});
 vm.runInContext(src.slice(src.indexOf("let libSection ="),src.indexOf('function renderLibrary('))+src.slice(src.indexOf("$('searchForm').onsubmit =")),ctx);
 return {ctx,$,calls,cleared,run:s=>vm.runInContext(s,ctx),submit:()=>$('searchForm').onsubmit({preventDefault(){}})};
}
for(const lang of ['en','he'])test('protected search preserves query and sends no request ('+lang+')',()=>{
 const f=fixture(lang);f.submit();assert.equal(f.calls.length,0);assert.equal(f.$('q').value,'Fictional track');assert(f.cleared.includes(42));
 assert.equal(f.$('searchMsg').textContent,lang==='he'?'החיפוש אינו זמין במצב ניגון מוגן.':'Search is unavailable in protected playback.');
 f.ctx.ws.relayDegraded=false;f.run('collectionLeaveProtected()');assert.equal(f.$('searchMsg').textContent,'');f.submit();assert.equal(f.calls.length,1);assert.equal(f.$('searchMsg').textContent,'Not connected to your PC yet.');
});
test('protected transition cancels pending collection timers and reports actual recovery state',()=>{
 const f=fixture();f.run('libTimer=43; collectionEnterProtected()');assert(f.cleared.includes(42)&&f.cleared.includes(43));
 f.ctx.view='library';f.ctx.phoneLibSnapshot={};f.run('collectionEnterProtected()');assert.equal(f.$('libMsg').textContent,'Showing saved library · refresh after recovery');
 f.ctx.phoneLibSnapshot=null;f.run('collectionEnterProtected()');assert.equal(f.$('libMsg').textContent,'Library is unavailable in protected playback.');
});

test('protected library keeps existing cache even on refresh and does not send requests',()=>{
 const f=fixture();f.run('libCache.home={items:[{title:"Fictional cached track"}]};loadLibrary(true)');
 assert.equal(f.calls.length,0);assert.equal(f.$('libMsg').textContent,'Showing saved library · refresh after recovery');assert.equal(f.ctx.phoneLibSnapshot.items.length,1);
 f.run('delete libCache.home;loadLibrary(true)');assert.equal(f.calls.length,0);assert.equal(f.$('libMsg').textContent,'Library is unavailable in protected playback.');
});
