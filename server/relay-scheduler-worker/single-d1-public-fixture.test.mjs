import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto';
import {validateSingleD1Plan} from '../cloud-single-d1-qualification-core.mjs';
import {singleD1PublicAuthorityFixture,buildSingleD1SyntheticRecipe} from './single-d1-qualification-recipe.mjs';
const h=v=>createHash('sha256').update(v).digest('hex'),raw=JSON.stringify;
const scopeFor=id=>h(raw(['single-d1-fictional-room-v1',id]));
// Frozen public SHA-256 regression vectors independently generated from the
// original exact synthetic projection before the D1-specific refactor. These
// are public integrity fingerprints, not passwords, keys or stored secrets.
// The full fixture digest covers every serialized byte including field order.
const publicFixtureVectors=Object.freeze([
 Object.freeze({label:'synthetic run 1',fixtureDigest:'2d19b4e903fea9f484fa056e9b3c690e8f3f167039170fb39b350247a8709ae7',activeDigest:'900f152da0a6b7917a02c4a3b6d9080386c720d3cda3bd0611e591c72e9c1987',genesisDigest:'342455afed73e071e155419d0cfaae71f97273fc6a194922a95e25e2e2d5803a',namespace:'6e110bd41516853cf8121985ba8ef622f3753475fc23bd2e2b0f9dc678e93c7d',deploymentDigest:'5441e344768fad53c7012fc555626f6c992679ab433555a17742276f2cb325c0'}),
 Object.freeze({label:'synthetic run 2',fixtureDigest:'91e247fff7d40b773d2c22f5fce398cae72e59044fbbe26691054f2086cf4c02',activeDigest:'49ffc22a794a8b0813152169f397c31925430b4a510bb67c53c470ec54945aa9',genesisDigest:'3ffad67f7746a7b23c3c4dc943203dc22371dcbdbac0d4e76851007497b6d274',namespace:'ab394f940530715a13eea7811de57dc02934ee29f568264b3365992f31e2af90',deploymentDigest:'0b5d0b3aa723dbe63a2c45dca43690bddf624bf18e8e039537dd6a9ce197b1a9'}),
 Object.freeze({label:'synthetic run 3',fixtureDigest:'e4329db108d9dda0fed52c664309e73fd21d1e8f44b9bbfbedb5cb8134741680',activeDigest:'aedace29574ee540670d2b767730f6c85b6ff0987d825f0011ebe17fa8ddf787',genesisDigest:'e9032334612562c11315e7ea701d0bd41f8368de780f6b9020f1ca7be5a1486e',namespace:'9fc2ed0725d52ac0a6e98131405d732be1d134e485bdbd66d022bce3f25f47d3',deploymentDigest:'01e42d23457f3922d49f0838a7bdbc8740f78be0e6dc3f5ea26eceb469c3be61'}),
 Object.freeze({label:'public D1 recipe fixture',fixtureDigest:'c6c4b087304adb6ec6c39719033962f57e81695496e1344844858fcf9dfe2d80',activeDigest:'474d960175a8b81083278f063fd699e81c4bec1fb6deed75c86f2a6618f5227b',genesisDigest:'cd02a8860af702105841b2adabeb631edcf4018b59d084e969feee63e53f89fe',namespace:'b25e7e053d0dacd3e77336d0e74b6fab4574abbbb2721278c5595f45b7b48979',deploymentDigest:'221ca5540d3d205c5d1c13aaec2d98b4789cf291f5bacbf900da3d6ab82c71b2'})
]);
test('public D1 fixture preserves exact previous record order, native digest, journal chain and resource identities',()=>{
 for(const expected of publicFixtureVectors){
  const id=h(expected.label),scope=scopeFor(id),actual=singleD1PublicAuthorityFixture(id,scope);
  assert.equal(h(raw(actual)),expected.fixtureDigest);
  assert.equal(h(raw(actual.active)),expected.activeDigest);
  assert.equal(actual.genesisDigest,expected.genesisDigest);
  assert.equal(actual.namespace,expected.namespace);
  assert.equal(actual.deploymentDigest,expected.deploymentDigest);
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
 const expected=publicFixtureVectors[3];
 assert.equal(h(a.plan.authorityRaw),expected.activeDigest);assert.equal(a.plan.authorityDigest,expected.activeDigest);
 assert.equal(a.plan.authorityRaw,raw(singleD1PublicAuthorityFixture(id,scope).active));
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
