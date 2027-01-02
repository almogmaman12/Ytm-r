import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import entry,{singleD1QualificationBindings,singleD1AuthorityBindings} from './single-d1-qualification-worker.mjs';
import authEntry from './single-d1-qualification-authority-worker.mjs';
import {buildSingleD1QualificationArtifacts} from './single-d1-qualification-artifacts.mjs';
import {fictionalDoAuthority} from './native-do-isolated-qualification-fixture.mjs';
import {singleD1SeedCheckpoint,singleD1FixedNamedBatch,validateSingleD1Plan,singleD1Coverage} from '../cloud-single-d1-qualification-core.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const h=x=>sha('fixture:'+x);
async function plan(){
 const identity=h('qualification'),scope=sha(JSON.stringify(['single-d1-fictional-room-v1',identity]));
 const fixture=fictionalDoAuthority(identity),checkpoint=singleD1SeedCheckpoint(scope),active=structuredClone(fixture.active);
 active.owner='Cloudflare D1';active.checkpoint=checkpoint;active.legacy.checkpoint=checkpoint;active.retirement.checkpoint=checkpoint;
 active.retirement.floors.Neon.checkpointDigest=checkpoint.digest;active.retirement.floors.Supabase.checkpointDigest=checkpoint.digest;
 active.transfer.target='Cloudflare D1';active.transfer.checkpoint=checkpoint;
 const authorityRaw=JSON.stringify(active),at=1800000000000;
 return {p:{version:1,kind:'single-d1-native-qualified-fixture-v1',sourceSha:'a'.repeat(40),qualificationId:identity,accountDigest:h('account'),
 workerName:'ytmr-d1-qualification-abcdefgh',authorityWorkerName:'ytmr-d1-authority-abcdefgh',origin:'https://ytmr-d1-qualification-abcdefgh.synthetic.workers.dev',
 databaseId:'12345678-1234-4234-8234-123456789abc',excludedDatabaseIds:['22345678-1234-4234-8234-123456789abc','32345678-1234-4234-8234-123456789abc'],
 bindingName:'D1_SINGLE_APP',doObjectId:h('object'),doSeedDigest:h('seed'),authorityPinDigest:h('authority pin'),appPinDigest:h('app pin'),slotConfigDigest:h('slot'),
 authorityRaw,authorityDigest:sha(authorityRaw),generation:fixture.generation,scope,operationId:'42345678-1234-4234-8234-123456789abc',issuedAt:at-1000,expiresAt:at+100000,
 namedBatch:await singleD1FixedNamedBatch(scope),quota:{observedAt:at-2000,periodEnd:at+200000,freePlan:true,remainingReads:200000,remainingWrites:10000,
 remainingStorageBytes:2097152,remainingWorkerRequests:100,remainingDoRequests:100,remainingDoReads:400000,remainingDoWrites:10000}},at};
}
test('exact synthetic one-DB plan; no false 18/68/9 qualification',async()=>{
 const {p,at}=await plan(),raw=JSON.stringify(p);assert.equal((await validateSingleD1Plan(raw,sha(raw),at)).databaseId,p.databaseId);
 assert.equal(singleD1Coverage().schemaTables,18);assert.equal(singleD1Coverage().manifestOperations,68);assert.equal(singleD1Coverage().manifestServices,9);
 assert.deepEqual(singleD1Coverage().actualMethods,['setListeningSettings']);assert.equal(singleD1Coverage().all68Operations,false);assert.equal(singleD1Coverage().actualServiceEntrypoint,false);
 for(const change of [x=>x.excludedDatabaseIds.push(x.databaseId),x=>x.namedBatch.name='savePreferences',x=>x.quota.freePlan=false,x=>x.quota.remainingWrites=1,x=>x.scope=h('wrong'),x=>x.authorityWorkerName=x.workerName,x=>x.expiresAt=at]){
  const c=structuredClone(p);change(c);const r=JSON.stringify(c);await assert.rejects(validateSingleD1Plan(r,sha(r),at));
 }
 await assert.rejects(validateSingleD1Plan(raw,h('wrong'),at));
});
test('default closed and authority-only Worker has no D1 binding',async()=>{
 assert.equal(singleD1QualificationBindings.filter(x=>x.includes('D1_SINGLE_APP')).length,1);
 assert.ok(!singleD1AuthorityBindings.includes('D1_SINGLE_APP')&&!singleD1AuthorityBindings.includes('SINGLE_D1_SLOT_CONFIG'));
 const r=new Request('https://ytmr-d1-qualification-abcdefgh.synthetic.workers.dev/qualification/single-d1/v1/materialize',{method:'POST',body:'{}'});
 assert.equal((await entry.fetch(r,{})).status,404);assert.equal(authEntry.fetch(r,{}).status,404);
});
test('both local deployable artifacts package with pinned bundler',async()=>{
 const r=await buildSingleD1QualificationArtifacts();assert.match(r.app.digest,/^[a-f0-9]{64}$/);assert.match(r.authority.digest,/^[a-f0-9]{64}$/);
 assert.notEqual(r.app.digest,r.authority.digest);assert.equal(r.productionEligible,false);
 assert.ok(r.app.script.includes('D1_SINGLE_APP'));assert.ok(r.authority.script.includes('SingleD1QualificationAuthority'));
});
