'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8');
const start=src.indexOf('const preferenceKeys='),end=src.indexOf('async function ensureAgent(',start);
assert(start>=0&&end>start);
const origin='https://relay.example.com',token='abcdefghijklmnopqrstuvwx_1234',scope=origin+'|'+token;
const state={relayUrl:origin,token,pcCode:'test-code-123',remoteSettings:true,remoteSettingsScope:scope,agent:true,calendar:false,youtube:false,sound:false,reloadShellAtStartup:true};
const calls=[],responses=[],permissions=new Set(['https://calendar.google.com/*','debugger']);
const chrome={storage:{local:{get:async()=>({...state}),set:async patch=>{calls.push(patch);Object.assign(state,patch);}}},permissions:{contains:async p=>[...(p.origins||[]),...(p.permissions||[])].every(x=>permissions.has(x))},runtime:{reload:()=>calls.push('reload')}};
const ws={readyState:1,send:s=>responses.push(JSON.parse(s))};
const run=new Function('chrome','agentWs','agentAuthed','agentScope','CAL','YT','checkForUpdate',src.slice(start,end)+'\nreturn remotePreferenceRequest;')(chrome,ws,true,scope,'https://calendar.google.com/*','https://www.youtube.com/*',async()=>{});
async function request(action,extra={},guarded=true){await run(ws,{id:'a'.repeat(32),action,...extra},origin,guarded);return responses.pop();}
(async()=>{
  const initial=await request('get');assert(initial.ok&&initial.settings.values.reloadShellAtStartup);assert(!JSON.stringify(initial).includes(token));
  assert((await request('set',{key:'calendar',value:true})).settings.values.calendar);
  assert(state.calendar&&state.remoteSettingsBackup.values.calendar===false);
  assert(!(await request('set',{key:'youtube',value:true})).ok&&!state.youtube);
  for(const key of ['agent','relayUrl','token','pcCode','remoteTabs','remoteBrowserTools','lock','allowHttp','__proto__'])assert(!(await request('set',{key,value:false})).ok);
  assert(!(await request('set',{key:'sound',value:'true'})).ok);
  assert((await request('restore')).ok&&!state.calendar);
  assert((await request('check')).ok);
  assert.equal(await request('get',{},false),undefined);
  state.remoteSettingsScope=origin+'|different';assert(!(await request('get')).ok);
  state.remoteSettingsScope=scope;state.remoteSettings=false;assert(!(await request('get')).ok);
  assert(calls.every(x=>Object.keys(x).every(k=>['calendar','youtube','sound','reloadShellAtStartup','remoteSettingsBackup'].includes(k))));
  console.log('PASS: scoped preference allowlist, local permission requirements, read-back, restore and credential exclusion');
})().catch(e=>{console.error(e);process.exitCode=1;});
