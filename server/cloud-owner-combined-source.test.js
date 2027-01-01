'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createOwnerAlertJournalRoute}=require('./cloud-owner-alert-admission');
const {createOwnerArchivedPreferenceAdmission}=require('./cloud-owner-archived-preference-admission');
const source=fs.readFileSync(require.resolve('./server'),'utf8');
const scope='a'.repeat(64),request='correlation',token='synthetic-room';
test('both actual owner command intercepts coexist, fail closed independently, and preserve default legacy behavior',async()=>{
 const start=source.indexOf("if(msg.cmd==='ops_overview'&&ownerArchivedPreferenceAdmission.handles(msg.value))");
 const end=source.indexOf("if(msg.cmd==='ops_cloud'){",start);
 const a=source.indexOf("else if(msg.cmd==='ops_mark_read'){",end);
 const b=source.indexOf("else if(msg.cmd==='ops_push'){",a);
 assert(start>0&&end>start&&a>end&&b>a);
 const body=source.slice(start,end)+"\nif(false){ } "+source.slice(a,b)+"\nreturn data;";
 const run=new Function('deps',`return async()=>{const {msg,ownerArchivedPreferenceAdmission,ownerAlertJournalRoute,calendarOwner,ws,room,databaseReady,databaseRouter,roomKey,token,send,request,ops}=deps;let data='legacy';${body}}`);
 const ws={joined:true,readyState:1},room={phones:new Set([ws])};
 let legacyWrites=0,ownerChecks=0;
 const deps={ownerArchivedPreferenceAdmission:createOwnerArchivedPreferenceAdmission(),ownerAlertJournalRoute:createOwnerAlertJournalRoute(),
  calendarOwner:()=>{ownerChecks++;return true;},ws,room,databaseReady:true,databaseRouter:{uncertain:()=>false},roomKey:()=>scope,
  token,send:(_ws,p)=>p,request,ops:{setPreference:async(t,patch)=>{legacyWrites++;assert.equal(t,token);assert(Number.isSafeInteger(patch.readAt));return patch;}}};
 const invoke=(cmd,value,extra={})=>run({...deps,...extra,msg:{cmd,value}})();
 const read={request,journalRead:{version:1,type:'accepted-preference'}};
 const write={request,journalIntent:{version:1,operationId:'12345678-1234-4234-8234-123456789abc',readAt:123,expectedDigest:'b'.repeat(64)}};
 assert.equal(await invoke('ops_overview',{request}),'legacy');
 assert(Number.isSafeInteger((await invoke('ops_mark_read',{request})).prefs.readAt));
 assert.equal(legacyWrites,1);assert.equal(ownerChecks,0);
 assert.match((await invoke('ops_overview',read)).error,/independent journal/);
 assert.match((await invoke('ops_mark_read',write)).error,/durable journal/);
 assert.match((await invoke('ops_mark_read',{request,journalIntent:null})).error,/Invalid/);
 assert.match((await invoke('ops_mark_read',write,{databaseRouter:{uncertain:()=>true}})).error,/verified owner/);
 assert.match((await invoke('ops_mark_read',{request},{ownerAlertJournalRoute:createOwnerAlertJournalRoute({policy:'required'})})).error,/Invalid/);
 assert.equal(legacyWrites,1);
});
