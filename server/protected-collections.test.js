const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/phone/js/collections.js','utf8');
function fixture(lang='en'){
 const calls=[],nodes=new Map(),cleared=[],timers=[];
 const $=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'',blur(){},close(){this.open=false;}});return nodes.get(id);};
 $('q').value='Fictional track';
 const ctx=vm.createContext({$,view:'search',ws:{relayDegraded:true,phoneAuthed:true,readyState:1,collectionIdentity:'owner|code'},phoneLocale:lang,phonePaused:false,token:'owner',code:'code',device:'',
 getToken:()=>ctx.token,getCode:()=>ctx.code,getDevice:()=>ctx.device,commandIdentity:()=> (ctx.token||ctx.device)+'|'+ctx.code,
 phoneContextMatches:()=>true,phoneLibSnapshot:null,searchTimer:42,suggestTimer:44,clearTimeout:n=>cleared.push(n),cmd:(...args)=>{calls.push(args);return false;},phoneBrowse:false,browseReset(){ctx.phoneBrowse=false;},browseCache:new Map(),remember(){},searchKind:'song',lastQuery:'',prevSearch:null,autoArtist:'',currentResults:[],suggested:{},wantPlaylist:false,phonePlaylistTarget:null,mixCancel:false,mixCandidates:[],mixSelected:new Set(),phonePickType:'',phoneDrawRecent(){},drawLibrary(m){ctx.phoneLibSnapshot=m;},
 setTimeout(fn,ms){timers.push({fn,ms});return timers.length+100;},localStorage:{getItem:()=>JSON.stringify({items:[{title:'legacy unscoped'}]}),setItem(){}}});
 vm.runInContext(src.slice(src.indexOf("let libSection ="),src.indexOf('function drawLibrary('))+src.slice(src.indexOf("$('searchForm').onsubmit =")),ctx);
 const run=s=>vm.runInContext(s,ctx);
 return {ctx,$,calls,cleared,timers,run,submit:()=>$('searchForm').onsubmit({preventDefault(){}}),
 record:()=>run("ws.relayDegraded=false;renderLibrary({section:'home',items:[{title:'Fictional cached track'}]});ws.relayDegraded=true")};
}
for(const lang of ['en','he'])test('protected search preserves query and sends no request ('+lang+')',()=>{
 const f=fixture(lang);f.submit();assert.equal(f.calls.length,0);assert.equal(f.$('q').value,'Fictional track');assert(f.cleared.includes(42));
 assert.equal(f.$('searchMsg').textContent,lang==='he'?'החיפוש אינו זמין במצב ניגון מוגן.':'Search is unavailable in protected playback.');
 f.ctx.ws.relayDegraded=false;f.run('collectionLeaveProtected()');assert.equal(f.$('searchMsg').textContent,'');f.submit();assert.equal(f.calls.length,1);assert.equal(f.$('searchMsg').textContent,'Not connected to your PC yet.');
});
test('protected transition clears prior browse/search content and cancels collection timers',()=>{
 const f=fixture();f.$('results').textContent='old results';f.run('libTimer=43; collectionEnterProtected()');assert(f.cleared.includes(42)&&f.cleared.includes(43)&&f.cleared.includes(44));
 assert.equal(f.$('results').textContent,'');assert.equal(f.$('libMix').disabled,true);
 assert.equal(f.$('libMsg').textContent,'Library is unavailable in protected playback.');
});
test('previously authorized same-page owner library remains read only without requests or extension of TTL',()=>{
 const f=fixture();f.record();f.run('collectionEnterProtected();loadLibrary(true)');
 assert.equal(f.calls.length,0);assert.equal(f.$('libMsg').textContent,'Showing saved library · read only · refresh after recovery');assert.equal(f.ctx.phoneLibSnapshot.items.length,1);
 assert(f.timers.at(-1).ms<=600000);
 f.run('libCache.home.at=Date.now()-600001');f.timers.at(-1).fn();
 assert.equal(f.ctx.phoneLibSnapshot,null);assert.equal(f.$('libMsg').textContent,'Library is unavailable in protected playback.');
});
test('raw unscoped memory and persistent caches never authorize protected display',()=>{
 const f=fixture();f.run('libCache.home={items:[{title:"unverified"}],at:Date.now()};loadLibrary(true)');assert.equal(f.ctx.phoneLibSnapshot,null);assert.equal(f.run("storedLib('home')"),null);assert.equal(f.calls.length,0);
});
test('different owner, access code, guest, pause, disconnect and expired data clear protected snapshot',()=>{
 for(const change of ["token='another'","code='different'","token='';device='guest'","phonePaused=true","ws=null;collectionProtecting=true","libCache.home.at=Date.now()-600001","libCache.home.at=Date.now()+1e6"]){
  const f=fixture();f.record();f.run('collectionEnterProtected();'+change+';loadLibrary(false)');assert.equal(f.ctx.phoneLibSnapshot,null,change);assert.equal(f.$('libMsg').textContent,'Library is unavailable in protected playback.',change);assert.equal(f.calls.length,0);
 }
});
test('old socket cannot relabel data, protected frame cannot populate cache, normal authentication resumes',()=>{
 const f=fixture();f.run("ws.relayDegraded=false;code='different';renderLibrary({section:'home',items:[{title:'old socket'}]});ws.relayDegraded=true;collectionEnterProtected()");
 assert.equal(f.ctx.phoneLibSnapshot,null);
 f.run("renderLibrary({section:'home',items:[{title:'late protected frame'}]});loadLibrary(false)");assert.equal(f.ctx.phoneLibSnapshot,null);
 f.run("ws.relayDegraded=false;ws.collectionIdentity=commandIdentity();collectionLeaveProtected();renderLibrary({section:'home',items:[{title:'normal resumed'}]})");
 assert.equal(f.ctx.phoneLibSnapshot.items[0].title,'normal resumed');
});

