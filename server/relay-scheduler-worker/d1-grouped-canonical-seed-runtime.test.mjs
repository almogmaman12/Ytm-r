import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {prepareFullGroupedHostedArtifact} from './d1-fixed-grouped-hosted-bundle.mjs';
import {makeGroupedSyntheticOutput} from './d1-fixed-grouped-artifact-preflight.mjs';
import {sqliteV3FixtureSchema} from '../cloud-sqlite-v3-fixture.mjs';
import {d1V3RequestCanonical,d1V3ResponseCanonical,d1V3IsolatedPrimitives as p} from '../cloud-d1-v3-fixture-worker.mjs';
import {fullGroupedHostedPath as PATH} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
const h=x=>x.repeat(64),hash=x=>createHash('sha256').update(x).digest('hex');
const roleIds={D1_V3_APP_DB:'11111111-1111-4111-8111-111111111111',D1_V3_CONTROL_DB:'22222222-2222-4222-8222-222222222222',D1_V3_AUTHORITY_DB:'33333333-3333-4333-8333-333333333333'};
test('exact one-line grouped artifact survives dashboard LF-to-space seed; actual Workerd phase-zero native signed receipt and exact schema',async()=>{
 const namespace=h('1'),generation=h('2'),reviewDigest=h('3'),sourceProofDigest=h('4'),key=h('5'),startAt=Date.now()-1000,endAt=startAt+1200000;
 const pin={sourceSha:'a'.repeat(40),runId:'123',namespace,generation,reviewDigest,startAt,endAt},proof={sourceSha:pin.sourceSha,sourceProofDigest};
 const artifact=await prepareFullGroupedHostedArtifact({...pin,sourceProofDigest});
 const out=makeGroupedSyntheticOutput(artifact,pin,proof),plan=artifact.plan,d=artifact.descriptor;
 assert.equal(d.schemaProfile,'d1-grouped-one-line-exact-v1');
 const original=sqliteV3FixtureSchema('d1',{generationBound:true}).filter(x=>x.sql.startsWith('CREATE ')).map(x=>x.sql);
 const canonical=sqliteV3FixtureSchema('d1',{generationBound:true,oneLineDDL:true}).filter(x=>x.sql.startsWith('CREATE ')).map(x=>x.sql);
 assert.equal(original.length,83);assert.equal(canonical.length,83);assert.equal(original.filter(x=>x.includes('\n')).length,56);assert.throws(()=>sqliteV3FixtureSchema('turso',{generationBound:true,oneLineDDL:true}));assert(canonical.every(x=>!/[\r\n]/.test(x)));
 assert.deepEqual(canonical,original.map(x=>x.replaceAll('\n',' '))); // transformations restricted to generated DDL only
 const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:namespace,D1_V3_GENERATION:generation,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:d.worker,D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_FULL_GROUP_PLAN:plan.planDigest};
 const exactGuard=p.singleScanSchemaGuard(canonical),oldGuard=p.singleScanSchemaGuard(original);
 const app=new DatabaseSync(':memory:');
 try{
  for(const role of ['app','control','authority']){
   const text=out.files[role+'.sql'];assert.equal(text.trimEnd().split('\n').length,artifact.setup[role].length);
   assert.equal(out.manifest.setupFileDigests[role+'.sql'],hash(text));
   assert.equal(out.manifest.setupChunkManifest[role].map(x=>out.files['role-chunks/'+x.file]).join(''),text);
  }
  app.exec(out.files['app.sql'].replaceAll('\n',' ')); // dashboard exact transform: no changes inside CREATE statements
  assert.equal(app.prepare('SELECT '+exactGuard+' AS valid').get().valid,1);
  assert.equal(app.prepare('SELECT '+oldGuard+' AS valid').get().valid,0); // never whitespace-normalize returned schema
  const trigger=app.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger' LIMIT 1").get();
  app.exec('DROP TRIGGER "'+trigger.name+'"');app.exec(trigger.sql.replace(' BEFORE ','  BEFORE '));
  assert.equal(app.prepare('SELECT '+exactGuard+' AS valid').get().valid,0); // distinct actual stored whitespace remains rejected
  app.exec('DROP TRIGGER "'+trigger.name+'"');app.exec(trigger.sql.replace('portable writer fenced','synthetic altered semantics'));
  assert.equal(app.prepare('SELECT '+exactGuard+' AS valid').get().valid,0);
  app.exec('DROP TRIGGER "'+trigger.name+'"');app.exec(trigger.sql);
  assert.equal(app.prepare('SELECT '+exactGuard+' AS valid').get().valid,1);
 }finally{app.close();}
 const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-grouped-one-line-seed',modules:true,script:artifact.script,compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],d1Databases:roleIds,bindings:env,telemetry:{enabled:false}}));
 try{
  for(const role of ['app','control','authority']){
   const db=await mf.getD1Database('D1_V3_'+role.toUpperCase()+'_DB');
   // Local D1 exec receives exact normalized console bytes; never use a
   // remote endpoint or reinterpret SQL returned by the native database.
   const flat=out.files[role+'.sql'].replaceAll('\n',' ');
   const result=await db.exec(flat);assert(result.count>0);
  }
  const nativeApp=await mf.getD1Database('D1_V3_APP_DB');
  const observed=await nativeApp.prepare('SELECT '+exactGuard+' AS valid').all();assert.equal(observed.results[0].valid,1);
  const mismatch=await nativeApp.prepare('SELECT '+oldGuard+' AS valid').all();assert.equal(mismatch.results[0].valid,0);
  const nonce=h('6'),stamp=String(Date.now()),body=JSON.stringify({version:3,op:'fixedFullGroup',planDigest:plan.planDigest,ordinal:0,predecessor:h('0'),budgetDigest:h('7'),maxRowsRead:96000,maxRowsWritten:2048,initialStorageUpperBytes:1000000,setupStorageBytes:10000000,maxStorageGrowthBytes:10000000});
  const sig=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3RequestCanonical(d.worker,namespace,generation,stamp,nonce,hash(body),PATH)).digest('hex');
  const response=await mf.dispatchFetch('https://synthetic.invalid'+PATH,{method:'POST',headers:{'content-type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':sig},body});
  assert.equal(response.status,200);
  const raw=await response.text(),expected=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3ResponseCanonical(d.worker,namespace,generation,nonce,hash(raw),PATH)).digest('hex');
  assert.equal(response.headers.get('x-ytmr-response-signature'),expected);
  const receipt=JSON.parse(raw).result;assert.equal(receipt.ordinal,0);assert.equal(receipt.phase,'inspect-standby');assert.equal(receipt.proof.revision,'10');assert.equal(receipt.productionEligible,false);const nativeMeter=JSON.parse(raw).nativeMeter;assert(nativeMeter.rowsRead>0&&nativeMeter.rowsWritten>0);assert(nativeMeter.rowsRead>receipt.nativeMeterPrefix.rowsRead);assert.equal(nativeMeter.nativeBatches,receipt.nativeMeterPrefix.nativeBatches+1);console.log(JSON.stringify({localWorkerdOnly:true,hostedBillingProven:false,nativeMeter}));
  const control=await mf.getD1Database('D1_V3_CONTROL_DB'),state=await control.prepare('SELECT next,pending,predecessor FROM v3_fixture_full_group_state').first();
  assert.equal(state.next,1);assert.equal(state.pending,null);assert.equal(state.predecessor,receipt.digest);
 }finally{await mf.dispose();}
});

