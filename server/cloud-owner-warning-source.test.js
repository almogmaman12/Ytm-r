'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {createOwnerWarningJournalRoute}=require('./cloud-owner-warning-admission');
const scope='a'.repeat(64),request='correlation';
const op={version:1,type:'cloud-warning-enable',operationId:'12345678-1234-4234-8234-123456789abc',at:123,expectedDigest:'b'.repeat(64),category:'quota'};
const payload={request,live:false,action:'preferences',preferences:{quota:true},journalIntent:op};
test('actual server intercept rejects explicit warning intent before every legacy cloud action, default off preserves ordinary requests',async()=>{
 const source=fs.readFileSync(require.resolve('./server'),'utf8');
 const a=source.indexOf("if(msg.cmd==='ops_cloud'&&ownerWarningJournalRoute.handles(msg.value))"),b=source.indexOf("if(msg.cmd==='ops_cloud'){",a);
 assert(a>0&&b>a);
 const run=new Function('deps',`return async()=>{const {msg,ownerWarningJournalRoute,calendarOwner,ws,room,databaseReady,databaseRouter,roomKey,token,send,request}=deps;${source.slice(a,b)}return 'legacy';}`);
 const ws={joined:true,readyState:1},room={phones:new Set([ws])},route=createOwnerWarningJournalRoute();
 const deps={ownerWarningJournalRoute:route,calendarOwner:()=>true,ws,room,databaseReady:true,databaseRouter:{uncertain:()=>false},roomKey:()=>scope,token:'synthetic-room',send:(_w,v)=>v,request};
 const invoke=(value,extra={})=>run({...deps,...extra,msg:{cmd:'ops_cloud',value}})();
 assert.equal(await invoke({request,live:false,action:'preferences',preferences:{quota:true}}),'legacy');
 assert.match((await invoke(payload)).error,/durable journal/);
 assert.match((await invoke({...payload,action:'scheduler_configure'})).error,/Invalid/);
 assert.match((await invoke({...payload,preferences:{quota:true,backup:true}})).error,/Invalid/);
 assert.match((await invoke({...payload,preferences:{quota:false}})).error,/Invalid/);
 assert.match((await invoke(payload,{databaseRouter:{uncertain:()=>true}})).error,/verified owner/);
 assert.match((await invoke({request,live:false,action:'preferences',preferences:{quota:false}},{ownerWarningJournalRoute:createOwnerWarningJournalRoute({policy:'required'})})).error,/Invalid/);
});
test('actual phone request helper retains a stable admitted intent with no token, blocks conflict or legacy fallback after reload',async()=>{
 const source=fs.readFileSync(require.resolve('./phone/js/system-center.js'),'utf8'),a=source.indexOf('function cloudWarningIntent('),b=source.indexOf('function systemRequest(',a);
 assert(a>0&&b>a);assert.match(source.slice(b,b+3500),/journalIntent:warningIntent/);
 const token='synthetic-secret-room-token',scope=crypto.createHash('sha256').update('ytmr-calendar-v1\0'+token).digest('hex');
 const storage=new Map(),calls=[];let errors=0,current=token,faultKey=null;
 const setup=()=>new Function('deps',`const {getToken,getCode,crypto,TextEncoder,localStorage,systemRequest,opsMarkUnconfirmed}=deps;let systemTab='cloud',systemId='';${source.slice(a,b)}return {requestCloudWarningPreference,sendAdmittedWarningIntent};`)({
   getToken:()=>current,getCode:()=>true,crypto:crypto.webcrypto,TextEncoder,localStorage:{getItem:k=>{if(k===faultKey)throw Error('storage read failed');return storage.get(k)??null;},setItem:(k,v)=>storage.set(k,v)},systemRequest:(...args)=>calls.push(args),opsMarkUnconfirmed:()=>errors++});
 const phone=setup();
 await phone.requestCloudWarningPreference({quota:true},null);
 assert.deepEqual(calls.pop(),[false,'preferences',{quota:true}]);assert.equal(storage.size,0);
 const grant={mode:'required',scope,intent:op};
 await phone.requestCloudWarningPreference({quota:true},grant);
 assert.deepEqual(calls.pop(),[false,'preferences',{quota:true},op]);assert.equal(storage.size,2);
 assert(!JSON.stringify([...storage]).includes(token));assert(!JSON.stringify([...storage]).includes('grant'));
 await setup().requestCloudWarningPreference({quota:true},grant); // reload/reconnect, same immutable intent
 assert.deepEqual(calls.pop(),[false,'preferences',{quota:true},op]);
 await setup().requestCloudWarningPreference({quota:true},{...grant,intent:{...op,at:124}});
 assert.equal(errors,1);assert.equal(calls.length,0);
 await setup().requestCloudWarningPreference({quota:true},null); // grant disappeared; no fallback
 assert.equal(errors,2);assert.equal(calls.length,0);
 // Reload with a denied marker read must not classify storage as empty.
 const marker='ytmr:warning-journal-ever-pending-v1',pending='ytmr:warning-journal-pending-v1:'+scope;
 faultKey=marker;await setup().requestCloudWarningPreference({quota:true},null);
 assert.equal(errors,3);assert.equal(calls.length,0);faultKey=pending;
 await setup().requestCloudWarningPreference({quota:true},null);
 assert.equal(errors,4);assert.equal(calls.length,0);faultKey=null;
 // A marker lost independently of the retained scoped entry is insufficient.
 storage.delete(marker);await setup().requestCloudWarningPreference({quota:true},null);
 assert.equal(errors,5);assert.equal(calls.length,0);
 storage.set(marker,'malformed');await setup().requestCloudWarningPreference({quota:true},null);
 assert.equal(errors,6);assert.equal(calls.length,0);storage.delete(marker);
 current='another-verified-room';await setup().requestCloudWarningPreference({quota:true},null);
 assert.deepEqual(calls.pop(),[false,'preferences',{quota:true}]);
 await setup().requestCloudWarningPreference({quota:true},grant);assert.equal(errors,7);assert.equal(calls.length,0);
});
