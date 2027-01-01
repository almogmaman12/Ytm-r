const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/phone/js/collections.js','utf8');
function fixture(lang='en'){
 const calls=[],nodes=new Map(),cleared=[],timers=[],lifecycle={};
 const $=id=>{if(!nodes.has(id))nodes.set(id,{_text:'',rows:[],handlers:{},get textContent(){return this._text;},set textContent(v){this._text=v;this.rows=[];},value:'',append(row){this.rows.push(row);},addEventListener(type,fn){this.handlers[type]=fn;},blur(){},close(){this.open=false;}});return nodes.get(id);};
 $('q').value='Fictional track';
 let clock=1000;const ctx=vm.createContext({$,view:'search',document:{addEventListener:(n,fn)=>lifecycle[n]=fn},window:{addEventListener:(n,fn)=>lifecycle[n]=fn},performance:{now:()=>clock},crypto:{getRandomValues:a=>a.fill(7)},ws:{relayDegraded:true,phoneAuthed:true,readyState:1,collectionIdentity:'owner|code'},phoneLocale:lang,phonePaused:false,token:'owner',code:'code',device:'',
 getToken:()=>ctx.token,getCode:()=>ctx.code,getDevice:()=>ctx.device,commandIdentity:()=> (ctx.token||ctx.device)+'|'+ctx.code,
 phoneContextMatches:()=>true,trackRow:(r,button,onTap)=>({title:r.title,subtitle:r.subtitle,button,onTap}),phoneLibSnapshot:null,searchTimer:42,suggestTimer:44,clearTimeout:n=>cleared.push(n),cmd:(...args)=>{calls.push(args);return false;},phoneBrowse:false,browseReset(){ctx.phoneBrowse=false;},browseCache:new Map(),remember(){},searchKind:'song',lastQuery:'',prevSearch:null,autoArtist:'',currentResults:[],suggested:{},wantPlaylist:false,phonePlaylistTarget:null,mixCancel:false,mixCandidates:[],mixSelected:new Set(),phonePickType:'',phoneDrawRecent(){},drawLibrary(m){ctx.phoneLibSnapshot=m;},
 setTimeout(fn,ms){timers.push({fn,ms});return timers.length+100;},localStorage:{getItem:()=>JSON.stringify({items:[{title:'legacy unscoped'}]}),setItem(){}}});
 vm.runInContext(src.slice(src.indexOf("let libSection ="),src.indexOf('function drawLibrary('))+src.slice(src.indexOf("$('q').addEventListener('input',()=>{if(recoverySearchQuery")),ctx);
 const run=s=>vm.runInContext(s,ctx);
 return {ctx,$,calls,cleared,timers,run,lifecycle,advance:ms=>clock+=ms,submit:()=>$('searchForm').onsubmit({preventDefault(){}}),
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

test('protected saved-only search filters current authorized snapshots and never sends, remembers, loads thumbnails or attaches actions',()=>{
 const f=fixture();f.record();f.run('collectionEnterProtected()');f.$('q').value='cached';f.submit();
 assert.match(f.$('searchMsg').textContent,/Saved library only · not live/);
 assert.deepEqual(f.$('results').rows,[{title:'Fictional cached track',subtitle:'',button:null,onTap:null}]);
 assert.equal(f.calls.length,0);
 f.run('libCache.home.at=Date.now()-600001');f.timers.at(-1).fn();
 assert.equal(f.$('results').rows.length,0);assert.match(f.$('searchMsg').textContent,/unavailable/);
});
test('protected search purges results on identity, guest, pause, disconnect, query change, or recovery',()=>{
 for(const change of ["token='other';loadLibrary(false)","code='other';loadLibrary(false)","token='';device='guest';loadLibrary(false)","phonePaused=true;loadLibrary(false)","ws=null;loadLibrary(false)","collectionInvalidateLibrary()","ws.relayDegraded=false;collectionLeaveProtected()"]){
  const f=fixture();f.record();f.run('collectionEnterProtected()');f.$('q').value='cached';f.submit();assert.equal(f.$('results').rows.length,1);
  f.run(change);assert.equal(f.$('results').rows.length,0,change);assert.equal(f.calls.length,0);
 }
 const f=fixture();f.record();f.run('collectionEnterProtected()');f.$('q').value='cached';f.submit();f.$('q').value='different';f.$('q').handlers.input();assert.equal(f.$('results').rows.length,0);
});
test('bounded result list ignores unverified snapshots, deduplicates and strips identifiers, links and thumbnails',()=>{
 const f=fixture();f.run("this.matches=recoveryLibraryMatches('track',[{items:[{title:'Track',subtitle:'artist',id:'private',thumb:'https://example.invalid'}],shelves:[{items:[{title:'Track',subtitle:'artist'}]}]}, {items:[{title:'Unverified track'}],error:true}],m=>!m.error)");
 assert.deepEqual(JSON.parse(JSON.stringify(f.ctx.matches)),[{title:'Track',subtitle:'artist'}]);
 f.run("this.matches=recoveryLibraryMatches('x',[{items:Array.from({length:200},(_,i)=>({title:'x'+i}))}],()=>true)");
 assert.equal(f.ctx.matches.length,80);
});

test('protected saved library shelves and rows strip thumbs, identifiers and contributor fields before rendering',()=>{
 const f=fixture(),rows=[];
 const list=f.$('libList');list.classList={toggle(){}};list.append=row=>rows.push(row);
 f.ctx.phoneLibraryGrid=false;f.ctx.phonePinnedOrder=xs=>xs;f.ctx.phoneLibraryRow=r=>({title:r.title,thumb:r.thumb,live:true});
 f.ctx.trackRow=(r,button,onTap)=>({keys:Object.keys(r),title:r.title,subtitle:r.subtitle,button,onTap});
 f.ctx.document={createElement:()=>({setAttribute(){}})};
 f.run(src.slice(src.indexOf('function drawLibrary('),src.indexOf("document.querySelectorAll('#libTabs")));
 f.run("ws.relayDegraded=false;renderLibrary({section:'home',items:[{title:'Fictional',subtitle:'Artist',thumb:'https://example.invalid/private',videoId:'secret',by:'name',explicit:true}],shelves:[{title:'Shelf',items:[{title:'Shelf track',subtitle:'Artist',thumb:'https://example.invalid/private',playlistId:'secret',by:'name'}]}]});ws.relayDegraded=true;");
 rows.length=0;f.run('collectionEnterProtected()');
 assert.equal(rows.length,2);assert.deepEqual(rows[1],{keys:['title','subtitle'],title:'Shelf track',subtitle:'Artist',button:null,onTap:null});
 f.run("ws.relayDegraded=false;collectionLeaveProtected();renderLibrary({section:'home',items:[{title:'Fictional',subtitle:'Artist',thumb:'https://example.invalid/private',videoId:'secret',by:'name'}]});ws.relayDegraded=true;");
 rows.length=0;f.run('collectionEnterProtected()');
 assert.deepEqual(rows,[{keys:['title','subtitle'],title:'Fictional',subtitle:'Artist',button:null,onTap:null}]);
 assert.equal(f.calls.length,0);
});
test('recent card redraw during recovery does not read cached history, create artwork or attach playback actions',()=>{
 const f=fixture(),settings=fs.readFileSync(__dirname+'/phone/js/phone-settings.js','utf8');
 const recent=settings.slice(settings.indexOf('function phoneDrawRecent('),settings.indexOf('function phonePinnedOrder('));
 f.ctx.document={createElement:()=>{throw Error('Protected view must not create recent artwork');}};
 f.ctx.cssUrl=()=>{throw Error('Protected view must not construct image URL');};
 f.run(recent);
 f.$('libRecentItems').append({old:true});f.$('libRecent').hidden=false;
 f.run("phoneDrawRecent('history',{items:[{kind:'song',title:'Fictional',videoId:'secret',thumb:'https://example.invalid/private'}]})");
 assert.deepEqual(f.$('libRecentItems').rows,[]);assert.equal(f.$('libRecent').hidden,true);assert.equal(f.calls.length,0);
 let artUrls=0;
 f.ctx.document={createElement:()=>({style:{},append(...children){this.children=children;}})};
 f.ctx.cssUrl=()=>{artUrls++;return 'mock';};
 f.run("ws.relayDegraded=false;phoneDrawRecent('history',{items:[{kind:'song',title:'Normal',videoId:'normal',thumb:'https://example.invalid/normal'}]})");
 assert.equal(f.$('libRecent').hidden,false);assert.equal(f.$('libRecentItems').rows.length,1);assert.equal(artUrls,1);
 assert.equal(typeof f.$('libRecentItems').rows[0].onclick,'function');assert.equal(f.$('libRecentItems').rows[0].disabled,false);
});

test('protected live search is explicit, request-bound, owner-only, read-only and expires without cached fallback',()=>{
 const f=fixture('he'),frames=[];f.ctx.ws.send=x=>frames.push(JSON.parse(x));f.ctx.ws.protectedSearchAvailable=true;
 f.submit();assert.equal(frames.length,1);assert.equal(f.calls.length,0);
 const req=frames[0];assert.equal(req.type,'protected_search_request');assert.equal(req.query,'Fictional track');assert.match(req.request,/^[a-f0-9]{32}$/);
 assert.match(f.$('searchMsg').textContent,/מחפש בזמן אמת/);
 const good={type:'protected_search_result',request:req.request,query:req.query,ok:true,results:[{title:'Live fixture',subtitle:'Artist fixture',thumb:'https://private.invalid'}]};
 f.ctx.msg={...good,query:'old query'};f.run('receiveProtectedLiveSearch(ws,msg)');assert.equal(f.$('results').rows.length,0);
 f.ctx.msg=good;f.run('receiveProtectedLiveSearch({},msg)');assert.equal(f.$('results').rows.length,0);
 f.run('receiveProtectedLiveSearch(ws,msg)');assert.deepEqual(f.$('results').rows,[{title:'Live fixture',subtitle:'Artist fixture',button:null,onTap:null}]);assert.match(f.$('searchMsg').textContent,/תוצאות חיות/);
 f.ctx.msg={...good,results:[{title:'duplicate',subtitle:''}]};f.run('receiveProtectedLiveSearch(ws,msg)');assert.equal(f.$('results').rows[0].title,'Live fixture');
 f.advance(30001);f.lifecycle.pageshow();assert.equal(f.$('results').rows.length,0);assert.doesNotMatch(f.$('searchMsg').textContent,/תוצאות חיות/);
 f.submit();f.ctx.code='other';f.ctx.msg=good;f.run('receiveProtectedLiveSearch(ws,msg);collectionPruneRecovery()');assert.equal(f.$('results').rows.length,0);
 assert.equal(f.calls.length,0);
});

test('opaque selected-song action requires an explicit current owner tap and never retries or claims verified playback',()=>{
 const f=fixture(),frames=[];f.ctx.ws.send=x=>frames.push(JSON.parse(x));f.ctx.ws.protectedSearchAvailable=true;f.ctx.ws.protectedSearchPlayAvailable=true;
 f.submit();const req=frames[0];f.ctx.msg={type:'protected_search_result',request:req.request,query:req.query,ok:true,results:[
   {title:'fixture selected song',subtitle:'fixture artist',selector:'a'.repeat(32)}]};
 f.run('receiveProtectedLiveSearch(ws,msg)');
 assert.equal(frames.length,1,'rendering results never autoplays');
 const tap=f.$('results').rows[0].onTap;assert.equal(typeof tap,'function');tap();tap();
 assert.equal(frames.length,2);const play=frames[1];assert.equal(play.type,'protected_search_play');assert.equal(play.request,req.request);
 assert.equal(play.selector,'a'.repeat(32));assert(!('videoId' in play));assert.equal(f.$('results').rows.length,0);
 f.ctx.msg={type:'protected_search_play_result',request:req.request,selectionId:play.selectionId,status:'unconfirmed',peerReported:true};
 f.run('receiveProtectedLivePlay(ws,msg)');assert.match(f.$('searchMsg').textContent,/not independently verified/);
 tap();assert.equal(frames.length,2);
 f.submit();f.ctx.msg={type:'protected_search_result',request:frames.at(-1).request,query:frames.at(-1).query,ok:true,results:[{title:'next fixture',subtitle:'',selector:'b'.repeat(32)}]};
 f.run('receiveProtectedLiveSearch(ws,msg)');const staleTap=f.$('results').rows[0].onTap;
 f.ctx.code='different';staleTap();assert.equal(frames.length,3,'changed current owner cannot select');
});