test('cold start never displays legacy data before verified auth; normal cache is scoped and fresh',()=>{
 const f=fixture();f.run('ws=null;loadLibrary(false)');assert.equal(f.ctx.phoneLibSnapshot,null);assert.equal(f.run("storedLib('home')"),null);
 f.run("ws={relayDegraded:false,readyState:1,phoneAuthed:true,collectionIdentity:commandIdentity()};renderLibrary({section:'home',items:[{title:'live'}]})");
 assert.equal(f.ctx.phoneLibSnapshot.items[0].title,'live');assert.equal(f.run("storedLib('home').items[0].title"),'live');
 f.run("code='changed';loadLibrary(false)");assert.equal(f.ctx.phoneLibSnapshot,null);assert.equal(f.run("storedLib('home')"),null);
});

test('protected cached rows are rendered without actions or navigation; normal rows retain actions',()=>{
 const f=fixture(),rows=[];
 const list=f.$('libList');list.classList={toggle(){}};list.append=row=>rows.push(row);
 f.ctx.phoneLibraryGrid=false;f.ctx.phonePinnedOrder=xs=>xs;
 f.ctx.trackRow=(r,button,onTap)=>({title:r.title,button,onTap});
 f.ctx.phoneLibraryRow=r=>({title:r.title,live:true});
 f.run(src.slice(src.indexOf('function drawLibrary('),src.indexOf("document.querySelectorAll('#libTabs")));
 f.record();rows.length=0;f.run('collectionEnterProtected()');assert.deepEqual(rows,[{title:'Fictional cached track',button:null,onTap:null}]);
 rows.length=0;f.run('ws.relayDegraded=false;collectionLeaveProtected();loadLibrary(false)');assert.deepEqual(rows,[{title:'Fictional cached track',live:true}]);
});

test('normal draw cannot display raw or expired snapshots or bypass current verified socket context',()=>{
 const f=fixture(),rows=[];
 const list=f.$('libList');list.classList={toggle(){}};list.append=row=>rows.push(row);
 f.ctx.phoneLibraryGrid=false;f.ctx.phonePinnedOrder=xs=>xs;f.ctx.phoneLibraryRow=r=>({title:r.title,live:true});
 f.run(src.slice(src.indexOf('function drawLibrary('),src.indexOf("document.querySelectorAll('#libTabs")));
 f.run("ws.relayDegraded=false;drawLibrary({section:'home',at:Date.now(),items:[{title:'raw data'}]})");
 assert.deepEqual(rows,[]);assert.equal(f.ctx.phoneLibSnapshot,null);
 f.run("renderLibrary({section:'home',items:[{title:'verified'}]})");assert.equal(rows.length,1);
 rows.length=0;f.run('phoneLibSnapshot.at=Date.now()-600001;drawLibrary(phoneLibSnapshot)');assert.equal(rows.length,0);
 f.ctx.phoneContextMatches=()=>false;f.run("renderLibrary({section:'home',items:[{title:'late frame'}]})");assert.equal(rows.length,0);
});

test('identity invalidation removes previous search, browse, picker and mix data but preserves typed query',()=>{
 const f=fixture();
 for(const id of ['mixDlg','picker','trackActions'])f.$(id).open=true;
 f.$('results').textContent='previous owner results';f.$('suggest').textContent='previous suggestions';
 f.ctx.phonePickType='Add this song to…';f.ctx.currentResults=[{title:'previous result'}];f.ctx.mixCandidates=[{title:'previous mix'}];
 f.ctx.mixSelected.add('previous');f.ctx.browseCache.set('previous',{});f.ctx.phoneBrowse={};f.ctx.wantPlaylist=true;f.ctx.phonePlaylistTarget={};
 f.run('collectionClearSearch()');
 assert.equal(f.$('q').value,'Fictional track');
 assert.equal(f.$('results').textContent,'');assert.equal(f.$('suggest').textContent,'');
 assert.equal(f.ctx.currentResults.length,0);assert.equal(f.ctx.browseCache.size,0);assert.equal(f.ctx.phoneBrowse,false);
 assert.equal(f.ctx.mixCandidates.length,0);assert.equal(f.ctx.mixSelected.size,0);assert.equal(f.ctx.wantPlaylist,false);assert.equal(f.ctx.phonePlaylistTarget,null);
 for(const id of ['mixDlg','picker','trackActions'])assert.equal(f.$(id).open,false);
});
