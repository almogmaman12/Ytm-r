'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite'),{randomUUID}=require('node:crypto');
const {createListeningStore}=require('./listening-stats'),{createBatchOps,listeningClearSQL,confirmListeningClear}=require('./cloud-batch-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),at=Date.parse('2026-12-04T12:00:00Z');
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
const wait=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};};
test('listening clear compact proof requires exact scope/count or atomic absence',async()=>{
 const pg={room,expected:'2',deleted:'2',scoped:'1'},sq={room,cleared:'1'};
 assert.equal(confirmListeningClear('postgres',[pg],room),true);assert.equal(confirmListeningClear('d1',[sq],room),true);
 for(const rows of [undefined,null,{},[],Array(1),inherited(pg),[Object.create(pg)],[pg,pg],[{...pg,room:foreign}],[{...pg,deleted:'1'}],[{...pg,expected:'-1',deleted:'-1'}],[{...pg,expected:'01',deleted:'01'}],[{...pg,scoped:'0'}],[{...pg,id:'private'}]])assert.throws(()=>confirmListeningClear('postgres',rows,room),/unconfirmed/);
 for(const bad of [undefined,[],Array(2),[[],inherited(sq)],[[],[{...sq,room:foreign}]],[[],[{...sq,cleared:'0'}]],[[{unexpected:'row'}],[sq]]]){let calls=0;const ops=createBatchOps('d1',async()=>{calls++;return bad;});await assert.rejects(ops.clearListening(room),/unconfirmed/);assert.equal(calls,1);}
 assert.match(listeningClearSQL('postgres'),/RETURNING room\)/);assert.doesNotMatch(listeningClearSQL('postgres'),/RETURNING \*|RETURNING title/);
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' listening history clear verifies compact scoped deletion, lost ACK and concurrent new playback',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows;
 let after=null,before=null,clears=0,clock=at,bytes=0;
 const deleteSQL=sql=>sql.startsWith('WITH removed AS (DELETE FROM ytmr_listening_sessions_v1')||sql.startsWith('DELETE FROM ytmr_listening_sessions_v1 WHERE room=');
 const proof=sql=>sql.includes(' AS cleared')||sql.startsWith('WITH removed AS (DELETE FROM ytmr_listening_sessions_v1');
 async function raw(sql,params){if(deleteSQL(sql)){clears++;if(before){const f=before;before=null;await f();}}const rows=await native(sql,params);if(proof(sql)){bytes=Buffer.byteLength(JSON.stringify(rows));if(after){const f=after;after=null;return f(rows);}}return rows;}
 const adapter=createBatchOps(sqlite?mode:'postgres',async batch=>{await db.exec('BEGIN');try{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));await db.exec('COMMIT');return out;}catch(e){await db.exec('ROLLBACK');throw e;}});
 // Existing public store contract is the complete named operations object.
 const operations=mode==='legacy'?null:require('./cloud-operations').operations({postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'}[mode],async batch=>{
  await db.exec('BEGIN');try{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));await db.exec('COMMIT');return out;}catch(e){await db.exec('ROLLBACK');throw e;}
 });
 // Inject transport faults after a true commit, not within named transaction.
 let outerFault=null;
 const wrapped=operations?{...operations,clearListening:async scope=>{const result=await operations.clearListening(scope);if(outerFault){const f=outerFault;outerFault=null;return f(result);}return result;}}:null;
 if(mode==='postgres')await createListeningStore(native).init();
 const store=createListeningStore(raw,()=>clock,{operations:wrapped,...(sqlite?{schemaInitializer:async()=>{}}:{})});await store.init();
 const sample=(scope,title)=>({room:scope,id:randomUUID(),day:'2026-12-04',track:title,title,artist:'Synthetic',site:'ytm',video_id:'',art:'',duration:180,started:String(at),ended:String(at+1000),listened:'1000',plays:0,short:0});
 const mark=sqlite?'?1':'$1',titles=async scope=>(await native('SELECT title FROM ytmr_listening_sessions_v1 WHERE room='+mark+' ORDER BY title',[scope])).map(r=>r.title);
 await adapter.upsertListening([sample(room,'Old'),sample(room,'Old2'),sample(foreign,'Foreign')]);
 const n=clears;await assert.rejects(store.request(room,'clear',{confirm:false}),/Confirmation/);assert.equal(clears,n);
 if(sqlite)await db.exec("CREATE TRIGGER suppress_listening_delete BEFORE DELETE ON ytmr_listening_sessions_v1 WHEN OLD.room='"+room+"' BEGIN SELECT RAISE(IGNORE); END;");
 else await db.exec("CREATE FUNCTION suppress_listening_delete() RETURNS TRIGGER LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'; CREATE TRIGGER suppress_listening_delete BEFORE DELETE ON ytmr_listening_sessions_v1 FOR EACH ROW EXECUTE FUNCTION suppress_listening_delete();");
 await assert.rejects(store.request(room,'clear',{confirm:true}),/could not be confirmed/);assert.deepEqual(await titles(room),['Old','Old2']);
 if(sqlite)await db.exec('DROP TRIGGER suppress_listening_delete');else await db.exec('DROP TRIGGER suppress_listening_delete ON ytmr_listening_sessions_v1; DROP FUNCTION suppress_listening_delete()');
 if(operations)outerFault=()=>{throw Error('lost ACK');};else after=()=>{throw Error('lost ACK');};
 const m=clears;await assert.rejects(store.request(room,'clear',{confirm:true}),/could not be confirmed/);assert.deepEqual(await titles(room),[]);await store.flush();assert.equal(clears,m+1);
 assert.equal((await store.request(room,'clear',{confirm:true})).cleared,true);assert.equal(clears,m+2);assert(bytes<512,'clear proof is bounded and contains no song records');
 await store.request(room,'configure',{settings:{enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0}});
 const song=(title,position)=>({title,artist:'Synthetic',videoId:title==='Old song'?'abcdefghijk':'lmnopqrstuv',duration:180,site:'ytm',playing:true,position,speed:1});
 store.observe(room,song('Old song',0),clock);store.observe(room,song('Old song',10),clock+10000);assert(store.pendingCount()>0);
 const entered=wait(),resume=wait();before=async()=>{entered.resolve();await resume.promise;};
 const pending=store.request(room,'clear',{confirm:true});await entered.promise;
 clock+=20000;store.observe(room,song('New song',0),clock);store.observe(room,song('New song',10),clock+10000);
 resume.resolve();assert.equal((await pending).cleared,true);await store.flush();
 assert.deepEqual(await titles(room),['New song']);assert.deepEqual(await titles(foreign),['Foreign']);
});
