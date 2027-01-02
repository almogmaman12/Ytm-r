'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {codec}=require('./cloud-archive-codec'),{canonicalJson}=require('./cloud-portable');
const {createNativeReceiptArchiveCodec,createArchivePublicationVerifier,publicationName,HOT_PREFIX,MAX_ENTRIES}=require('./cloud-native-receipt-archive-codec');
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const key=crypto.randomBytes(32),namespace=sha('installation-v1'),checkpoint={owner:'Supabase',resourceDigest:sha('resource'),authorityDigest:sha('authority'),epoch:'42',revision:'71',digest:sha('18 tables')};
function hot(name){
 // An independent purpose-bound receipt decoder must still authenticate this
 // exact envelope after archived resolution; outer archive is not an ACK.
 const crypt=codec(key),raw=canonicalJson(JSON.stringify({version:1,ciphertext:crypt.seal('sensitive synthetic history',name)}));return {name,raw};
}
function entry(){return hot(HOT_PREFIX+crypto.randomUUID());}
function fixture(){
 const api=createNativeReceiptArchiveCodec({key,namespace}),entries=[entry(),entry(),entry()],segment=api.buildSegment({checkpoint,entries});
 const signing=crypto.generateKeyPairSync('ed25519'),verificationKey=signing.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=crypto.createHash('sha256').update(signing.publicKey.export({type:'spki',format:'der'})).digest('hex');
 const at=1800000000000,segments=new Map([[segment.name,segment.raw]]),publications=new Map(),published=new Map();
 const sign=(s,patch={})=>{
  const stagedCheckpoint={...s.checkpoint,revision:String(BigInt(s.checkpoint.revision)+1n),digest:sha('verified stage:'+s.name)};
  const copies=[{provider:s.checkpoint.owner,resourceDigest:s.checkpoint.resourceDigest,checkpointDigest:stagedCheckpoint.digest,segmentName:s.name,readbackEvidenceDigest:sha('owner evidence')},
   {provider:'Neon',resourceDigest:sha('other resource'),checkpointDigest:stagedCheckpoint.digest,segmentName:s.name,readbackEvidenceDigest:sha('replica evidence')}];
  const body=canonicalJson(JSON.stringify({version:1,kind:'native-receipt-archive-publication-v1',namespace,checkpoint:s.checkpoint,stagedCheckpoint,segmentName:s.name,entriesDigest:s.entriesDigest,pointerSetDigest:s.pointerSetDigest,verificationKeyDigest,copies,issuedAt:at-1,...patch}));
  return {body,signature:crypto.sign(null,Buffer.from(body),signing.privateKey).toString('base64url')};
 };
 const envelope=sign(segment);publications.set(publicationName(segment.name),envelope);
 for(const p of segment.pointers)published.set(p.name,{namespace,checkpoint,segmentName:segment.name,entriesDigest:segment.entriesDigest,pointerSetDigest:segment.pointerSetDigest,pointerName:p.name,pointerDigest:sha(p.raw),receiptDigest:p.expectedOriginalDigest,
  publicationName:publicationName(segment.name),publicationDigest:sha(canonicalJson(JSON.stringify(envelope))),stagedCheckpoint:{...checkpoint,revision:'72',digest:sha('verified stage:'+segment.name)},verificationKeyDigest});
 const verifierConfig={namespace,verificationKey,verificationKeyDigest,now:()=>at,readPublication:name=>publications.get(name),verifyRetained:binding=>JSON.stringify(binding)===JSON.stringify(published.get(binding.pointerName))};
 const options={readSegment:async name=>segments.get(name)??null,verifyPublished:createArchivePublicationVerifier(verifierConfig),budget:()=>true};
 return {api,entries,segment,segments,publications,published,options,sign,verifierConfig};
}
test('immutable pointer resolves original exact purpose-bound ciphertext, hot and absent modes do no archive calls',async()=>{
 const f=fixture();assert.equal(f.segment.productionEligible,false);assert.equal(f.segment.pruneAllowed,false);
 assert(!f.segment.raw.includes('sensitive synthetic history'));assert(!f.segment.raw.includes(f.entries[0].raw));
 const deny=()=>assert.fail('no archive work expected');
 assert.deepEqual(await f.api.resolve({name:f.entries[0].name,raw:null,readSegment:deny,verifyPublished:deny,budget:deny}),{status:'absent',raw:null});
 assert.deepEqual(await f.api.resolve({name:f.entries[0].name,raw:f.entries[0].raw,readSegment:deny,verifyPublished:deny,budget:deny}),{status:'hot',raw:f.entries[0].raw});
 for(const p of f.segment.pointers){
  const result=await f.api.resolve({name:p.name,raw:p.raw,...f.options});
  assert.equal(result.status,'archived');assert.equal(result.applicationAck,false);const original=f.entries.find(x=>x.name===p.name);assert.equal(result.raw,original.raw);
  assert.equal(codec(key).open(JSON.parse(result.raw).ciphertext,p.name).toString('utf8'),'sensitive synthetic history');
  assert.equal(sha(result.raw),p.expectedOriginalDigest);
  // Old relay decoder sees version=2 at the same original occupied key,
  // not an absent UUID that could be dispatched again.
  assert.equal(JSON.parse(p.raw).version,2);assert.equal(p.name,original.name);
 }
});
test('swapped pointers, corrupt or missing segments, altered key and unverified publication fail closed',async()=>{
 const f=fixture(),[a,b]=f.segment.pointers,base={name:a.name,raw:a.raw,...f.options};
 await assert.rejects(f.api.resolve({...base,raw:b.raw}));
 await assert.rejects(f.api.resolve({...base,raw:JSON.stringify({...JSON.parse(a.raw),receiptDigest:sha('other')})}));
 await assert.rejects(f.api.resolve({...base,readSegment:()=>null}));
 await assert.rejects(f.api.resolve({...base,readSegment:()=>JSON.stringify({...JSON.parse(f.segment.raw),ciphertext:crypto.randomBytes(64).toString('base64')})}));
 await assert.rejects(f.api.resolve({...base,verifyPublished:()=>true}));
 await assert.rejects(f.api.resolve({...base,verifyPublished:createArchivePublicationVerifier({...f.verifierConfig,verifyRetained:()=>false})}));
 await assert.rejects(f.api.resolve({...base,verifyPublished:undefined}));
 await assert.rejects(f.api.resolve({...base,budget:()=>false}));
 let calls=0;await assert.rejects(f.api.resolve({...base,budget:()=>++calls===1}));
 const wrong=createNativeReceiptArchiveCodec({key:crypto.randomBytes(32),namespace});await assert.rejects(wrong.resolve(base));
 const wrongNamespace=createNativeReceiptArchiveCodec({key,namespace:sha('other namespace')});await assert.rejects(wrongNamespace.resolve(base));
 // Another perfectly authenticated segment containing the same UUID but a
 // different original envelope is NOT the verified immutable publication.
 const later=f.api.buildSegment({checkpoint:{...checkpoint,revision:'72'},entries:[hot(a.name)]});f.segments.set(later.name,later.raw);f.publications.set(publicationName(later.name),f.sign(later));
 await assert.rejects(f.api.resolve({...base,raw:later.pointers[0].raw}));
 assert.equal((await f.api.resolve(base)).raw,f.entries.find(x=>x.name===a.name).raw);
 const originalProof=f.publications.get(publicationName(f.segment.name));
 f.publications.set(publicationName(f.segment.name),{...originalProof,signature:crypto.randomBytes(64).toString('base64url')});await assert.rejects(f.api.resolve(base));
 f.publications.set(publicationName(f.segment.name),f.sign(f.segment,{copies:[JSON.parse(originalProof.body).copies[0]]}));await assert.rejects(f.api.resolve(base));
 f.publications.set(publicationName(f.segment.name),f.sign(f.segment,{stagedCheckpoint:checkpoint}));await assert.rejects(f.api.resolve(base));
 f.publications.set(publicationName(f.segment.name),f.sign(f.segment,{pointerSetDigest:sha('wrong pointers')}));await assert.rejects(f.api.resolve(base));
 f.publications.set(publicationName(f.segment.name),originalProof);assert.equal((await f.api.resolve(base)).status,'archived');

});
test('strict bounded archive input refuses duplicates, unknown shapes, oversized/sparse rows and invalid source checkpoint',async()=>{
 const f=fixture(),e=f.entries[0],build=entries=>f.api.buildSegment({checkpoint,entries});
 assert.throws(()=>build([e,e]));assert.throws(()=>build([]));assert.throws(()=>build(Array(MAX_ENTRIES+1).fill(e)));assert.throws(()=>build(Array(1)));
 assert.throws(()=>build([{name:e.name,raw:'{}'}]));assert.throws(()=>build([{name:'wrong',raw:e.raw}]));
 assert.throws(()=>build([{name:e.name,raw:'{"version":1,"version":1,"ciphertext":"'+crypto.randomBytes(48).toString('base64')+'"}'}]));
 assert.throws(()=>build([{name:e.name,raw:JSON.stringify({version:1,ciphertext:crypto.randomBytes(2048).toString('base64')})}]));
 assert.throws(()=>f.api.buildSegment({checkpoint:{...checkpoint,epoch:'0'},entries:[e]}));assert.throws(()=>f.api.buildSegment({checkpoint:{...checkpoint,owner:'unknown'},entries:[e]}));
 await assert.rejects(f.api.resolve({name:e.name,raw:'{}',...f.options}));
 await assert.rejects(f.api.resolve({name:e.name,raw:undefined,...f.options}));
});
for(const mode of ['postgres','sqlite'])test('synthetic '+mode+' portable private-config JSON preserves immutable pointer and segment bytes',async t=>{
 const pg=mode==='postgres',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 const f=fixture(),p=i=>(pg?'$':'?')+i;
 const query=async(sql,args=[])=>pg?(await db.query(sql,args)).rows:db.prepare(sql).all(...args);
 await db.exec('CREATE TABLE ytmr_private_config_v1(name TEXT PRIMARY KEY,data '+(pg?'JSONB':'TEXT CHECK(json_valid(data))')+' NOT NULL)');
 const insert=(name,data)=>query(`INSERT INTO ytmr_private_config_v1 VALUES (${p(1)},${p(2)}${pg?'::jsonb':''})`,[name,data]);
 // Synthetic fixture only, not a migration/prune implementation.
 await insert(f.segment.name,f.segment.raw);for(const pointer of f.segment.pointers)await insert(pointer.name,pointer.raw);
 const pubName=publicationName(f.segment.name);await insert(pubName,canonicalJson(JSON.stringify(f.publications.get(pubName))));
 const readSegment=async name=>(await query(`SELECT CAST(data AS TEXT) AS raw FROM ytmr_private_config_v1 WHERE name=${p(1)}`,[name]))[0]?.raw??null;
 const verifyPublished=createArchivePublicationVerifier({...f.verifierConfig,readPublication:async name=>JSON.parse(await readSegment(name))});
 for(const pointer of f.segment.pointers){
  const raw=await readSegment(pointer.name);assert.equal(canonicalJson(raw),pointer.raw);
  const verified=await f.api.resolve({name:pointer.name,raw,readSegment,budget:()=>true,verifyPublished});
  assert.equal(verified.raw,f.entries.find(x=>x.name===pointer.name).raw);
 }
 assert.equal((await query('SELECT name FROM ytmr_private_config_v1')).length,2+f.segment.pointers.length);
});
