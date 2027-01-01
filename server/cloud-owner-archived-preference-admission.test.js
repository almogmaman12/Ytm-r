'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createOwnerArchivedPreferenceAdmission,createIsolatedArchivedPreferenceReadBridge}=require('./cloud-owner-archived-preference-admission');
const scope='a'.repeat(64),request={request:'fixture',journalRead:{version:1,type:'accepted-preference'}};
test('actual owner overview explicit journal read is intercepted, no cache/legacy access even malformed, guest or unqualified',async()=>{
 const route=createOwnerArchivedPreferenceAdmission();
 let auth=0;
 assert.equal(route.handles({request:'legacy'}),false);
 assert.equal((await route.dispatch(request,{scope,verifyOwner:()=>{auth++;return true;}})).status,'unavailable_unqualified');
 assert.equal((await route.dispatch({...request,token:scope},{scope,verifyOwner:()=>{auth++;return true;}})).status,'invalid_request');
 assert.equal(auth,1);
 assert.equal((await route.dispatch(request,{scope,verifyOwner:()=>false})).status,'admission_unconfirmed');
 await assert.rejects(createIsolatedArchivedPreferenceReadBridge({scope,read:async()=>{throw Error('forged reader');}}));
 assert.throws(()=>createOwnerArchivedPreferenceAdmission({mode:'relay',bridge:{scope,read(){}}}));
 // Execute the exact live command intercept. No implicit legacy or cache
 // fallback even when the isolated runtime has not been qualified.
 const source=fs.readFileSync(require.resolve('./server'),'utf8'),a=source.indexOf("if(msg.cmd==='ops_overview'&&ownerArchivedPreferenceAdmission.handles(msg.value))"),b=source.indexOf("if(msg.cmd==='ops_cloud'){",a);
 assert(a>0&&b>a);
 const run=new Function('deps',`return async()=>{const {msg,ownerArchivedPreferenceAdmission,calendarOwner,ws,room,databaseReady,databaseRouter,roomKey,token,send,request}=deps;${source.slice(a,b)}return 'legacy';}`);
 const ws={joined:true,readyState:1},room={phones:new Set([ws])},send=(_ws,p)=>p;
 let ownerChecks=0;
 const deps={msg:{cmd:'ops_overview',value:request},ownerArchivedPreferenceAdmission:route,calendarOwner:()=>{ownerChecks++;return true;},ws,room,databaseReady:true,databaseRouter:{uncertain:()=>false},roomKey:()=>scope,token:'synthetic-room',send,request:'fixture'};
 const result=await run(deps)();assert.equal(result.type,'ops_overview');assert.equal(result.request,'fixture');assert.match(result.error,/independent journal/);assert.equal(result.data,undefined);
 const legacy=await run({...deps,msg:{cmd:'ops_overview',value:{request:'fixture'}}})();assert.equal(legacy,'legacy');assert.equal(ownerChecks,1);
 const invalid=await run({...deps,msg:{cmd:'ops_overview',value:{...request,journalRead:{version:2}}}})();assert.match(invalid.error,/Invalid/);
 const denied=await run({...deps,databaseRouter:{uncertain:()=>true}})();assert.equal(denied.data,undefined);
});
