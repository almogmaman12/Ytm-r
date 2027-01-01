import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import cloud from './cloud-operations.js';
import portable from './cloud-portable.js';
import serviceModule from './companion-backup.js';
const {operations,confirmCompanionBackupPut}=cloud,{migration}=portable,{createCompanionBackup}=serviceModule;
const inheritedRow=row=>Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:row}));
const code='fixture-pc-code',token='synthetic-backup-monotonic-room',otherToken='synthetic-backup-monotonic-foreign';
const room=crypto.createHash('sha256').update('companion-backup|'+token).digest('hex'),foreign=crypto.createHash('sha256').update('companion-backup|'+otherToken).digest('hex');
const envelope=Buffer.alloc(96,17).toString('base64'),newer=Buffer.alloc(96,31).toString('base64'),third=Buffer.alloc(96,41).toString('base64');
function signed(action,scope=token,value=envelope,extra={}){
 const body=JSON.stringify({action,token:scope,envelope:value,...extra}),time=String(Date.now()),nonce=crypto.randomBytes(16).toString('hex');
 const proof=crypto.createHmac('sha256',code).update('companion-backup|'+time+'|'+nonce+'|'+crypto.createHash('sha256').update(body).digest('hex')).digest('hex');
 return {method:'POST',body,headers:{'x-ytmr-time':time,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof}};
}
test('exact named backup put validates result cardinality, scope, opaque content and version without retry',async()=>{
 const value={room,envelope,updated:'9007199254740993'};
 assert.deepEqual(confirmCompanionBackupPut([value],value),[value]);assert.deepEqual(confirmCompanionBackupPut([],value),[]);
 for(const bad of [undefined,null,{},[],Array(1),[Array(1)],[inheritedRow(value)],inheritedRow([value]),[[Object.assign(Object.create({room:value.room}),{envelope:value.envelope,updated:value.updated,extra:true})]],[[value],[]],[[{...value,room:foreign}]],[[{...value,envelope:newer}]],[[{...value,updated:'9007199254740992'}]],[[{...value,updated:9007199254740992}]],[[value,value]],[[{...value,private:'unexpected'}]]]){
  let calls=0;const adapter=operations('Neon',async()=>{calls++;return bad;});
  await assert.rejects(adapter.putCompanionBackup(value),/unconfirmed/);assert.equal(calls,1);
 }
 let calls=0;const adapter=operations('Neon',async()=>{calls++;return [[value]];});
 await assert.rejects(adapter.putCompanionBackup({...value,updated:'-1'}),/Invalid backup timestamp/);assert.equal(calls,0);
 assert.deepEqual(await adapter.putCompanionBackup(value),[value]);assert.equal(calls,1);
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' actual authenticated backup cannot overwrite newer or different same-ms data after delayed/lost ACK',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode==='Cloudflare D1'?'d1':'turso'))db.exec(sql);
 else await db.exec('CREATE TABLE ytmr_companion_backup_v1(room text PRIMARY KEY,envelope text NOT NULL,updated bigint NOT NULL)');
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const write=sql=>/^INSERT INTO "?ytmr_companion_backup_v1"?\s*\(/i.test(sql);
 let writes=0,reads=0,delay=false,lose=false,entered,release;
 const gate=new Promise(r=>{entered=r;});const hold=new Promise(r=>{release=r;});
 async function beforeMutation(){
   writes++;
   if(delay){delay=false;entered();await hold;}
 }
 const raw=async(sql,p)=>{
   const writing=write(sql);
   if(writing){await beforeMutation();}else if(/^SELECT/i.test(sql))reads++;
   const result=await native(sql,p);
   if(writing&&lose){lose=false;throw Error('simulated lost ACK after commit');}
   return result;
 };
 const run=async batches=>{
   const writing=batches.some(x=>write(x.sql));if(writing)await beforeMutation();else if(batches.some(x=>/^SELECT/i.test(x.sql)))reads++;
   await db.exec('BEGIN');let rows;
   try{rows=[];for(const {sql,params} of batches)rows.push(await native(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
   if(writing&&lose){lose=false;throw Error('simulated lost ACK after commit');}
   return rows;
 };
 const named=mode==='raw'?null:operations(mode,run),base=Date.now();let clock=base;
 const service=createCompanionBackup(named?()=>{throw Error('Unexpected raw');}:raw,()=>code,()=>true,named,{now:()=>clock,...(named?{schemaInitializer:async()=>{}}:{})});
 await service.init();
 const server=http.createServer((req,res)=>void service.handle(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>server.close(r)));const url='http://127.0.0.1:'+server.address().port;
 const send=(...args)=>fetch(url,signed(...args));
 assert.equal((await send('put',otherToken,envelope)).status,200);
 const foreignRow=await native('SELECT room,envelope,CAST(updated AS TEXT) AS updated FROM ytmr_companion_backup_v1 WHERE room='+(sqlite?'?1':'$1'),[foreign]);
 // Authenticate old request and capture its relay-generated receive timestamp,
 // then delay native dispatch until a genuinely newer request has committed.
 delay=true;const pending=send('put',token,envelope);await gate;
 clock=base+1;
 const saved=await send('put',token,newer,{updated:'9223372036854775807'});
 assert.equal(saved.status,200);assert.deepEqual(await saved.json(),{updated:base+1},'body cannot substitute a future timestamp');
 release();const stale=await pending;assert.equal(stale.status,503);assert.ok(!(await stale.text()).includes(envelope));
 const sameDifferent=await send('put',token,third);assert.equal(sameDifferent.status,503,'same millisecond different exact envelope cannot overwrite');
 const sameExact=await send('put',token,newer);assert.equal(sameExact.status,200);assert.deepEqual(await sameExact.json(),{updated:base+1});
 const n=writes;
 // Actual committed mutation may lose its response; no service auto-query or
 // mutation replay, and the already-authenticated nonce cannot be reused.
 clock=base+2;lose=true;const lostRequest=signed('put',token,third);
 assert.equal((await fetch(url,lostRequest)).status,503);
 assert.equal(writes,n+1);assert.equal(reads,0);
 assert.equal((await fetch(url,lostRequest)).status,429);assert.equal(writes,n+1);
 const exactRetry=await send('put',token,third);assert.equal(exactRetry.status,200);assert.deepEqual(await exactRetry.json(),{updated:base+2});
 assert.equal(writes,n+2);assert.equal(reads,0);
 clock=base;assert.equal((await send('put',token,envelope)).status,503,'clock rollback cannot regress version');
 clock=base+3;const get=await send('get',token);assert.equal(get.status,200);assert.deepEqual(await get.json(),{envelope:third,updated:base+2});
 assert.equal((await send('delete',token)).status,200);
 assert.equal((await send('get',token)).status,404); // explicit delete unchanged
 const untouched=await native('SELECT room,envelope,CAST(updated AS TEXT) AS updated FROM ytmr_companion_backup_v1 WHERE room='+(sqlite?'?1':'$1'),[foreign]);
 assert.deepEqual(untouched.map(r=>({...r})),foreignRow.map(r=>({...r})));
});
