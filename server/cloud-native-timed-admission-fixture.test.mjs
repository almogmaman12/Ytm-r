import test from 'node:test';import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';import {DatabaseSync} from 'node:sqlite';
import {createNativeTimedAdmissionFixture,nativeTimedFixtureClock} from './cloud-native-timed-admission-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),pair=generateKeyPairSync('ed25519'),publicKey=pair.publicKey.export({format:'pem',type:'spki'}),fingerprint=sha(pair.publicKey.export({format:'der',type:'spki'}));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const status=r=>{for(const k of ['commitTimeFenceVerified','applicationAck','authorityGranted','productionEligible'])assert.equal(r[k],false);return r.status;};
const signLease=(owner,start,end)=>{const lease={version:1,kind:'isolated-native-timed-admission',leaseId:sha('lease:'+owner),owner,epoch:'9007199254740993',notBefore:start,expiresAt:end,uncertaintyMs:10,operationBoundMs:100,operationId:sha('operation:'+owner),payloadDigest:sha('synthetic payload')};const body=JSON.stringify(lease);return{lease,envelope:{body,signature:sign(null,Buffer.from(body),pair.privateKey).toString('base64url')}};};
const operation=l=>({operationId:l.operationId,payloadDigest:l.payloadDigest,owner:l.owner,epoch:l.epoch});
function engine(t,provider){const pg=provider==='postgres',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 const readClock=async q=>Number((await q('SELECT CAST('+nativeTimedFixtureClock(provider)+' AS TEXT) AS ms',[]))[0].ms);
 const transaction=async fn=>{if(pg)return db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows));db.exec('BEGIN IMMEDIATE');try{const out=await fn(async(sql,params)=>params.length?db.prepare(sql).all(Object.fromEntries(params.map((v,i)=>[String(i+1),v]))):db.prepare(sql).all());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}};
 const physical=batch=>transaction(async q=>{const rows=[];for(const {sql,params} of batch)rows.push(await q(sql,params));return rows;});
 return{transaction,physical,dbTime:()=>transaction(readClock),readClock};}
for(const [provider,owner] of [['postgres','Neon'],['postgres','Supabase'],['d1','Cloudflare D1'],['turso','Turso']])test(owner+' native clock admission, lost ACK, exact readback, no retry/grant',async t=>{
 const e=engine(t,provider),now=await e.dbTime(),{lease,envelope}=signLease(owner,now-100,now+7000);let calls=0,dispatches=0,drop=true;
 const runAtomic=async batch=>{calls++;const rows=await e.physical(batch);if(batch.length===1&&/^WITH clock AS MATERIALIZED/.test(batch[0].sql)){dispatches++;if(drop){drop=false;throw Error('synthetic lost statement ACK');}}return rows;};
 const opts={mode:'fixture',provider,runAtomic,envelope,publicKey,fingerprint};await assert.rejects(createNativeTimedAdmissionFixture({...opts,envelope:{...envelope,body:envelope.body+' '},initialize:true}),/unconfirmed/);assert.equal(calls,0);
 const first=await createNativeTimedAdmissionFixture({...opts,initialize:true});await assert.rejects(first.admit(operation(lease)),/lost statement ACK/);assert.equal(dispatches,1);
 const fresh=await createNativeTimedAdmissionFixture(opts);const observed=await fresh.readback();assert.equal(status(observed),'statement_admission_observed_fixture');assert(Number(observed.observedAt)+lease.uncertaintyMs+lease.operationBoundMs<lease.expiresAt);
 assert.equal(status(await first.admit(operation(lease))),'fresh_explicit_fixture_required');assert.equal(status(await fresh.admit(operation(lease))),'fresh_explicit_fixture_required');assert.equal(dispatches,1);
});
for(const provider of ['postgres','d1','turso'])test(provider+' native clock denies expired lease despite valid signed proof',async t=>{
 const e=engine(t,provider),now=await e.dbTime(),{lease,envelope}=signLease(provider==='postgres'?'Neon':provider==='d1'?'Cloudflare D1':'Turso',now-2000,now-1000);
 const api=await createNativeTimedAdmissionFixture({mode:'fixture',provider,runAtomic:e.physical,envelope,publicKey,fingerprint,initialize:true});assert.equal(status(await api.admit(operation(lease))),'native_window_or_lease_denied_fixture');assert.equal(status(await api.readback()),'no_admission_receipt_fixture');
});
test('real PostgreSQL statement can be admitted before expiry yet commit afterward; never claims commit-time fencing',async t=>{
 const provider='postgres',e=engine(t,provider),now=await e.dbTime(),{lease,envelope}=signLease('Neon',now-100,now+2500);let observedBeforeCommit,commitObserved;
 const runAtomic=async batch=>{
  if(batch.length!==1||!/^WITH clock AS MATERIALIZED/.test(batch[0].sql))return e.physical(batch);
  const rows=await e.transaction(async q=>{const out=[await q(batch[0].sql,batch[0].params)];assert.equal(out[0].length,1);observedBeforeCommit=Number(out[0][0].observed_ms);const deadline=performance.now()+6000;while(await e.readClock(q)<lease.expiresAt+10){if(performance.now()>deadline)throw Error('native clock deadline');await sleep(25);}return out;});
  commitObserved=await e.dbTime();return rows;
 };
 const api=await createNativeTimedAdmissionFixture({mode:'fixture',provider,runAtomic,envelope,publicKey,fingerprint,initialize:true});const result=await api.admit(operation(lease));assert.equal(status(result),'statement_admission_observed_fixture');assert(observedBeforeCommit<lease.expiresAt);assert(commitObserved>=lease.expiresAt);assert.equal(status(await api.readback()),'statement_admission_observed_fixture');
});
