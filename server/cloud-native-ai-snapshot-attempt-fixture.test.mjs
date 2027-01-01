// Synthetic single-person local PostgreSQL/WASM only; fresh nonce-bound
// authorization fixture, no actual owner/Companion auth or production link.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import shares from './ai-shares.js';
import {createIsolatedAiScheduleSnapshotEffect} from './cloud-ai-schedule-snapshot-effect-fixture.mjs';
import {createNativeAiSnapshotAttemptFixture,nativeAiSnapshotAttemptFixtureMigration} from './cloud-native-ai-snapshot-attempt-fixture.mjs';
const {schemaVersion,canonicalJson,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),foreignScope='e'.repeat(64),fixtureTime=1800000000000;
const shareId='a'.repeat(32),foreignId='b'.repeat(32),revokedId='c'.repeat(32),emptyId='d'.repeat(32),corruptId='e'.repeat(32),wrongPersonId='1'.repeat(32),configVersion='f'.repeat(32),secret='1'.repeat(64),otherSecret='2'.repeat(64),operationId='12345678-1234-4234-8234-123456789abc',table='ytmr_ai_shares_v1',receipts='ytmr_private_config_v1';
const config=id=>({source:id,mode:'schedule',employee:'Synthetic Employee',aliases:{'קבלה':[],'טכנאי':[]},weeklyPrefix:'',retainRevisions:2,allowOffline:true,allowIcs:false,allowUnsaved:false,configVersion});
const shift=(date,start,end,role)=>({date,start,end,role});
const shifts=[shift('2027-01-13','17:00','01:00','טכנאי'),shift('2027-01-13','10:00','14:00','קבלה')];
const old=[shift('2027-01-11','10:00','18:00','קבלה')],older=[shift('2027-01-10','10:00','18:00','טכנאי')];
function revision(cfg,shifts,revision,at){const content=shares.snapshot(cfg,{schedule:{shifts}});return {checksum:sha(JSON.stringify(content)),revision,content,at};}
function row(id,room,hash,slot,cfg,history,synced){return canonicalRow(table,{id,room,secret_hash:hash,slot,config:JSON.stringify(cfg),history:JSON.stringify(history),synced,requests:'3',bytes:'5',full_requests:'2',change_requests:'1',last_access:'1650000000000',failures:'4',streak:2,saved_bytes:'9'});}
const cfg=config(shareId),history=[revision(cfg,old,5,fixtureTime-1000),revision(cfg,older,4,fixtureTime-2000)];
const source=row(shareId,scope,secret,0,cfg,history,String(fixtureTime-1000));
const foreign=row(foreignId,foreignScope,otherSecret,0,{mode:'document',source:foreignId},[{content:{paragraphs:[{id:'x',text:'Unrelated synthetic document'}]}}],String(fixtureTime-1000));
const revoked=canonicalRow(table,{id:revokedId,room:scope,secret_hash:null,slot:null,config:'{}',history:'[]',synced:null,requests:'0',bytes:'0',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:0,saved_bytes:'0'});
const empty=row(emptyId,scope,'3'.repeat(64),1,config(emptyId),[],null);
const corrupted=row(corruptId,scope,'4'.repeat(64),2,config(corruptId),[{...revision(config(corruptId),old,5,fixtureTime-1000),checksum:'0'.repeat(64)}],String(fixtureTime-1000));
const wrongContent={...revision(config(wrongPersonId),old,5,fixtureTime-1000).content,name:'Other Synthetic Employee'};
const wrongPerson=row(wrongPersonId,scope,'5'.repeat(64),3,config(wrongPersonId),[{checksum:sha(JSON.stringify(wrongContent)),revision:5,content:wrongContent,at:fixtureTime-1000}],String(fixtureTime-1000));
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const intent=(patch={})=>{const i={operationId,scope,owner,shareId,configVersion,expectedRevision:5,expectedShareDigest:sha(JSON.stringify(source)),shifts,at:fixtureTime,...patch};return {...i,digest:sha('isolated-ai-schedule-snapshot-v1\0'+JSON.stringify(i))};};

