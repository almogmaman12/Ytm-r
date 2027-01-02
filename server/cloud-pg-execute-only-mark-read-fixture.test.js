'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {ddl,schema,owner,app,syntheticGrantInsert,markReadInvocation}=require('./cloud-pg-execute-only-mark-read-fixture');
const h=x=>c.createHash('sha256').update(x).digest('hex'),body=()=>c.randomBytes(50).toString('base64');
const q=(db,op)=>db.query(op.sql,op.params);
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 for(const sql of ddl)await db.exec(sql);
 const namespace=h('ns'),generation=h('generation'),authorityDigest=h('authority'),scope=h('scope'),headDigest=h('base');
 await db.query('INSERT INTO '+schema+'.guard VALUES (1,$1,$2,$3,\'active\',4,7,$4)',[namespace,generation,authorityDigest,headDigest]);
 await db.query('INSERT INTO '+schema+'.ytmr_ops_prefs_v1 VALUES($1,$2::jsonb)',[scope,JSON.stringify({readAt:10,cloud:{unknown:true},future:{arbitrary:[1,2]}})]);
 const cipher=body(),g={namespace,generation,authorityDigest,scope,headDigest,epoch:'4',revision:'7',operationId:c.randomUUID(),readAt:20,
  receiptHandle:h('first handle'),receiptDigest:h(cipher),nextHeadDigest:h('next'),expiresAt:Date.now()+28000};
 const issue=x=>q(db,syntheticGrantInsert(x));
 const invoke=(x,b)=>q(db,markReadInvocation(x,b));
 const asApp=()=>db.exec('SET ROLE '+app);
 const admin=()=>db.exec('RESET ROLE');
 const snapshot=async()=>{await admin();const guard=(await db.query('SELECT revision::text,head_digest FROM '+schema+'.guard')).rows;
  const prefs=(await db.query('SELECT scope,data FROM '+schema+'.ytmr_ops_prefs_v1 ORDER BY scope')).rows;
  const receipts=(await db.query('SELECT operation_id::text,handle,result_revision::text,result_head_digest FROM '+schema+'.receipt ORDER BY result_revision')).rows;
  return {guard,prefs,receipts};};
 return {db,g,cipher,issue,invoke,asApp,admin,snapshot};
}
test('actual local PostgreSQL ACL denies raw writes, schema CREATE, authority issuance, owner role; only fixed EXECUTE commits exact monotonic named effect and receipt',async t=>{
 const f=await fixture(t);await f.issue(f.g);await f.asApp();
 const {rows}=await f.db.query("SELECT current_user,session_user,has_schema_privilege(current_user,$1,'CREATE') AS can_create,has_table_privilege(current_user,$2,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') AS can_write,pg_has_role(current_user,$3,'MEMBER') AS owner_member",[schema,schema+'.ytmr_ops_prefs_v1',owner]);
 assert.deepEqual(rows,[{current_user:app,session_user:'postgres',can_create:false,can_write:false,owner_member:false}]);
 for(const sql of [
  'UPDATE '+schema+'.ytmr_ops_prefs_v1 SET data=\'{}\'',
  'DELETE FROM '+schema+'.ytmr_ops_prefs_v1',
  'INSERT INTO '+schema+'.ytmr_ops_prefs_v1 VALUES (\'x\',\'{}\')',
  'TRUNCATE '+schema+'.ytmr_ops_prefs_v1',
  'UPDATE '+schema+'.guard SET epoch=99',
  'DELETE FROM '+schema+'.synthetic_grant',
  'SELECT * FROM '+schema+'.synthetic_grant',
  'SELECT * FROM '+schema+'.receipt',
  'DELETE FROM '+schema+'.receipt',
  'CREATE TABLE '+schema+'.evil(id int)',
  'CREATE SCHEMA evil',
  'GRANT '+owner+' TO '+app,
  'ALTER TABLE '+schema+'.ytmr_ops_prefs_v1 OWNER TO '+app
 ]) await assert.rejects(f.db.exec(sql),/permission denied|must be owner|must have admin option|not permitted/i,sql);
 const r=(await f.invoke(f.g,f.cipher)).rows;
 assert.equal(r.length,1);assert.equal(r[0].status,'synthetic_native_materialized');assert.equal(r[0].revision,'8');
 const replay=(await f.invoke(f.g,f.cipher)).rows;assert.equal(replay[0].status,'synthetic_exact_historical_receipt');assert.equal(replay[0].result_digest,r[0].result_digest);
 const snap=await f.snapshot();assert.equal(snap.guard[0].revision,'8');assert.equal(snap.receipts.length,1);assert.deepEqual(snap.prefs[0].data,{readAt:20,cloud:{unknown:true},future:{arbitrary:[1,2]}});
 // PGlite cannot reset SET SESSION AUTHORIZATION reliably, so this
 // effective session-principal check is intentionally last.
 await f.db.exec('SET SESSION AUTHORIZATION '+app);
 assert.equal((await f.db.query('SELECT session_user')).rows[0].session_user,app);
 await assert.rejects(f.db.exec('SET ROLE '+owner),/permission denied/);
 await assert.rejects(f.db.exec('GRANT '+owner+' TO '+app),/permission denied|admin option/);
});
test('changed UUID/scope/time/floor/receipt/expiry or conflicting revision never changes data; newer legitimate read preserves greater prior and historical replay does not regress',async t=>{
 const f=await fixture(t);await f.issue(f.g);const before=await f.snapshot();await f.asApp();
 for(const patch of [{operationId:c.randomUUID()},{scope:h('other')},{readAt:21},{epoch:'5'},{revision:'6'},{headDigest:h('wrong')},{nextHeadDigest:h('other next')},{authorityDigest:h('other')},{expiresAt:Date.now()-1}]){
  await assert.rejects(f.invoke({...f.g,...patch},f.cipher));
 }
 const bad=body();await assert.rejects(f.invoke({...f.g,receiptDigest:h(bad)},bad));
 assert.deepEqual(await f.snapshot(),before);
 await f.asApp();await f.invoke(f.g,f.cipher);await f.admin();
 const nextCipher=body(),second={...f.g,operationId:c.randomUUID(),revision:'8',headDigest:f.g.nextHeadDigest,nextHeadDigest:h('third'),readAt:5,receiptHandle:h('second'),receiptDigest:h(nextCipher)};
 await f.issue(second);await f.asApp();await f.invoke(second,nextCipher);
 const after=await f.snapshot();assert.equal(after.guard[0].revision,'9');assert.equal(after.prefs[0].data.readAt,20);assert.equal(after.receipts.length,2);
 await f.asApp();assert.equal((await f.invoke(f.g,f.cipher)).rows[0].status,'synthetic_exact_historical_receipt');assert.deepEqual(await f.snapshot(),after);
});
test('duplicate receipt handle, malformed predecessor and suppressed row count roll back application effect and guard atomically',async t=>{
 const f=await fixture(t);await f.issue(f.g);await f.asApp();await f.invoke(f.g,f.cipher);
 const original=await f.snapshot(),nextCipher=body(),second={...f.g,operationId:c.randomUUID(),revision:'8',headDigest:f.g.nextHeadDigest,nextHeadDigest:h('third'),readAt:30,receiptDigest:h(nextCipher)};
 await f.issue(second);await f.asApp();await assert.rejects(f.invoke(second,nextCipher));assert.deepEqual(await f.snapshot(),original);
 const third={...second,operationId:c.randomUUID(),receiptHandle:h('unique')};await f.issue(third);
 await f.db.query('UPDATE '+schema+'.ytmr_ops_prefs_v1 SET data=$1::jsonb',[JSON.stringify({readAt:'malformed'})]);const bad=await f.snapshot();await f.asApp();
 await assert.rejects(f.invoke(third,nextCipher));assert.deepEqual(await f.snapshot(),bad);
 await f.db.query('UPDATE '+schema+'.ytmr_ops_prefs_v1 SET data=$1::jsonb',[JSON.stringify({readAt:20})]);
 await f.db.exec('CREATE FUNCTION '+schema+".suppress() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$; CREATE TRIGGER suppress BEFORE INSERT OR UPDATE ON "+schema+'.ytmr_ops_prefs_v1 FOR EACH ROW EXECUTE FUNCTION '+schema+'.suppress()');
 const suppressed=await f.snapshot();await f.asApp();await assert.rejects(f.invoke(third,nextCipher));assert.deepEqual(await f.snapshot(),suppressed);
});
