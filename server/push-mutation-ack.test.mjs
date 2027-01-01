// Actual local SQL service and extracted exact server helpers. No push sends,
// endpoints contacted, hosted credentials or provider I/O.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
import cloud from './cloud-operations.js';
import calendar from './calendar-neon.js';
const {operations,confirmPushMutation}=cloud,{canonicalJson,migration}=portable,{createCalendarCloud}=calendar;
const endpoint='https://example.invalid/SENSITIVE_SYNTHETIC_ENDPOINT',scope='a'.repeat(64),otherScope='b'.repeat(64),key='key-a',keys={p256dh:'synthetic-private-key',auth:'synthetic-auth'};
const inheritedRow=row=>Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:row}));
const identity={endpoint,room_key:scope,key_id:key},confirmed={...identity,applied:'1'};
test('notification ACK proof requires exact room/key/endpoint and equality flag; scoped empty sent differs from delete',async()=>{
 assert.equal(confirmPushMutation([confirmed],'subscribe',endpoint,scope,key),true);
 assert.equal(confirmPushMutation([confirmed],'sent',endpoint,scope,key),true);
 assert.equal(confirmPushMutation([identity],'unsubscribe',endpoint,scope,key),true);
 assert.equal(confirmPushMutation([],'unsubscribe',endpoint,scope,key),true);
 assert.equal(confirmPushMutation([],'sent',endpoint,scope,key),false);
 assert.throws(()=>confirmPushMutation([],'subscribe',endpoint,scope,key),/unconfirmed/);
 for(const rows of [undefined,null,{},Array(1),[null],[{}],[confirmed,confirmed],
  [{...confirmed,endpoint:'wrong'}],[{...confirmed,room_key:otherScope}],[{...confirmed,key_id:'wrong'}],
  [{...confirmed,applied:'0'}],[{...confirmed,applied:true}],[{...confirmed,applied:1}],[{...confirmed,push_keys:'SECRET'}]])
   for(const action of ['subscribe','sent','unsubscribe'])assert.throws(()=>confirmPushMutation(rows,action,endpoint,scope,key),e=>/unconfirmed/.test(e.message)&&!e.message.includes(endpoint));
 for(const action of ['subscribe','sent','unsubscribe']){
  const value=action==='unsubscribe'?identity:confirmed;
  assert.throws(()=>confirmPushMutation(inheritedRow(value),action,endpoint,scope,key),/unconfirmed/);
  const {endpoint:inherited,...own}=value;
  assert.throws(()=>confirmPushMutation([Object.assign(Object.create({endpoint:inherited}),own,{extra:true})],action,endpoint,scope,key),/unconfirmed/);
 }
 let preflight=0;const invalid=operations('Neon',async()=>{preflight++;return [[confirmed]];});
 await assert.rejects(invalid.subscribe(endpoint,{},key,JSON.stringify(keys)));assert.equal(preflight,0);
 for(const result of [undefined,null,{},[],Array(1),inheritedRow([confirmed]),[inheritedRow(confirmed)],[[confirmed],[]],[undefined],[null],[{}]]){
  let calls=0;const ops=operations('Neon',async()=>{calls++;return result;});
  await assert.rejects(ops.subscribe(endpoint,scope,key,JSON.stringify(keys)),/unconfirmed/);assert.equal(calls,1);
 }
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' actual scoped notification registration, reassignment, sent and deletion proof',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 const dialect=mode==='Cloudflare D1'?'d1':'turso';
 if(sqlite)for(const {sql} of migration(undefined,dialect))db.exec(sql);
 else for(const {sql} of recovery.postgresRecoveryMigration())await db.query(sql);
 const native=async(sql,params=[])=>sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows;
 const isMutation=sql=>/^(?:INSERT INTO|UPDATE|DELETE FROM) ytmr_push_v1/.test(sql)&&sql.includes('RETURNING');
 let calls=0,fault=null,outerFault=null;
 const applyFault=rows=>{const next=fault;fault=null;return next?next(rows):rows;};
 const raw=async(sql,params=[])=>{const mutation=isMutation(sql);if(mutation)calls++;const rows=await native(sql,params);return mutation?applyFault(rows):rows;};
 const run=async batch=>{
  const mutation=batch.some(x=>isMutation(x.sql));let result;
  if(mutation){calls++;assert.equal(batch.length,1);}
  await db.exec('BEGIN');
  try{result=[];for(const {sql,params} of batch)result.push(await native(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
  if(mutation&&outerFault){const f=outerFault;outerFault=null;return f(result);}
  return mutation?[applyFault(result[0])]:result;
 };
 const ops=mode==='raw'?null:operations(mode,run),svc=createCalendarCloud(mode==='raw'?raw:()=>{throw Error('Raw SQL reached named path');},ops,mode==='raw'?{}:{schemaInitializer:async()=>{}});
 await svc.init();
 await assert.rejects(svc.subscribe(endpoint,{},key,keys),/unconfirmed/);assert.equal(calls,0);
 const get=async(url=endpoint)=>{const p=sqlite?'?1':'$1';return (await native('SELECT endpoint,room_key,key_id,CAST(sent AS TEXT) AS sent,CAST(push_keys AS TEXT) AS push_keys FROM ytmr_push_v1 WHERE endpoint='+p,[url]))[0];};
 assert.equal(await svc.subscribe(endpoint,scope,key,keys),true);assert.deepEqual(JSON.parse((await get()).push_keys),keys);
 assert.equal(await svc.saveSent(endpoint,scope,key,{seen:true}),true);assert.equal(canonicalJson((await get()).sent),'{"seen":true}');
 const updated={...keys,auth:'updated'};
 assert.equal(await svc.subscribe(endpoint,scope,key,updated),true);assert.equal(canonicalJson((await get()).sent),'{"seen":true}');
 assert.deepEqual(JSON.parse((await get()).push_keys),updated);
 assert.equal(await svc.subscribe(endpoint,otherScope,key,keys),true);
 assert.equal((await get()).room_key,otherScope);assert.equal(canonicalJson((await get()).sent),'{}');
 assert.equal(await svc.saveSent(endpoint,scope,key,{injected:true}),false);
 assert.equal(await svc.unsubscribe(endpoint,scope,key),true);
 assert.equal((await get()).room_key,otherScope);assert.equal(canonicalJson((await get()).sent),'{}');
 assert.equal(await svc.subscribe(endpoint,scope,'key-b',null),true);assert.equal((await get()).push_keys,null);
 assert.equal(await svc.unsubscribe(endpoint,scope,key),true);assert.equal((await get()).key_id,'key-b');
 assert.equal(await svc.unsubscribe(endpoint,scope,'key-b'),true);assert.equal(await get(),undefined);
 // Faults replace the returned native result after the genuine commit.
 const faults=[()=>undefined,()=>null,()=>{},()=>Array(1),rows=>inheritedRow(rows[0]),rows=>{const {endpoint,...own}=rows[0];return [Object.assign(Object.create({endpoint}),own,{extra:true})];},()=>[{}],()=>[null],
  rows=>[rows[0],rows[0]],rows=>[{...rows[0],endpoint:'wrong'}],rows=>[{...rows[0],room_key:otherScope}],rows=>[{...rows[0],key_id:'wrong'}],rows=>[{...rows[0],push_keys:'SECRET_PRIVATE'}]];
 let seq=0;const url=()=>endpoint+'-'+(++seq);
 const safe=e=>/unconfirmed/.test(e.message)&&!e.message.includes(endpoint)&&!e.message.includes('SECRET_PRIVATE');
 for(const fail of [...faults,()=>[],rows=>[{...rows[0],applied:'0'}]]){
  const token=url();fault=fail;const n=calls;
  await assert.rejects(svc.subscribe(token,scope,key,keys),safe);assert.equal(calls,n+1);assert.equal((await get(token)).room_key,scope);
 }
 for(const fail of [...faults,rows=>[{...rows[0],applied:'0'}]]){
  const token=url();await svc.subscribe(token,scope,key,keys);fault=fail;const n=calls;
  await assert.rejects(svc.saveSent(token,scope,key,{saved:true}),safe);assert.equal(calls,n+1);assert.equal(canonicalJson((await get(token)).sent),'{"saved":true}');
 }
 for(const fail of faults){
  const token=url();await svc.subscribe(token,scope,key,keys);fault=fail;const n=calls;
  await assert.rejects(svc.unsubscribe(token,scope,key),safe);assert.equal(calls,n+1);assert.equal(await get(token),undefined);
 }
 if(ops){outerFault=rows=>[...rows,[]];const token=url(),n=calls;await assert.rejects(svc.subscribe(token,scope,key,keys),safe);assert.equal(calls,n+1);}
 // Lost post-commit reply is not retried by the service, and its raw
 // transport error may not be logged or surfaced with the sensitive URL by
 // actual phone server (generic catch is covered in the source helper test).
 for(const action of ['subscribe','sent','unsubscribe']){
  const token=url();if(action!=='subscribe')await svc.subscribe(token,scope,key,keys);
  fault=()=>{throw Error('synthetic lost ACK '+endpoint+' SECRET_PRIVATE');};const n=calls;
  const call=action==='subscribe'?()=>svc.subscribe(token,scope,key,keys):action==='sent'?()=>svc.saveSent(token,scope,key,{delivered:true}):()=>svc.unsubscribe(token,scope,key);
  await assert.rejects(call,safe);assert.equal(calls,n+1);
  if(action==='unsubscribe')assert.equal(await get(token),undefined);
  else assert.equal((await get(token)).room_key,scope);
 }
});

test('actual server local notification lifecycle stops stale scopes, preserves delivered markers and serializes newer registration',async()=>{
 const server=readFileSync(new URL('./server.js',import.meta.url),'utf8');
 const start=server.indexOf('const calendarSubscriptions=new Map();'),end=server.indexOf('function calendarFor(',start);
 assert.ok(start>=0&&end>start);
 let calls=[],warn=[],events=[],subscribe=async()=>true,unsubscribe=async()=>true,saveSent=async()=>true;
 const cloudCalendar={
  async subscribe(...a){calls.push(['subscribe',...a]);return subscribe(...a);},
  async unsubscribe(...a){calls.push(['unsubscribe',...a]);return unsubscribe(...a);},
  async saveSent(...a){calls.push(['sent',...a]);return saveSent(...a);}
 };
 const context={Map,Set,Promise,Date,roomKey:x=>x,cloudCalendar,console:{warn:(...a)=>warn.push(a.join(' '))},ops:{emitScope:(...a)=>events.push(a)}};
 vm.runInNewContext(server.slice(start,end)+'\npushKeyId="key-a";globalThis.h={calendarSubscriptions,changeSubscription,saveReminderResult,forgetRejectedSubscription,serializeSubscription,subscriptionsFor};',context);
 const h=context.h,u=endpoint,k1=keys,k2={...keys,auth:'new'};
 const local=()=>h.calendarSubscriptions.get(u);
 context.cloudCalendar=null;
 assert.equal(await h.changeSubscription(scope,u,true,k1),true);assert.equal(local().roomKey,scope);assert.equal(calls.length,0);
 await h.changeSubscription(scope,u,false);assert.equal(local(),undefined);assert.equal(calls.length,0);
 context.cloudCalendar=cloudCalendar;
 assert.equal(await h.changeSubscription(scope,u,true,k1),true);assert.equal(calls.length,1);
 assert.equal(await h.changeSubscription(scope,u,true,k1),true);assert.equal(calls.length,1,'already confirmed registration does not generate traffic');
 subscribe=async()=>{throw Error('lost registration ACK');};
 await assert.rejects(h.changeSubscription(scope,u,true,k2));assert.equal(local(),undefined,'uncertain same-owner credentials not left active');
 subscribe=async()=>true;await h.changeSubscription(scope,u,true,k1);
 subscribe=async()=>{throw Error('lost reassignment ACK');};
 await assert.rejects(h.changeSubscription(otherScope,u,true,k2));assert.equal(local(),undefined,'uncertain transfer cannot deliver old owner notifications');
 subscribe=async()=>true;await h.changeSubscription(otherScope,u,true,k2);const ownerEntry=local();
 assert.equal(await h.changeSubscription(scope,u,false),true);assert.equal(local(),ownerEntry,'foreign scoped unsubscribe cannot remove another local owner');
 unsubscribe=async()=>{throw Error('lost unsubscribe ACK');};
 await assert.rejects(h.changeSubscription(otherScope,u,false));assert.equal(local(),undefined,'uncertain actual opt-out stops local delivery');
 unsubscribe=async()=>true;const n=calls.length;assert.equal(await h.changeSubscription(otherScope,u,false),true);assert.equal(calls.length,n+1,'new explicit opt-out still verifies durable removal');
 await h.changeSubscription(scope,u,true,k1);const old=local();
 let release,entered;const gate=new Promise(r=>release=r),seen=new Promise(r=>entered=r);
 subscribe=async(_u,who)=>{if(who===otherScope){entered();await gate;throw Error('uncertain transfer');}return true;};
 const failing=h.changeSubscription(otherScope,u,true,k2);await seen;
 const newer=h.changeSubscription(scope,u,true,k2);release();await assert.rejects(failing);await newer;
 assert.equal(local().roomKey,scope);assert.notEqual(local(),old,'queued newer owner registration survives old failure');
 // No older callback can remove a newer successful local registration.
 const before=calls.length;await h.serializeSubscription(()=>h.forgetRejectedSubscription(u,old));assert.equal(calls.length,before);assert.ok(local());
 let sub=local();sub.pending.add('event-1');saveSent=async()=>{throw Error('SECRET_PRIVATE endpoint');};
 await h.saveReminderResult(u,sub,'event-1',201);
 assert.equal(local(),sub);assert.equal(sub.sent.has('event-1'),true);assert.equal(sub.pending.has('event-1'),false);
 assert.equal(calls.at(-1)[0],'sent');assert.equal(warn.length,1);assert(!warn[0].includes(endpoint)&&!warn[0].includes('SECRET_PRIVATE'));
 const sentCalls=calls.length;await new Promise(r=>setTimeout(r,0));assert.equal(calls.length,sentCalls,'no automatic replay of delivered marker');
 saveSent=async()=>false;sub.pending.add('event-2');await h.saveReminderResult(u,sub,'event-2',204);
 assert.equal(sub.sent.has('event-2'),true);assert.equal(local(),undefined,'definite stale durable scope no longer delivers');
 subscribe=async()=>true;await h.changeSubscription(scope,u,true,k1);sub=local();
 unsubscribe=async()=>{throw Error('uncertain rejected endpoint cleanup');};sub.pending.add('event-3');await h.saveReminderResult(u,sub,'event-3',410);
 assert.equal(local(),undefined);assert.equal(sub.pending.has('event-3'),false);
 subscribe=async()=>undefined;await assert.rejects(h.changeSubscription(scope,u,true,k1),/unconfirmed/);assert.equal(local(),undefined);
 assert.ok(events.length>=2);
});
