'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createDoRecoveryObjectHandler,createDoRecoveryObjectClient,createBoundedDoRecoveryImageStore,doRecoveryObjectDDL,doRecoveryObjectId}=require('./cloud-native-do-recovery-objects');
const h=x=>c.createHash('sha256').update(x).digest('hex');
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const x of doRecoveryObjectDDL)db.exec(x);
 const keys=c.generateKeyPairSync('ed25519'),other=c.generateKeyPairSync('ed25519');
 const pin={namespace:h('namespace'),generation:h('generation'),authorityDigest:h('authority'),journalResourceDigest:h('journal'),
  journalKeyDigest:h('key'),ownerResourceDigest:h('selected PG'),slotDigest:h('signed slot'),epoch:'4',index:'9',revision:'17',headDigest:h('head'),digest:h('data')};
 const base={pin,verificationKey:keys.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(keys.publicKey.export({type:'spki',format:'der'})),transportResponseKey:h('test response key')};
 let clock=1800000000000,mode='valid',floor={...pin},sent=0,last=null,lastResponse=null,reserve=true;
 const q=(sql,args)=>db.prepare(sql).all(...args);
 const handler=createDoRecoveryObjectHandler({...base,atomic:fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn(q);db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}},readFloor:()=>floor,clock:()=>clock});
 const auth=challenge=>{
  let a={...challenge};const row=db.prepare('SELECT digest FROM recovery_object_v1 WHERE id=?').get(a.id);
  if(a.op==='read'){a.digest=row?.digest??h('unconfirmed');}
  if(mode==='resolve'&&a.op==='put'&&row){a.op='read';a.digest=row.digest;}
  if(mode==='bad-pin')a.pinDigest=h('other');
  if(mode==='bad-id')a.id=h('other ID');
  if(mode==='expired')clock+=16000;
  if(mode==='changed-body')a.digest=h('wrong bytes');
  if(mode==='read-to-put')a.op='put';
  const body=JSON.stringify(a);return {body,signature:c.sign(null,Buffer.from(body),mode==='wrong-key'?other.privateKey:keys.privateKey).toString('base64url')};
 };
 const create=()=>createDoRecoveryObjectClient({...base,clock:()=>clock,reserve:()=>reserve,readAuthorization:auth,transport:m=>{
  sent++;last=m;const r=handler.handle(m);if(mode==='lost')throw Error('lost delivery');
  if(mode==='old-response')return lastResponse;
  lastResponse=r;if(mode==='bad-response')return {...r,mac:h('tampered')};return r;
 }});
 const count=()=>db.prepare('SELECT count(*) AS n FROM recovery_object_v1').get().n;
 return {db,pin,handler,create,count,mode:v=>mode=v,floor:v=>floor=v,clock:v=>clock=v,reserve:v=>reserve=v,sent:()=>sent,last:()=>last};
}
const value=()=>c.randomBytes(70).toString('base64');
test('exact signed slot stores immutable opaque bytes; lost delivery resolves through independent exact read; no duplicate overwrite',async t=>{
 const f=fixture(t),client=f.create(),label=h('object'),body=value();
 f.mode('lost');await assert.rejects(client.putIfAbsent(label,body));assert.equal(f.count(),1);
 f.mode('valid');const restarted=f.create();assert.deepEqual(await restarted.read(label),{id:doRecoveryObjectId(f.pin,label),digest:h(body),ciphertext:body});
 await assert.rejects(restarted.putIfAbsent(label,value()));assert.equal(f.count(),1);
 f.mode('resolve');const replacement=await restarted.putIfAbsent(label,value());assert.equal(replacement.ciphertext,body);assert.equal(f.count(),1);
 assert.throws(()=>f.handler.handle(f.last()));assert.equal(f.count(),1);
});
test('bad signer, exact pin, ID, expiry, digest, reserve, floor and response cannot mutate or expose an unconfirmed object',async t=>{
 const f=fixture(t),label=h('object'),body=value();
 for(const mode of ['wrong-key','bad-pin','bad-id','changed-body','expired']){
  f.mode(mode);await assert.rejects(f.create().putIfAbsent(label,body));assert.equal(f.count(),0);
 }
 assert.equal(f.sent(),0);
 f.mode('valid');f.reserve(false);await assert.rejects(f.create().putIfAbsent(label,body));assert.equal(f.sent(),0);f.reserve(true);
 f.floor({...f.pin,revision:'18'});await assert.rejects(f.create().putIfAbsent(label,body));assert.equal(f.count(),0);
 f.floor(f.pin);await f.create().putIfAbsent(label,body);
 for(const mode of ['wrong-key','bad-pin','bad-id','read-to-put','bad-response','old-response']){
  f.mode(mode);await assert.rejects(f.create().read(label));assert.equal(f.count(),1);
 }
 f.mode('valid');f.db.prepare('UPDATE recovery_object_v1 SET body=?').run(value());await assert.rejects(f.create().read(label));assert.equal(f.count(),1);
});
test('bounded recovery image adapter is exact terminal pin only; no raw data or fake branded client; independently resolved random reseal reads original ciphertext',async t=>{
 const f=fixture(t),client=f.create(),store=createBoundedDoRecoveryImageStore(client),body=value();
 const {namespace,generation,headDigest,authorityDigest,index,epoch,revision,digest}=f.pin;
 const to={namespace,generation,headDigest,authorityDigest,index,epoch,revision,digest};
 assert.throws(()=>createBoundedDoRecoveryImageStore({putIfAbsent:()=>true,read:()=>true}));
 await assert.rejects(store.putIfAbsent({...to,index:'10'},{to,ciphertext:body}));
 await assert.rejects(store.putIfAbsent(to,{to,ciphertext:'not ciphertext'}));assert.equal(f.count(),0);
 await store.putIfAbsent(to,{to,ciphertext:body});assert.deepEqual(await store.read(to),{to,ciphertext:body});
 f.mode('resolve');await store.putIfAbsent(to,{to,ciphertext:value()});assert.deepEqual(await store.read(to),{to,ciphertext:body});
 await assert.rejects(store.read({...to,digest:h('other data')}));assert.equal(f.count(),1);
});
test('native quota cap refuses new object and replay cannot modify legacy slots',async t=>{
 const f=fixture(t),body=value();
 for(let i=0;i<128;i++)f.db.prepare('INSERT INTO recovery_object_v1 VALUES (?,?,?,?)').run(h('id'+i),h('pin'),h(body),body);
 await assert.rejects(f.create().putIfAbsent(h('new'),body));assert.equal(f.count(),128);
 assert.equal(f.db.prepare('SELECT count(*) n FROM recovery_nonce_v1').get().n,0);
});