const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),cmp=([a],[b])=>a<b?-1:a>b?1:0;
const reservation='22345678-1234-4234-8234-123456789abc',a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);assert.doesNotMatch(JSON.stringify(r),/Synthetic Employee|Unrelated synthetic document|11111111111111111111111111111111/);return r;};
async function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-ai-snapshot-'));
 let pg=new PGlite(dir);const writes=[],challenges=[],nonces=new Set();
 t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text,params=typeof sql==='string'?p:sql.values;
  if(text.startsWith('UPDATE ytmr_ai_shares_v1 SET history='))writes.push({sql:text,params});
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const tx=fn=>ep.transaction(fn),snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await ep.init();await tx(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const row of [source,foreign,revoked,empty,corrupted,wrongPerson]){const x=statements('postgres',table).upsert(row);await q(x.sql,x.params);}
  await postgres.install(q,await postgres.schemaOf(q));await q(nativeAiSnapshotAttemptFixtureMigration);
 });
 const base=await tx(snap),guard=await tx(q=>postgres.guard(q));
 const effectConfig={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion},authorizedShareId:shareId,authorizedConfigVersion:configVersion,fixtureTime,key:Buffer.alloc(32,7)};
 const effect=createIsolatedAiScheduleSnapshotEffect(effectConfig),op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);
 const prior=await tx(q=>operations.operations('Neon',batch(q)).readShareSnapshot(scope,shareId));
 const contract='native-ai-schedule-snapshot-attempt-fixture-v1';
 const packed={...decision,data:{...decision.data,rows:[...decision.data.rows].sort(cmp).map(([n,m])=>[n,[...m].sort(cmp)])}};
 const binding={contract,version:1,type:'ai-schedule-snapshot',operationId,decisionDigest:sha(contract+'\0'+JSON.stringify(packed)),reservationId:reservation,
 epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,receiptDigest:sha(JSON.stringify(decision.effect.receipt)),
 bindingDigest:effect.bindingDigest,cipherDigest:sha(cipher),shareId,configVersion,expectedRevision:op.expectedRevision,expectedShareDigest:op.expectedShareDigest,at:fixtureTime};
 const control={accepted:true,allowed:true,denyCommit:false,replay:false,wrongScope:false,wrongVersion:false,reads:0,denyRead:false};
 const verifyAccepted=async request=>{assert.doesNotMatch(JSON.stringify(request),/Synthetic Employee|Unrelated synthetic document|11111111111111111111111111111111/);return{binding:request,verified:control.accepted&&eq(request,binding)};};
 const authorize=async challenge=>{
  assert.doesNotMatch(JSON.stringify(challenge),/Synthetic Employee|Unrelated synthetic document|11111111111111111111111111111111|"history"|"secret_hash"|"shifts"/);
  assert.match(challenge.nonce,/^[a-f0-9]{64}$/);assert.equal(nonces.has(challenge.nonce),false);nonces.add(challenge.nonce);
  assert.equal(challenge.expiresAt-challenge.issuedAt,5000);
  challenges.push(challenge);
  if(control.replay)return {verified:true,challenge:challenges[0]};
  if(control.wrongScope)return {verified:true,challenge:{...challenge,binding:{...challenge.binding,scope:foreignScope}}};
  if(control.wrongVersion)return {verified:true,challenge:{...challenge,binding:{...challenge.binding,configVersion:'8'.repeat(32)}}};
  return {challenge,verified:control.allowed&&eq(challenge.binding,binding)&&!(control.denyCommit&&challenge.phase==='commit')&&!(control.denyRead&&challenge.phase==='read'&&++control.reads>=2)};
 };
 const options={mode:'fixture',transaction:tx,effectConfig,base,operation:op,cipher,reservationId:reservation,verifyAccepted,authorize};
 const reopen=()=>createNativeAiSnapshotAttemptFixture(options);
 const confirmBase=async()=>{assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);};
 return {tx,snap,base,guard,effectConfig,effect,op,decision,cipher,prior,binding,control,options,reopen,confirmBase,writes,challenges,restart:async()=>{await pg.close();pg=new PGlite(dir);}};
}
test('isolated native personal schedule snapshot: exact encrypted prior, fresh owner challenge, rollback and lost ACK/reopen',async t=>{
 const env=await setup(t),{tx,snap,base,guard,effectConfig,effect,op,decision,cipher,prior,control,options,reopen,confirmBase,writes,challenges}=env;
 assert.throws(()=>createNativeAiSnapshotAttemptFixture({...options,mode:'hosted'}),/unqualified/);
 for(const bad of [intent({scope:foreignScope}),intent({owner:'8'.repeat(64)}),intent({shareId:foreignId,expectedShareDigest:sha(JSON.stringify(foreign))}),intent({configVersion:'8'.repeat(32)}),intent({expectedRevision:4}),intent({expectedShareDigest:'0'.repeat(64)}),intent({shifts:[{...shifts[0],employee:'Other employee'}]}),{...op,paragraphs:['Other employee']}])
  assert.throws(()=>createNativeAiSnapshotAttemptFixture({...options,operation:bad}));
 assert.throws(()=>createNativeAiSnapshotAttemptFixture({...options,effectConfig:{...effectConfig,key:Buffer.alloc(32,9)}}));
 const corrupt=Buffer.from(cipher,'base64');corrupt[corrupt.length-1]^=1;
 assert.throws(()=>createNativeAiSnapshotAttemptFixture({...options,cipher:corrupt.toString('base64')}));
 const first=reopen();assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 for(const bad of ['replay','wrongScope','wrongVersion']){control[bad]=true;await assert.rejects(first.claim(null,a),/fixture admission unavailable/);control[bad]=false;}
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_ai_attempt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_ai_attempt BEFORE INSERT ON fixture_ai_snapshot_native_attempt FOR EACH ROW EXECUTE FUNCTION fixture_skip_ai_attempt()');});
 await assert.rejects(first.claim(null,a),/attempt outcome unconfirmed/);
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_ai_attempt ON fixture_ai_snapshot_native_attempt');await q('DROP FUNCTION fixture_skip_ai_attempt()');});
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');await confirmBase();
 for(const patch of [{reservationId:'62345678-1234-4234-8234-123456789abc'},{cipher:effect.seal(base,op)}]){
  const different=createNativeAiSnapshotAttemptFixture({...options,...patch,verifyAccepted:async request=>({binding:request,verified:true}),authorize:async challenge=>({challenge,verified:true})});
  await assert.rejects(different.claim(null,c),/reservation conflict/);
 }
 await env.restart();
 const fresh=reopen();assert.equal(noAck(await fresh.read()).attemptId,a);
 assert.equal(noAck(await fresh.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.materialize(a)).status,'stale');
 control.accepted=false;await assert.rejects(fresh.read(),/acceptance unavailable/);control.accepted=true;
 control.denyRead=true;control.reads=0;await assert.rejects(fresh.read(),/fixture admission unavailable/);control.denyRead=false;
 control.allowed=false;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);control.allowed=true;
 await confirmBase();
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_ai_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_ai_snapshot BEFORE UPDATE ON ytmr_ai_shares_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_ai_snapshot()');});
 await assert.rejects(fresh.materialize(b),/snapshot write unconfirmed/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_ai_snapshot ON ytmr_ai_shares_v1');await q('DROP FUNCTION fixture_skip_ai_snapshot()');});
 control.denyCommit=true;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);control.denyCommit=false;
 await confirmBase();
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();
 const later=reopen();assert.equal(noAck(await later.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.materialize(b)).status,'stale');
 await later.materialize(c);await env.restart();
 const recovered=reopen(),read=noAck(await recovered.read());assert.equal(read.status,'committed_fixture');assert.equal(read.attemptId,c);
 const final=await tx(snap),after=await tx(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.deepEqual(final.rows,decision.data.rows);
 assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 const row=final.rows.get(table).get(JSON.stringify({id:shareId})).value,historyNow=JSON.parse(row.history);
 assert.equal(row.secret_hash,secret);assert.equal(row.config,source.config);assert.equal(historyNow.length,2);assert.equal(historyNow[0].revision,6);
 assert.deepEqual(historyNow[0],revision(cfg,shifts,6,fixtureTime));assert.deepEqual(historyNow[1],history[0]);assert.equal(historyNow[0].content.name,'Synthetic Employee');
 for(const other of [foreign,revoked,empty,corrupted,wrongPerson])assert.deepEqual(final.rows.get(table).get(JSON.stringify({id:other.id})).value,other);
 assert.equal(final.rows.get(receipts).size,1);assert.doesNotMatch(decision.effect.receipt.data,/Synthetic Employee|Unrelated synthetic document|11111111111111111111111111111111|"history"|"shifts"/);
 assert.equal(writes.length,4);
 for(const write of writes){
  assert.match(write.sql,/WHERE room=\$1::text AND id=\$2::text AND slot IS NOT NULL AND config->>'configVersion'=\$3::text/);
  assert.match(write.sql,/CAST\(history AS TEXT\)(?: COLLATE "C")?=\$6::text AND CAST\(config AS TEXT\)(?: COLLATE "C")?=\$7::text/);
  assert.deepEqual(write.params,[scope,shareId,configVersion,decision.effect.after.history,decision.effect.after.synced,prior.history,prior.config]);
 }
 const challengesBefore=challenges.length;
 for(const token of [a,b,c]){const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);}
 assert.ok(challenges.length>challengesBefore,'fresh auth even for readback');
 assert.deepEqual(await tx(q=>postgres.guard(q)),after);assert.equal((await tx(snap)).digest,final.digest);assert.equal(writes.length,4);
 const records=await tx(q=>q('SELECT attempts,committed FROM fixture_ai_snapshot_native_attempt WHERE op=$1',[operationId]));
 assert.deepEqual(records,[{attempts:JSON.stringify([a,b,c]),committed:true}]);
});
for(const change of ['revocation','replacement'])test('claimed AI snapshot never replays after share '+change,async t=>{
 const {tx,snap,guard,reopen,writes}=await setup(t),api=reopen();
 assert.equal(noAck(await api.claim(null,a)).status,'claimed_fixture');
 // A genuine separate owner mutation changes the synthetic share and
 // advances the native guard. No stale snapshot may resurrect it.
 await tx(async q=>{
  await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  if(change==='revocation')assert.equal(await operations.operations('Neon',batch(q)).revokeShare(scope,shareId),true);
  else await q('UPDATE ytmr_ai_shares_v1 SET config=$3::jsonb WHERE room=$1 AND id=$2',[scope,shareId,JSON.stringify({...cfg,configVersion:'8'.repeat(32)})]);
 });
 const revokedBase=await tx(snap),after=await tx(q=>postgres.guard(q));
 assert.notEqual(after.revision,guard.revision);
 await assert.rejects(api.materialize(a),/native base conflict/);
 await assert.rejects(reopen().read(),/native base conflict/);
 assert.equal((await tx(snap)).digest,revokedBase.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),after);
 const final=revokedBase.rows.get(table).get(JSON.stringify({id:shareId})).value;
 if(change==='revocation'){assert.equal(final.slot,null);assert.equal(final.secret_hash,null);assert.equal(final.history,'[]');}
 else{assert.equal(JSON.parse(final.config).configVersion,'8'.repeat(32));assert.equal(final.history,source.history);assert.equal(final.secret_hash,secret);}
 assert.equal(revokedBase.rows.get(receipts).size,0);assert.equal(writes.length,0);
});