import {createFullGroupedHostedWorker} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
test('all 31 exact grouped phases against actual LOCAL Workerd D1 bindings record full native metadata under conditional caps', {timeout:120000},async()=>{
 const namespace=h('a'),generation=h('b'),reviewDigest=h('c'),sourceProofDigest=h('d'),key=h('e'),startAt=1798801560000,endAt=startAt+1200000;
 const artifact=await prepareFullGroupedHostedArtifact({namespace,generation,reviewDigest,sourceProofDigest,startAt,endAt}),{plan,claim,descriptor:d}=artifact;
 const out=makeGroupedSyntheticOutput(artifact,{sourceSha:'a'.repeat(40),runId:'124',namespace,generation,reviewDigest,startAt,endAt},{sourceSha:'a'.repeat(40),sourceProofDigest});
 const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-grouped-meter-local-only',modules:true,script:'export default {fetch(){return new Response("local only")}}',compatibilityDate:'2026-12-25',d1Databases:roleIds,telemetry:{enabled:false}}));
 const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:namespace,D1_V3_GENERATION:generation,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:d.worker,D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_FULL_GROUP_PLAN:plan.planDigest};
 const caps={budgetDigest:h('f'),maxRowsRead:96000,maxRowsWritten:2048,initialStorageUpperBytes:1000000,setupStorageBytes:10000000,maxStorageGrowthBytes:10000000};
 let at=startAt,prior=h('0'),worker=createFullGroupedHostedWorker(plan,claim,{clock:()=>at});
 const counts=[];
 try{
  for(const role of ['app','control','authority']){
   const name='D1_V3_'+role.toUpperCase()+'_DB',db=await mf.getD1Database(name);env[name]=db;
   await db.exec(out.files[role+'.sql'].replaceAll('\n',' '));
  }
  for(const phase of plan.phases){
   const nonce=hash('local-meter-'+phase.ordinal),stamp=String(at),body=JSON.stringify({version:3,op:'fixedFullGroup',planDigest:plan.planDigest,ordinal:phase.ordinal,predecessor:prior,...caps});
   const sig=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3RequestCanonical(d.worker,namespace,generation,stamp,nonce,hash(body),PATH)).digest('hex');
   const r=await worker.fetch(new Request('https://synthetic.invalid'+PATH,{method:'POST',headers:{'content-type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':sig},body}),env);
   assert.equal(r.status,200,'local native phase '+phase.ordinal+' '+phase.id);
   const raw=await r.text(),expected=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3ResponseCanonical(d.worker,namespace,generation,nonce,hash(raw),PATH)).digest('hex');assert.equal(r.headers.get('x-ytmr-response-signature'),expected);
   const receipt=JSON.parse(raw),meter=receipt.nativeMeter;assert.equal(receipt.result.ordinal,phase.ordinal);
   assert.equal(meter.nativeBatches,receipt.result.nativeMeterPrefix.nativeBatches+1);
   assert(meter.rowsRead<=caps.maxRowsRead&&meter.rowsWritten<=caps.maxRowsWritten);
   counts.push({ordinal:phase.ordinal,batches:meter.nativeBatches,statements:meter.statements,rowsRead:meter.rowsRead,rowsWritten:meter.rowsWritten,chargedRowsRead:meter.chargedRowsRead,chargedRowsWritten:meter.chargedRowsWritten,observedAttemptCount:meter.observedAttemptCount,attemptsUnknownStatements:meter.attemptsUnknownStatements,sizeAfterUnknownStatements:meter.sizeAfterUnknownStatements,sizeAfterMaxByRole:meter.sizeAfterMaxByRole});
   prior=receipt.result.digest;
   if(phase.ordinal===2){
    const authority=env.D1_V3_AUTHORITY_DB;const stmt=authority.withSession('first-primary').prepare(artifact.activation.sql).bind(...artifact.activation.params);
    const result=await stmt.run();assert.equal(result.meta.changes,1);
   }
   at+=10000;
   if(phase.ordinal===4)worker=createFullGroupedHostedWorker(plan,claim,{clock:()=>at});
  }
  assert.equal(counts.length,31);
  console.log(JSON.stringify({localWorkerdOnly:true,hostedBillingProven:false,phases:counts,totalRowsRead:counts.reduce((n,x)=>n+x.rowsRead,0),totalRowsWritten:counts.reduce((n,x)=>n+x.rowsWritten,0),maxRowsRead:Math.max(...counts.map(x=>x.rowsRead)),maxRowsWritten:Math.max(...counts.map(x=>x.rowsWritten))}));
 }finally{await mf.dispose();}
});
