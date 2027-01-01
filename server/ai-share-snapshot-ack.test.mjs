// Local disposable SQL engines and injected result faults only. No provider I/O.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import shares from './ai-shares.js';
import app from './cloud-app-ops.js';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
const {createAiShares}=shares,{createAppOps,canonicalShareHistoryParts,confirmShareSnapshotResult}=app,{migration,canonicalJson}=portable;
const room='a'.repeat(64),foreign='b'.repeat(64),cfgV='c'.repeat(32),id='d'.repeat(32);
const asText=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
const exactInput={configVersion:cfgV,history:'[{"revision":1,"checksum":"fixture","wide":9223372036854775807}]',synced:'9007199254740993',expectedConfig:'{"configVersion":"'+cfgV+'"}',expectedHistory:'[]'};
const exactRow={id,room,slot:'0',synced:exactInput.synced,streak:'0',config_version:cfgV,history_matches:'1',config_matches:'1',latest:'{"revision":1,"checksum":"fixture","wide":9223372036854775807}'};
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('compact snapshot proof requires exact result shape, flags, identity, latest JSON and one adapter batch',async()=>{
 assert.equal(confirmShareSnapshotResult([exactRow],room,id,exactInput),true);
 assert.equal(confirmShareSnapshotResult([],room,id,exactInput),false);
 assert.equal(confirmShareSnapshotResult([{...exactRow,latest:null}],room,id,{...exactInput,history:'[]'}),true);
 const raw='[{"a":[1,{"b":"x,]\\\""}],"wide":9223372036854775807},false,null,"x,y"]';
 assert.deepEqual(canonicalShareHistoryParts(raw),[canonicalJson('{"a":[1,{"b":"x,]\\\""}],"wide":9223372036854775807}'),'false','null','"x,y"']);
 const malformed=[undefined,null,{},Array(1),inherited(exactRow),[null],[{}],[exactRow,exactRow],
  ...[{id:'e'.repeat(32)},{room:foreign},{slot:null},{slot:'01'},{synced:'9007199254740992'},{streak:'1'},{config_version:'e'.repeat(32)},
  {history_matches:'0'},{history_matches:true},{history_matches:1},{config_matches:'0'},{config_matches:'true'},{latest:null},
  {latest:'{"revision":2,"checksum":"fixture","wide":9223372036854775807}'},
  {latest:'{"revision":1,"checksum":"wrong","wide":9223372036854775807}'},
  {latest:'{"revision":1,"checksum":"fixture","wide":9223372036854775806}'},{extra:'unexpected'}].map(x=>([{...exactRow,...x}]))];
 for(const rows of malformed)assert.throws(()=>confirmShareSnapshotResult(rows,room,id,exactInput),/unconfirmed/);
 for(const result of [undefined,null,{},[],Array(1),inherited([exactRow]),[[exactRow],[]],...malformed.map(x=>[x])]){
  let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return result;});await assert.rejects(ops.saveShareSnapshotIfCurrent(room,id,exactInput),/unconfirmed/);assert.equal(calls,1);
 }
 const valid=createAppOps('postgres',async()=>[[exactRow]]);assert.equal(await valid.saveShareSnapshotIfCurrent(room,id,exactInput),true);
 const noRows=createAppOps('postgres',async()=>[[]]);assert.equal(await noRows.saveShareSnapshotIfCurrent(room,id,exactInput),false);
});
test('named snapshot source accepts only a dense exact scoped active row or definitive absence',async()=>{
 const row={id,room,slot:'0',config:'{}',history:'[]'};
 const invalid=[undefined,null,{},[],Array(1),inherited([row]),[[row],[]],[Array(1)],[inherited(row)],[[row,row]],[[Object.create(row)]],[[false]],[[{...row,id:'e'.repeat(32)}]],[[{...row,room:foreign}]],[[{...row,slot:null}]],[[{...row,history:{}}]]];
 for(const result of invalid){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return result;});await assert.rejects(ops.readShareForSync(room,id,cfgV),/unconfirmed/);assert.equal(calls,1);}
 const valid=createAppOps('postgres',async()=>[[row]]);assert.equal(await valid.readShareForSync(room,id,cfgV),row);
 const empty=createAppOps('postgres',async()=>[[]]);assert.equal(await empty.readShareForSync(room,id,cfgV),null);
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' publish return proof, owner races and no lost ACK replay',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const native=async(sql,params=[])=>sqlite?db.prepare(sql).all(...params):asText((await db.query(sql,params)).rows);
 let writes=0,afterSnapshot=null,beforeSnapshot=null,afterRead=null,afterNamed=null,proofBytes=0;
 const isWrite=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET history=');
 async function intercept(sql,params){
  if(isWrite(sql)){writes++;if(beforeSnapshot){const fn=beforeSnapshot;beforeSnapshot=null;await fn();}}
  const rows=await native(sql,params);
  if(mode==='legacy'&&sql.startsWith('SELECT id,room,CAST(slot AS TEXT) AS slot')&&afterRead){const fn=afterRead;afterRead=null;return fn(rows);}
  if(isWrite(sql)){proofBytes=Buffer.byteLength(JSON.stringify(rows));if(afterSnapshot&&mode==='legacy'){const fn=afterSnapshot;afterSnapshot=null;return fn(rows);}}
  return rows;
 }
 const run=async batch=>{
  // Hook owner actions between completed SQL transactions, not while another
  // transaction is open on this single local connection.
  if(batch.some(x=>isWrite(x.sql))&&beforeSnapshot){const fn=beforeSnapshot;beforeSnapshot=null;await fn();}
  await db.exec('BEGIN');
  let out;
  try{out=[];for(const {sql,params} of batch)out.push(await intercept(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
  if(batch.some(x=>isWrite(x.sql))&&afterSnapshot){const fn=afterSnapshot;afterSnapshot=null;out=[await fn(out[0])];}
  return out;
 };
 const named=mode==='legacy'?null:createAppOps(mode,run);
 const operations=named?{...named,readShareForSync:async(...args)=>{const r=await named.readShareForSync(...args);if(afterRead){const fn=afterRead;afterRead=null;return (await fn([r]))[0];}return r;},
   saveShareSnapshotIfCurrent:async(...args)=>{const r=await named.saveShareSnapshotIfCurrent(...args);if(afterNamed){const fn=afterNamed;afterNamed=null;return fn(r);}return r;}}:null;
 let now=1800000000000,sequence=0;
 const api=createAiShares(mode==='legacy'?intercept:()=>{throw Error('Raw route');},{operations,now:()=>++now,isOnline:()=>true,
  ...(mode==='legacy'?{}:{schemaInitializer:async()=>{if(!sqlite)for(const {sql} of recovery.postgresRecoveryMigration())await native(sql);}})});
 await api.init();
 const make=async(scope=room,retainRevisions=8)=>api.manage(scope,{action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,retainRevisions,consent:true});
 const publish=(share,paragraphs=['Synthetic paragraph'],scope=room)=>api.sync(scope,{action:'publish',id:share.id,configVersion:share.configVersion,paragraphs});
 const read=async share=>{const mark=sqlite?'?1':'$1';return (await native('SELECT CAST(history AS TEXT) AS history FROM ytmr_ai_shares_v1 WHERE id='+mark,[share.id]))[0]?.history;};
 const latest=async share=>JSON.parse(await read(share))[0];
 const {share,url}=await make(),unrelated=(await make()).share;
 const orig=await publish(share,['Initial synthetic content']);assert.equal(orig.revision,1);
 const get=async()=>{const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=body;}};await api.handle({method:'GET',url,headers:{},socket:{remoteAddress:'127.0.0.1'}},res);return res;};
 const wrongRead=[{id:'f'.repeat(32)},{room:foreign},{slot:null},{config:'{"configVersion":"wrong"}'}];
 for(const patch of wrongRead){afterRead=rows=>[{...rows[0],...patch}];const count=writes;await assert.rejects(publish(share,['Forbidden stale projection']),{status:503});assert.equal(writes,count);}
 for(const fault of [rows=>[Object.create(rows[0])],()=>[false],...(mode==='legacy'?[rows=>inherited(rows[0]),()=>Array(1)]:[])]){
  afterRead=fault;const count=writes;await assert.rejects(publish(share,['Malformed selected source']),{status:503});assert.equal(writes,count);
 }
 const faults=[
  rows=>[{...rows[0],id:'f'.repeat(32)}],rows=>[{...rows[0],room:foreign}],rows=>[{...rows[0],slot:null}],
  rows=>[{...rows[0],history_matches:'0'}],rows=>[{...rows[0],history_matches:true}],
  rows=>[{...rows[0],config_matches:'0'}],rows=>[{...rows[0],synced:'1'}],rows=>[{...rows[0],streak:'1'}],
  rows=>[{...rows[0],config_version:'f'.repeat(32)}],rows=>[{...rows[0],latest:'{}'}],
  rows=>[{...rows[0],latest:JSON.stringify({...JSON.parse(rows[0].latest),revision:999999})}],
  rows=>[{...rows[0],latest:JSON.stringify({...JSON.parse(rows[0].latest),checksum:'0'.repeat(64)})}],
  rows=>[{...rows[0],latest:JSON.stringify({...JSON.parse(rows[0].latest),content:{paragraphs:[]}})}],
  rows=>[rows[0],rows[0]],rows=>inherited(rows[0]),()=>Array(1),()=>[{}],()=>undefined,
 ];
 let rev=1;
 for(const fault of faults){afterSnapshot=fault;const count=writes;
  await assert.rejects(publish(share,['Synthetic mutation '+(++rev)]),{status:503});assert.equal(writes,count+1);
  assert.equal((await latest(share)).revision,rev,'real commit happened; no extra dispatch');
 }
 if(named){afterNamed=()=>({ok:true});const count=writes;await assert.rejects(publish(share,['Nonboolean adapter result']),{status:503});assert.equal(writes,count+1);rev++;}
 afterSnapshot=()=>{throw Error('PRIVATE provider response secret');};
 const count=writes;await assert.rejects(publish(share,['Lost acknowledgement']),e=>e.status===503&&!e.message.includes('PRIVATE'));assert.equal(writes,count+1);rev++;
 assert.equal((await latest(share)).revision,rev);
 assert.equal((await publish(share,['Lost acknowledgement'])).revision,rev,'new independent request keeps exact revision');
 // The actual body returned to AI contains the newest committed publication.
 assert.equal((await get()).status,200);
 // Concurrent owner mutation on the same share after commit cannot report
 // a still-current snapshot acknowledgement; unrelated shares stay normal.
 afterSnapshot=async rows=>{await api.manage(room,{action:'rotate',id:unrelated.id});return rows;};
 assert.equal((await publish(share,['Unrelated owner operation'])).revision,++rev);
 afterSnapshot=async rows=>{await api.manage(room,{action:'rotate',id:share.id});return rows;};
 await assert.rejects(publish(share,['Same share rotated']),{status:409});rev++;assert.equal((await latest(share)).revision,rev);
 const beforeRevoke=(await make()).share;
 beforeSnapshot=async()=>{await api.manage(room,{action:'revoke',id:beforeRevoke.id});};
 const before=writes;await assert.rejects(publish(beforeRevoke,['Revoked before SQL']),{status:409});assert.equal(writes,before+1);assert.equal(await read(beforeRevoke),'[]');
 const afterRevoke=(await make()).share;
 afterSnapshot=async rows=>{await api.manage(room,{action:'revoke',id:afterRevoke.id});return rows;};
 await assert.rejects(publish(afterRevoke,['Revoked after commit']),{status:409});assert.equal(await read(afterRevoke),'[]');
 // Verify retained history from an independent prior version can preserve
 // wide non-schema JSON fields and no large whole-history response is returned.
 if(!sqlite){
  // JSONB equality treats numeric scale changes as equal; the native text
  // predecessor is nevertheless a distinct observed value and must conflict.
  const scaled=(await make()).share;
  await native("UPDATE ytmr_ai_shares_v1 SET config=jsonb_set(config,'{futureScale}','1.0'::jsonb) WHERE id=$1",[scaled.id]);
  const oldConfig=(await native('SELECT CAST(config AS TEXT) AS config FROM ytmr_ai_shares_v1 WHERE id=$1',[scaled.id]))[0].config;
  beforeSnapshot=async()=>{await native("UPDATE ytmr_ai_shares_v1 SET config=jsonb_set(config,'{futureScale}','1.00'::jsonb) WHERE id=$1",[scaled.id]);};
  const count=writes;await assert.rejects(publish(scaled,['Stale lexical predecessor']),{status:409});assert.equal(writes,count+1);assert.equal(await read(scaled),'[]');
  const newConfig=(await native('SELECT CAST(config AS TEXT) AS config FROM ytmr_ai_shares_v1 WHERE id=$1',[scaled.id]))[0].config;
  assert.notEqual(newConfig,oldConfig);assert.equal(canonicalJson(newConfig),canonicalJson(oldConfig));
 }
 const large=(await make()).share;
 for(let i=0;i<8;i++)await publish(large,Array.from({length:5},(_,j)=>String(i)+String(j)+'x'.repeat(10900)));
 const raw=await read(large);assert.ok(Buffer.byteLength(raw)>400000);assert.ok(proofBytes<70000,'compact proof returns newest snapshot only');
 const parts=canonicalShareHistoryParts(raw);assert.equal(parts.length,8);
 parts[0]=parts[0].replace(/^\{/,'{"futureWide":9223372036854775807,');
 const mark=sqlite?'?1':'$1',val=sqlite?'?2':'$2::jsonb';
 await native('UPDATE ytmr_ai_shares_v1 SET history='+val+' WHERE id='+mark,[large.id,'['+parts.join(',')+']']);
 await publish(large,['Future unknown preservation']);const retained=await read(large);
 assert.match(retained,/9223372036854775807/);assert.equal(canonicalShareHistoryParts(retained).length,8);
});
