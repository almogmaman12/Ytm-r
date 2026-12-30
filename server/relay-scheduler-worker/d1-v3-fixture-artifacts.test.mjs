import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildD1V3QualificationArtifacts} from './d1-v3-fixture-artifacts.mjs';
import {nativeQualificationSchemaDigest} from '../cloud-native-qualification.mjs';
const hash=raw=>createHash('sha256').update(raw).digest('hex');
test('offline D1 qualification artifacts are reproducible, exact and contain no fixture provisioning endpoint',async()=>{
  const a=await buildD1V3QualificationArtifacts(),b=await buildD1V3QualificationArtifacts();
  assert.deepEqual(a,b);assert.equal(a.manifest.productionEligible,false);assert.equal(a.manifest.hostedCapabilityConfirmed,false);
  assert.equal(Object.keys(a.files).length,7);assert.equal(a.files['app-schema.json'].digest,nativeQualificationSchemaDigest('Cloudflare D1'));
  for(const [name,file] of Object.entries(a.files)){
    assert.equal(hash(file.content),file.digest);assert.equal(Buffer.byteLength(file.content),file.bytes);assert.deepEqual(a.manifest.files[name],{digest:file.digest,bytes:file.bytes});
    assert(!file.content.includes('/fixture-init'),'test-only initialization route must not enter offline bundle');
  }
  assert.notEqual(a.files['journal-required-fixture-worker.mjs'].digest,a.files['raw-fixture-worker.mjs'].digest);
});

test('offline journal-store bundle runs locally without exposing provisioning or creating authority',async()=>{
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
  const {randomBytes}=await import('node:crypto');const {localJournalStore}=await import('./journal-do-fixture.mjs');
  const {files}=await buildD1V3QualificationArtifacts(),namespace='a'.repeat(64),rootKey=randomBytes(32).toString('hex');
  const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-offline-journal-artifact',modules:true,script:files['journal-store-fixture-worker.mjs'].content,
    compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],durableObjects:{JOURNAL:{className:'JournalFixture',useSQLite:true}},
    bindings:{JOURNAL_FIXTURE_NAMESPACE:namespace,JOURNAL_FIXTURE_KEY:rootKey},telemetry:{enabled:false}}));
  try{
    const ns=await mf.getDurableObjectNamespace('JOURNAL'),stub=ns.get(ns.idFromName('unseeded-isolated-journal'));
    const store=localJournalStore({stub,namespace,rootKey,nonceFactory:()=>randomBytes(32).toString('hex')});
    assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:'{}'})).status,404);
    await assert.rejects(store.read(),/unconfirmed/);
  }finally{await mf.dispose();}
});


test('the exact artifact and full rehearsal descriptor are independent of caller working directory',async()=>{
  const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');
  const {fileURLToPath}=await import('node:url');const run=promisify(execFile);
  const fixtureUrl=new URL('./d1-v3-hosted-rehearsal.mjs',import.meta.url).href;
  const script=`const {prepareD1HostedRehearsal}=await import(${JSON.stringify(fixtureUrl)});const plan=await prepareD1HostedRehearsal({namespace:'a'.repeat(64),generation:'b'.repeat(64)});console.log(JSON.stringify({planDigest:plan.planDigest,bundleDigest:plan.descriptor.bundleDigest}));`;
  const options={timeout:15000};
  const [a,b]=await Promise.all([run(process.execPath,['--input-type=module','-e',script],{...options,cwd:fileURLToPath(new URL('../../',import.meta.url))}),run(process.execPath,['--input-type=module','-e',script],{...options,cwd:fileURLToPath(new URL('./',import.meta.url))})]);
  assert.deepEqual(JSON.parse(a.stdout),JSON.parse(b.stdout));assert.match(JSON.parse(a.stdout).planDigest,/^[0-9a-f]{64}$/);
});
