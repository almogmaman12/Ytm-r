'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {canonicalJson}=require('./cloud-portable');
const {HOT_PREFIX}=require('./cloud-native-receipt-archive-codec');
const {prepareReceiptHistory}=require('./cloud-native-receipt-history-candidate');
const {createLegacyNativeReceiptArchiveStagePlan,isLegacyNativeReceiptArchiveStagePlan}=require('./cloud-native-receipt-archive-stage-plan');
const h=x=>crypto.createHash('sha256').update(x).digest('hex'),key=crypto.randomBytes(32),archiveKey=crypto.randomBytes(32),namespace=h('isolated namespace'),at=1800000000000;
const checkpoint={owner:'Supabase',resourceDigest:h('isolated resource'),authorityDigest:h('source sealed witness'),epoch:'9',revision:'32',digest:h('source native checkpoint')};
function receipt(base){
 const id=crypto.randomUUID(),name=HOT_PREFIX+id,body={version:1,scope:h('room'),provider:'Supabase',epoch:'9',baseRevision:base,effectRevision:String(BigInt(base)+2n),createdAt:at,
  kind:'legacy-native-alert-mark-read',operationId:id,readAt:at,appliedReadAt:at,priorDigest:null,effectDigest:h('effect')};
 const m=crypto.hkdfSync('sha256',key,'ytmr-native-alert-receipt-v1','legacy-native-receipts',32),iv=crypto.randomBytes(12);
 const c=crypto.createCipheriv('aes-256-gcm',m,iv);c.setAAD(Buffer.from(name));
 return {name,raw:canonicalJson(JSON.stringify({version:1,ciphertext:Buffer.concat([iv,c.update(JSON.stringify(body)),c.final(),c.getAuthTag()]).toString('base64')}))};
}
test('local actual PG trigger: immutable segment-only stage CAS preserves every hot UUID and advances revision exactly once; no authority or publication',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const originals=[receipt('28'),receipt('30')].sort((a,b)=>a.name<b.name?-1:1),unrelated=receipt('24');
 const candidate=prepareReceiptHistory({receiptKey:key.toString('hex'),archiveKey,namespace,checkpoint,entries:originals});
 const create=c=>createLegacyNativeReceiptArchiveStagePlan({candidate:c,receiptKey:key.toString('hex'),archiveKey,namespace});
 const plan=create(candidate);
 assert.equal(isLegacyNativeReceiptArchiveStagePlan(plan),true);assert.equal(isLegacyNativeReceiptArchiveStagePlan({...plan}),false);
 assert.equal(plan.expectedActivation.epoch,'10');assert.equal(plan.expectedActivation.resultRevision,'33');
 assert.equal(plan.expectedActivation.requiresCrossEpochAuthorityProof,true);
 assert.equal(plan.publicationAuthorized,false);assert.equal(plan.pruneAllowed,false);assert.equal(plan.applicationAck,false);assert.equal(plan.sourceMembershipVerified,false);
 assert.throws(()=>create({...candidate,evidence:candidate.evidence.slice(1)}));
 assert.throws(()=>create({...candidate,publicationAuthorized:true}));
 await db.exec("CREATE TABLE ytmr_writer_guard(id int PRIMARY KEY,epoch bigint NOT NULL,phase text NOT NULL,revision bigint NOT NULL,digest text NOT NULL);CREATE TABLE ytmr_private_config_v1(name text PRIMARY KEY,data jsonb NOT NULL)");
 await db.query("INSERT INTO ytmr_writer_guard VALUES(1,10,'active',32,$1)",[checkpoint.digest]);
 for(const r of [...originals,unrelated])await db.query('INSERT INTO ytmr_private_config_v1 VALUES($1,$2::jsonb)',[r.name,r.raw]);
 await db.exec(`CREATE OR REPLACE FUNCTION ytmr_guard_write() RETURNS trigger LANGUAGE plpgsql
  SET search_path=public,pg_catalog AS $guard$
  BEGIN
   IF EXISTS (SELECT FROM ytmr_writer_guard WHERE id=1 AND phase='copying') THEN RETURN NULL; END IF;
   UPDATE ytmr_writer_guard SET revision=revision+1,digest=''
    WHERE id=1 AND phase='active' AND epoch::text=current_setting('ytmr.writer_epoch',true);
   IF NOT FOUND THEN RAISE EXCEPTION 'fenced' USING ERRCODE='P0001'; END IF;
   RETURN NULL;
  END $guard$;
  CREATE TRIGGER ytmr_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ytmr_private_config_v1 FOR EACH STATEMENT EXECUTE FUNCTION ytmr_guard_write();`);
 const snapshot=async()=>{
  const rows=(await db.query('SELECT name,data::text AS raw FROM ytmr_private_config_v1 ORDER BY name COLLATE "C"')).rows;
  const guard=(await db.query('SELECT epoch::text,revision::text,phase,digest FROM ytmr_writer_guard')).rows;
  return {rows,guard};
 };
 const before=await snapshot();
 const executeLocal=async mode=>db.transaction(async tx=>{
  const run=async op=>(await tx.query(op.sql,op.params)).rows;
  await tx.query("SELECT set_config('ytmr.writer_epoch',$1,true)",['10']);
  assert.equal(plan.verifyPreflight(await run(plan.preflight)),true);
  // Synthetic adversarial mutation between preflight and INSERT must not
  // commit the segment or the guard's unconditional statement-trigger bump.
  if(mode==='conflict')await tx.query('UPDATE ytmr_private_config_v1 SET data=$1::jsonb WHERE name=$2',['{}',originals[0].name]);
  if(mode==='segment-conflict')await tx.query('INSERT INTO ytmr_private_config_v1 VALUES($1,$2::jsonb)',[plan.segmentName,candidate.segment.raw]);
  assert.equal(plan.verifyInsert(await run(plan.insert)),true);
  assert.equal(plan.verifyPostflight(await run(plan.postflight)),true);
 });
 for(const mode of ['conflict','segment-conflict']){
  await assert.rejects(executeLocal(mode));assert.deepEqual(await snapshot(),before);
 }
 await db.transaction(async tx=>{
  await tx.query("UPDATE ytmr_writer_guard SET revision=33 WHERE id=1");
  assert.throws(()=>plan.verifyPreflight([]));
  const observed=(await tx.query(plan.preflight.sql,plan.preflight.params)).rows;
  assert.throws(()=>plan.verifyPreflight(observed));
  await tx.query("UPDATE ytmr_writer_guard SET revision=32 WHERE id=1");
 });
 assert.deepEqual(await snapshot(),before);
 await executeLocal('valid');
 const after=await snapshot();
 assert.deepEqual(after.rows.filter(r=>r.name!==plan.segmentName),before.rows);
 assert.equal(after.rows.length,before.rows.length+1);
 assert.equal(canonicalJson(after.rows.find(r=>r.name===plan.segmentName).raw),candidate.segment.raw);
 assert.deepEqual(after.guard,[{epoch:'10',revision:'33',phase:'active',digest:''}]);
 // A second attempt cannot be interpreted as idempotent stage permission.
 await assert.rejects(executeLocal('valid'));assert.deepEqual(await snapshot(),after);
});
