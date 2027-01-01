'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite'),{randomUUID}=require('node:crypto');
const {createListeningStore}=require('./listening-stats'),{createBatchOps,listeningPruneSQL}=require('./cloud-batch-ops'),{migration}=require('./cloud-portable');
const dayMS=86400000;
const valid=retentionDays=>({enabled:false,includeYoutube:false,allowPaired:false,retentionDays});
const shiftDay=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*dayMS).toISOString().slice(0,10);
test('automatic listening retention permits only complete exact numeric supported preferences and UTC dates',()=>{
 const pg=listeningPruneSQL('postgres'),sqlite=listeningPruneSQL('d1');
 assert.match(pg,/AT TIME ZONE 'UTC'/);assert.doesNotMatch(pg,/CURRENT_DATE|::int|retentionDays'\)::/);
 for(const field of ['enabled','includeYoutube','allowPaired','retentionDays']){assert(pg.includes(field));assert(sqlite.includes(field));}
 assert.match(sqlite,/json_valid/);assert.match(sqlite,/date\('now'/);
 assert.throws(()=>listeningPruneSQL('unknown'));
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' automatic retention skips malformed settings and preserves UTC boundary',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const native=async(sql,params=[])=>sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows;
 if(!sqlite){await createListeningStore(native).init();await db.exec("SET TIME ZONE 'Pacific/Kiritimati'");}
 const today=(await native(sqlite?"SELECT date('now') AS day":"SELECT CAST((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS TEXT) AS day"))[0].day;
 let deletes=0;
 const raw=async(sql,params=[])=>{if(sql.startsWith('DELETE FROM ytmr_listening_sessions_v1 AS s'))deletes++;return native(sql,params);};
 const adapter=createBatchOps(sqlite?mode:'postgres',async batch=>{await db.exec('BEGIN');try{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));await db.exec('COMMIT');return out;}catch(e){await db.exec('ROLLBACK');throw e;}});
 let i=0;
 const settingsSQL='INSERT INTO ytmr_listening_settings_v1(room,data) VALUES ('+(sqlite?'?1,?2':'$1,$2::jsonb')+')';
 const seed=async(data,days)=>{
  const room=(++i).toString(16).padStart(64,'0');await native(settingsSQL,[room,JSON.stringify(data)]);
  await adapter.upsertListening(days.map(day=>({room,id:randomUUID(),day,track:'synthetic',title:'Synthetic',artist:'Synthetic',site:'ytm',video_id:'',art:'',duration:180,started:String(Date.parse(day+'T00:00:00Z')),ended:String(Date.parse(day+'T00:00:01Z')),listened:'1000',plays:0,short:0})));
  return {room,days};
 };
 const expected=[],untouched=[];
 for(const retention of [30,90,365]){
  const {room,days}=await seed({...valid(retention),future:{unknown:true}},[shiftDay(today,-retention),shiftDay(today,-retention+1),today]);
  expected.push({room,days:days.slice(1)});
 }
 for(const data of [valid(0),valid(1),valid(29),valid(366),valid('30'),valid('99999999999999999999'),valid(999999999999999999999),valid(null),{...valid(30),enabled:'false'},{allowPaired:false,includeYoutube:false,retentionDays:30},{...valid(30),allowPaired:0},{...valid(30),includeYoutube:null},[valid(30)]]){
  untouched.push(await seed(data,[shiftDay(today,-400),today]));
 }
 const noSetting=(++i).toString(16).padStart(64,'0');const day=shiftDay(today,-400);
 await adapter.upsertListening([{room:noSetting,id:randomUUID(),day,track:'private',title:'Private',artist:'Synthetic',site:'ytm',video_id:'',art:'',duration:180,started:String(Date.parse(day+'T00:00:00Z')),ended:String(Date.parse(day+'T00:00:01Z')),listened:'1000',plays:0,short:0}]);
 untouched.push({room:noSetting,days:[day]});
 if(mode==='legacy'){const store=createListeningStore(raw,()=>Date.parse(today+'T12:00:00Z'));await store.prune();}
 else await adapter.pruneListening();
 assert.equal(deletes,1);
 const mark=sqlite?'?1':'$1';
 for(const row of [...expected,...untouched]){
  const got=(await native('SELECT CAST(day AS TEXT) AS day FROM ytmr_listening_sessions_v1 WHERE room='+mark+' ORDER BY day',[row.room])).map(r=>r.day);
  assert.deepEqual(got,row.days,'only complete supported numeric retention can delete old UTC day rows');
 }
});
