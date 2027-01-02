import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto';
import {fictionalDoAuthority} from './native-do-isolated-qualification-fixture.mjs';
import {singleD1SeedCheckpoint,validateSingleD1Plan} from '../cloud-single-d1-qualification-core.mjs';
import {singleD1PublicAuthorityFixture,buildSingleD1SyntheticRecipe} from './single-d1-qualification-recipe.mjs';
const h=v=>createHash('sha256').update(v).digest('hex'),raw=JSON.stringify;
const scopeFor=id=>h(raw(['single-d1-fictional-room-v1',id]));
// Independent reproduction of the former exact fixture recipe, retained only
// in this regression test. Every public native wire byte must remain stable.
function legacyProjection(id,scope){
 const f=fictionalDoAuthority(id),cp=singleD1SeedCheckpoint(scope),retired=structuredClone(f.retired);
 retired.checkpoint=cp;retired.legacy.checkpoint=cp;retired.retirement.checkpoint=cp;
 for(const n of ['Neon','Supabase'])retired.retirement.floors[n].checkpointDigest=cp.digest;
 const pending={...retired,index:'2',phase:'pending',epoch:'21',owner:'Cloudflare D1',transfer:{...f.active.transfer,target:'Cloudflare D1',checkpoint:cp}},active={...pending,index:'3',phase:'active'};
 const ptr=x=>({index:x.index,epoch:x.epoch,digest:h(raw(x)),raw:raw(x)});
 const j=(sequence,committed,proposal=null)=>raw({version:1,namespace:f.namespace,sequence:String(sequence),phase:proposal?'pending':'committed',committed:ptr(committed),proposal:proposal?ptr(proposal):null});
 const initial=[j(1,retired),j(2,retired,pending),j(3,pending),j(4,pending,active),j(5,active)];
 return {namespace:f.namespace,generation:f.generation,deploymentDigest:f.deploymentDigest,cp,retired,active,initial,genesisDigest:h(initial[0]),ownerResources:f.ownerResources};
}
test('public D1 fixture preserves exact previous record order, native digest, journal chain and resource identities',()=>{
 for(const id of [h('synthetic run 1'),h('synthetic run 2'),h('synthetic run 3')]){
  const scope=scopeFor(id),expected=legacyProjection(id,scope),actual=singleD1PublicAuthorityFixture(id,scope);
  assert.equal(raw(actual),raw(expected));
  assert.equal(actual.genesisDigest,h(actual.initial[0]));
  assert.equal(actual.active.owner,'Cloudflare D1');
  assert.throws(()=>singleD1PublicAuthorityFixture(id,h('wrong scope')));
 }
 assert.throws(()=>singleD1PublicAuthorityFixture('0'.repeat(64),scopeFor('0'.repeat(64))));
});
test('recipe public identity is stable under key rotation, secret slot/key commitments remain bound, and pinned inputs reject changes',async()=>{
 const id=h('public D1 recipe fixture'),scope=scopeFor(id),at=1800000000000,expiresAt=at+240000;
 const input={sourceSha:'a'.repeat(40),qualificationId:id,accountDigest:h('fictional account'),workerName:'ytmr-d1-qualification-synthetic',authorityWorkerName:'ytmr-d1-authority-synthetic',origin:'https://ytmr-d1-qualification-synthetic.fictional.workers.dev',databaseId:'12345678-1234-4234-8234-123456789abc',excludedDatabaseIds:['22345678-1234-4234-8234-123456789abc','32345678-1234-4234-8234-123456789abc'],doObjectId:h('fictional object'),operationId:'42345678-1234-4234-8234-123456789abc',issuedAt:at,expiresAt,quota:{observedAt:at,periodEnd:expiresAt+10000,freePlan:true,remainingReads:200000,remainingWrites:10000,remainingStorageBytes:2097152,remainingWorkerRequests:100,remainingDoRequests:100,remainingDoReads:400000,remainingDoWrites:10000},now:()=>at};
 const priv=()=>generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'});
 const keys={authorityPrivate:priv(),floorPrivate:priv(),appPrivate:priv(),...Object.fromEntries(['journalKey','SINGLE_D1_TOKEN','NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'].map(k=>[k,randomBytes(32).toString('hex')]))};
 const a=await buildSingleD1SyntheticRecipe({...input,keys}),b=await buildSingleD1SyntheticRecipe({...input,keys:{...keys,journalKey:randomBytes(32).toString('hex')}});
 const expected=legacyProjection(id,scope);
 assert.equal(a.plan.authorityRaw,raw(expected.active));assert.equal(a.plan.authorityDigest,h(raw(expected.active)));
 assert.equal(a.plan.authorityRaw,b.plan.authorityRaw);assert.equal(a.plan.authorityDigest,b.plan.authorityDigest);
 assert.equal(a.appVars.NATIVE_AUTHORITY_GENESIS_DIGEST,expected.genesisDigest);
 assert.equal(a.plan.authorityPinDigest,b.plan.authorityPinDigest);
 assert.equal(a.appVars.NATIVE_AUTHORITY_NAMESPACE,expected.namespace);
 assert.equal(a.appVars.NATIVE_AUTHORITY_DEPLOYMENT_DIGEST,expected.deploymentDigest);
 assert.equal(a.plan.doSeedDigest,b.plan.doSeedDigest);
 assert.notEqual(a.plan.appPinDigest,b.plan.appPinDigest);assert.notEqual(a.plan.slotConfigDigest,b.plan.slotConfigDigest);
 assert.notEqual(a.planDigest,b.planDigest);assert.ok(!a.planRaw.includes(keys.journalKey));
 await validateSingleD1Plan(a.planRaw,a.planDigest,at);
 await assert.rejects(validateSingleD1Plan(b.planRaw,a.planDigest,at));
});
