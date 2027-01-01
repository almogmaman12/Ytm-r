'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const content=fs.readFileSync(__dirname+'/public/ota/content.js','utf8'),page=fs.readFileSync(__dirname+'/public/ota/page.js','utf8');
const extract=(text,name)=>text.slice(text.indexOf('// BEGIN protected search '+name+' bridge'),text.indexOf('// END protected search '+name+' bridge'));
test('actual PC and page bridge functions pass only one fresh query and return same nonce, no local history metadata or URL payload',async()=>{
 const bridge=[],out=[],posts=[],calls=[],timers=[];
 let now=1000,clock=1000;
 const sock={protectedSearchAuthed:true,serverOffset:0};
 const c=vm.createContext({active:true,PROTECTED_SEARCH_SITE:true,sock,protectedSearchPending:null,pageProtectedSearch:false,
   location:{origin:'https://music.youtube.com'},window:{postMessage:(m,origin)=>bridge.push({m,origin})},sendWs:m=>{out.push(m);return true;},
   Date:{now:()=>now},performance:{now:()=>clock},setTimeout:(fn,ms)=>{timers.push(fn);return timers.length;},clearTimeout(){}});
 vm.runInContext(extract(content,'content'),c);
 const p=vm.createContext({post:m=>posts.push(m)});vm.runInContext(extract(page,'page'),p);
 const q={type:'protected_search_request',id:'a'.repeat(32),query:'synthetic music',expiresAt:now+20000};
 c.announceProtectedSearch();c.startProtectedSearch(q,sock);assert.equal(out.length,1);assert.equal(out[0].available,false);assert.equal(bridge.length,0);
 c.pageProtectedSearch=true;c.announceProtectedSearch();c.announceProtectedSearch();assert.equal(out.length,2);assert.equal(out[1].available,true);
 c.startProtectedSearch(q,sock);c.startProtectedSearch(q,sock);
 assert.equal(bridge.length,1);assert.equal(bridge[0].origin,'https://music.youtube.com');
 await p.protectedSearchReply(bridge[0].m,async text=>{calls.push(text);return [{kind:'song',videoId:'ABCDEFGHIJK',title:'synthetic',subtitle:'artist',thumb:'private-url'},{kind:'playlist',videoId:'12345678901',title:'not song'}];});
 assert.deepEqual(calls,['synthetic music']);assert.equal(posts.length,1);
 const msg=JSON.parse(JSON.stringify(posts[0]));assert.deepEqual(msg,{type:'protected_search_result',id:q.id,query:q.query,ok:true,results:[{videoId:'ABCDEFGHIJK',title:'synthetic',subtitle:'artist'}]});
 c.finishProtectedSearch(msg,'https://other.invalid');c.finishProtectedSearch({...msg,query:'wrong'},bridge[0].origin);assert.equal(out.length,2);
 c.finishProtectedSearch(msg,bridge[0].origin);c.finishProtectedSearch(msg,bridge[0].origin);
 assert.equal(out.length,3);assert.deepEqual(JSON.parse(JSON.stringify(out[2])),msg);
 c.startProtectedSearch({...q,id:'b'.repeat(32)},sock);clock+=21000;c.finishProtectedSearch({...msg,id:'b'.repeat(32)},bridge[0].origin);assert.equal(out.length,3);
 assert.equal(c.protectedSearchPending,null);
 c.pageProtectedSearch=false;c.announceProtectedSearch();assert.equal(out.at(-1).available,false);c.startProtectedSearch(q,sock);assert.equal(bridge.length,2);
 await p.protectedSearchReply({...bridge[0].m,id:'invalid'},()=>assert.fail('bad request'));
 await p.protectedSearchReply({...bridge[0].m,id:'b'.repeat(32)},async()=>{throw Error('private error');});
 assert.deepEqual(JSON.parse(JSON.stringify(posts.at(-1))),{type:'protected_search_result',id:'b'.repeat(32),query:q.query,ok:false,results:[]});
 const lite=page.slice(page.indexOf('function liteYouTube()'),page.indexOf('  // Search "filter" parameter'));
 assert(!lite.includes('protectedSearchReply('));assert.equal((lite.match(/protectedSearch:false/g)||[]).length,2);
 c.PROTECTED_SEARCH_SITE=false;c.pageProtectedSearch=true;c.announceProtectedSearch();c.startProtectedSearch(q,sock);
 assert.equal(sock.protectedSearchAnnounced,false);assert.equal(bridge.length,2,'regular YouTube cannot advertise or process protected music search');
 assert.match(page,/protectedSearchReply\(ev.data,q=>search\(q,'song',false\)\)/);
 assert.match(page,/saveQueueCommands\) remember_/);
 assert.equal(fs.readFileSync(__dirname+'/basic-extension/page.js','utf8'),page);
 assert(fs.readFileSync(__dirname+'/basic-extension/content.js','utf8').includes(content));
});
