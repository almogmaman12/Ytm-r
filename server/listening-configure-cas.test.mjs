import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
import operations from './cloud-operations.js';
import listening from './listening-stats.js';
const {canonicalJson,migration,statements}=portable;
const scope='a'.repeat(64),other='b'.repeat(64),newScope='c'.repeat(64),missing='d'.repeat(64);
const settings={enabled:true,includeYoutube:true,allowPaired:true,retentionDays:90};
const initial=canonicalJson('{"enabled":true,"includeYoutube":true,"allowPaired":true,"retentionDays":90,"__proto__":{"safe":1},"future":{"wide":9223372036854775807,"includeYoutube":true},"arr":[{"includeYoutube":true}]}');
const external=canonicalJson(initial.replace('"wide":9223372036854775807','"wide":9223372036854775806').replace('"retentionDays":90','"retentionDays":30'));
const record=(room,data)=>statements('postgres','ytmr_listening_settings_v1').upsert({room,data});
const names={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'};
const history={room:scope,id:'67890123-4567-4234-8234-123456789abc',day:'2026-12-31',track:'synthetic',title:'Synthetic history',artist:'Fixture',site:'yt',video_id:'',duration:180,started:'1800000000000',ended:'1800000001000',listened:'1000',plays:0,short:1,art:''};
const song=position=>({title:'Test song',artist:'Synthetic',videoId:'abcdefghijk',duration:180,site:'ytm',playing:true,position,speed:1});
for(const [provider,raw] of [['postgres',true],['postgres',false],['d1',false],['turso',false]])test(provider+(raw?' raw':' named')+' exact listening configure, cache conflict and lost commit ACK',async t=>{
 let tx;
 if(provider==='postgres'){
   const db=new PGlite();t.after(()=>db.close());
   tx=f=>db.transaction(async tr=>f(async(sql,p=[])=> (await tr.query(sql,p)).rows));
   await tx(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);});
 }else{
   const db=new DatabaseSync(':memory:');t.after(()=>db.close());
   for(const {sql} of migration(undefined,provider))db.exec(sql);
   tx=async f=>{db.exec('BEGIN IMMEDIATE');try{const out=await f(async(sql,p=[])=>db.prepare(sql).all(...p));db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}};
 }
 const upsert=async (room,data)=>tx(async q=>{const s=statements(provider,'ytmr_listening_settings_v1').upsert({room,data});await q(s.sql,s.params);});
 const read=async room=>tx(async q=>{const s=statements(provider,'ytmr_listening_settings_v1').read({room});return (await q(s.sql,s.params))[0]?.data??null;});
 const historyRows=()=>tx(async q=>{const s=statements(provider,'ytmr_listening_sessions_v1').page(null,2);return q(s.sql,s.params);});
 await upsert(scope,initial);await upsert(other,initial);
 await tx(async q=>{const s=statements(provider,'ytmr_listening_sessions_v1').upsert(history);await q(s.sql,s.params);});
 const beforeHistory=await historyRows();
 let reads=0,writes=0,loseAck=false,malformed=false,badWrite=false;
 // Every adapter batch runs a real transaction. Lost ACK is injected only
 // after real COMMIT, never simulated by skipping the actual SQL.
 const run=async list=>{
   let changed=false,read=false;
   const result=await tx(async q=>{const rows=[];for(const {sql,params} of list){
    if(/^(INSERT INTO|UPDATE) ytmr_listening_settings_v1/.test(sql)){writes++;changed=true;}
    if(/^SELECT /i.test(sql)&&/ytmr_listening_settings_v1/i.test(sql)&&/WHERE/i.test(sql)){reads++;read=true;}
    rows.push(await q(sql,params));
   }return rows;});
   if(changed&&loseAck){loseAck=false;throw Error('synthetic lost commit ACK');}
   if(changed&&badWrite){badWrite=false;return [[{room:other,data:'{}'}]];}
   if(read&&malformed)return [[{room:scope}]];
   return result;
 };
 const named=operations.operations(names[provider],run);
 const query=raw?async(sql,params=[])=>{
   if(sql.startsWith('CREATE')||sql.startsWith('ALTER TABLE'))return [];
   return (await run([{sql,params}]))[0];
 }:null;
 const store=listening.createListeningStore(query,()=>1800000000000,raw?{}:{operations:named,schemaInitializer:async()=>{}});
 await store.init();
 assert.deepEqual(store.prefs(scope),settings);assert.equal(reads+writes,0,'initial settings already loaded');
 await assert.rejects(()=>store.request(scope,'configure',{settings:{...settings,allowPaired:false}},true),/private|Owner only/);assert.equal(reads+writes,0);
 await assert.rejects(()=>store.request(scope,'configure',{settings:{enabled:true}},false),/Invalid/);assert.equal(reads+writes,0);assert.deepEqual(store.prefs(scope),settings);
 const first={...settings,includeYoutube:false};
 assert.deepEqual((await store.request(scope,'configure',{settings:first})).settings,first);
 assert.equal(writes,1);assert.equal(reads,0);
 const firstRaw=canonicalJson(await read(scope));assert.match(firstRaw,/9223372036854775807/);assert.match(firstRaw,/"future":\{"includeYoutube":true/);assert.match(firstRaw,/"__proto__":\{"safe":1\}/);
 assert.deepEqual(JSON.parse(firstRaw).arr,[{includeYoutube:true}]);assert.equal(JSON.parse(firstRaw).includeYoutube,false);
 await upsert(scope,external);
 const attempt={...first,allowPaired:false};
 await assert.rejects(()=>store.request(scope,'configure',{settings:attempt}),/changed/);
 assert.equal(writes,2);assert.equal(reads,0,'no retry or readback on conflict');
 assert.equal(store.prefs(scope).enabled,false);assert.equal(store.prefs(scope).allowPaired,false);
 await assert.rejects(()=>store.request(scope,'settings',{},true),/private/);assert.equal(reads,0,'guest cannot refresh an uncertain owner cache');
 store.observe(scope,song(0));store.observe(scope,song(10),1800000010000);assert.equal(store.pendingCount(),0,'no newly observed data under uncertain consent');
 malformed=true;
 await assert.rejects(()=>store.request(scope,'configure',{settings:attempt}),/unconfirmed/);
 assert.equal(reads,1);assert.equal(writes,2,'malformed read cannot become absent insert');assert.equal(store.prefs(scope).enabled,false);
 malformed=false;
 const recovered={...attempt,retentionDays:30};
 assert.deepEqual((await store.request(scope,'configure',{settings:recovered})).settings,recovered);
 assert.equal(reads,2);assert.equal(writes,3,'one independent owner read and mutation');
 assert.match(canonicalJson(await read(scope)),/9223372036854775806/);
 loseAck=true;const afterLost={...recovered,enabled:false};
 await assert.rejects(()=>store.request(scope,'configure',{settings:afterLost}),/could not be confirmed/);
 assert.equal(writes,4);assert.equal(reads,2);assert.equal(store.prefs(scope).enabled,false);
 assert.equal(JSON.parse(await read(scope)).enabled,false,'write actually committed');
 const fetched=await store.request(scope,'settings',{});
 assert.deepEqual(fetched.settings,afterLost);assert.equal(reads,3);assert.equal(writes,4,'explicit read never replays');
 assert.deepEqual((await store.request(scope,'settings',{})).settings,afterLost);assert.equal(reads,3,'confirmed cache reused');
 // Observed absence first opt-in: exact conditional INSERT; a lost ACK
 // must never turn into unconditional insert/update, including new scope.
 loseAck=true;
 await assert.rejects(()=>store.request(newScope,'configure',{settings}),/could not be confirmed/);
 assert.equal(writes,5);assert.equal(reads,3);assert.equal(store.prefs(newScope).allowPaired,false);
 assert.deepEqual(JSON.parse(await read(newScope)),settings);
 assert.deepEqual((await store.request(newScope,'settings',{})).settings,settings);
 assert.equal(reads,4);assert.equal(writes,5);
 // Concurrent independent first insert after startup must conflict and not
 // overwrite any recently created settings.
 await upsert(missing,external);
 await assert.rejects(()=>store.request(missing,'configure',{settings}),/changed/);assert.equal(writes,6);assert.equal(reads,4);
 assert.equal(canonicalJson(await read(missing)),external);
 badWrite=true;
 await assert.rejects(()=>store.request(scope,'configure',{settings:recovered}),/could not be confirmed/);assert.equal(writes,7);assert.equal(reads,4);
 assert.equal(store.prefs(scope).allowPaired,false);assert.deepEqual((await store.request(scope,'settings',{})).settings,recovered);
 assert.equal(reads,5);assert.equal(writes,7);
 assert.equal(canonicalJson(await read(other)),initial);assert.deepEqual(await historyRows(),beforeHistory,'configuration never clears historical rows');
});
