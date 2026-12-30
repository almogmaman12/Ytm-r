// Native sequence transport qualification: local synthetic only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,lstatSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import portable from './cloud-portable.js';
import checkpoints from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import layouts from './phone-layout.js';
import {isolatedLayoutSequenceSeed,createIsolatedLayoutSequence,isolatedLayoutSequenceContract} from './cloud-layout-decision-sequence-fixture.mjs';
import {createIsolatedNativeLayoutSequenceStore} from './cloud-layout-native-sequence-store-fixture.mjs';
const {schemaVersion,canonicalRow,migration,statements}=portable;
const layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const namespace='a'.repeat(64),scope='b'.repeat(64),owner='c'.repeat(64),epoch='1',version='9007199254740993',fixedNow=1800000000000;
const sha=x=>createHash('sha256').update(x).digest('hex'),err=code=>Object.assign(Error(code),{code});
const tx=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
function operation(id='12345678-1234-4234-8234-123456789abc',layout=input,expectedVersion=version,time=fixedNow){
 const intent={operationId:id,scope,owner,expectedVersion,layout:layouts.cleanLayout(layout)};
 return {...intent,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(intent)),expiresAt:time+60000};
}


async function shadow(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const op of [...migration(schemaVersion,'turso'),...checkpoints.provision()])db.exec(op.sql);
 const initial=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
 const insert=statements('turso',layoutTable).upsert(initial);db.prepare(insert.sql).run(...insert.params);
 let online=true,calls=0;
 const runAtomic=async batch=>{calls++;if(!online)throw err('source_offline');return tx(db,()=>batch.map(({sql,params})=>db.prepare(sql).all(...params)));};
 const target=recovery.createSqliteRecoveryTarget({provider:'turso',runAtomic,authorize:i=>i.provider==='turso'&&i.eligible===false});
 return {db,target:target.target,initial,offline:()=>online=false,calls:()=>calls};
}


async function setup(t){
 const source=await shadow(t),base=await checkpoints.inventory(source.target),baseProof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion};
 const config={namespace,generation:'d'.repeat(64),scope,owner,epoch,expectedVersion:version,fixtureTime:fixedNow,baseProof,key:Buffer.alloc(32,8),maxEntries:4};
 const packed={...base,rows:[...base.rows].map(([n,rows])=>[n,[...rows]])},seed=isolatedLayoutSequenceSeed(config,packed);
 return {config,seed};
}
const req=(head,op,time)=>({expectedHead:head,operation:op,fixtureTime:time});
function controller(config,holder,initialHead){
 const base=holder.adapter();let oracle=initialHead;
 // Synthetic trusted head oracle is explicitly refreshed from local
 // persisted state; it is NOT independent hosted authority consensus.
 const store={...base,async cas(a,b){try{return await base.cas(a,b);}finally{oracle=JSON.parse(await base.read()).head;}}};
 return createIsolatedLayoutSequence({...config,store,verifyHead:async p=>JSON.stringify(p.head)===JSON.stringify(oracle)?{...p,verified:true}:null,
  verifyAdmission:async p=>({...p,allowed:true}),authorizeCapture:async p=>({...p,allowed:true})});
}
function directory(t){const dir=mkdtempSync(join(tmpdir(),'ytmr-layout-seq-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;}
async function appendTwo(config,seed,holder){
 const c=controller(config,holder,seed.head),before=await holder.adapter().read(),first=req(seed.head,operation(),fixedNow);
 holder.loseNextAck();const a=await c.append(first);assert.equal(a.status,'decided_fixture');assert.equal(a.applicationAck,false);
 const middle=await holder.adapter().read(),second=req(a.head,operation('22345678-1234-4234-8234-123456789abc',{...input,density:'normal'},'9007199254740994',fixedNow+7000),fixedNow+7000);
 const b=await c.append(second);assert.equal(b.status,'decided_fixture');assert.equal(b.head.sequence,'2');assert.equal(holder.commits(),2);
 const final=await holder.adapter().read();assert.equal(await holder.adapter().cas(before,middle),false);assert.equal(await holder.adapter().read(),final);
 assert.equal((await c.lookup(first)).effect.result.operationId,first.operation.operationId);
 return {first,second,head:b.head,raw:final};
}
test('actual PGlite sequence transport CAS, native append-only DML guards and fresh wrapper',async t=>{
 const {config,seed}=await setup(t),outerConfig={...config,baseProof:{...config.baseProof},key:Buffer.from(config.key)},outerSeed=JSON.parse(JSON.stringify(seed));
 const holder=await createIsolatedNativeLayoutSequenceStore({engine:'pglite',config:outerConfig,seed:outerSeed});t.after(()=>holder.close());
 // Caller-owned object and key mutation must not change the already pinned
 // native fixture storage validation or allow a different binding.
 outerConfig.generation='f'.repeat(64);outerConfig.baseProof.digest='0'.repeat(64);outerConfig.key.fill(0);outerSeed.bindingDigest='0'.repeat(64);outerSeed.raw='{}';
 assert.equal(await holder.adapter().read(),seed.raw);
 const result=await appendTwo(config,seed,holder);
 for(const probe of ['delete','reset','replace','truncate'])await assert.rejects(holder.probeMutation(probe),/immutable sequence/);
 const fresh=controller(config,holder,result.head);assert.equal(await holder.adapter().read(),result.raw);
 assert.equal((await fresh.captureHead(result.head)).data.rows.size,18);
 assert.equal((await fresh.lookup(result.second)).effect.result.version,'9007199254740995');
});
function child(input){
 const urls=Object.fromEntries(['cloud-layout-decision-sequence-fixture.mjs','cloud-layout-native-sequence-store-fixture.mjs'].map(n=>[n,new URL('./'+n,import.meta.url).href]));
 const program=`
import {readFileSync,writeFileSync} from 'node:fs';import assert from 'node:assert/strict';
import {createIsolatedLayoutSequence} from ${JSON.stringify(urls['cloud-layout-decision-sequence-fixture.mjs'])};
import {createIsolatedNativeLayoutSequenceStore} from ${JSON.stringify(urls['cloud-layout-native-sequence-store-fixture.mjs'])};
const {config,seed,directory,mode,request,expectedRaw,head}=JSON.parse(readFileSync(0,'utf8'));config.key=Buffer.from(config.key,'base64');
const h=await createIsolatedNativeLayoutSequenceStore({engine:'sqlite',directory,mode,config,seed}),base=h.adapter();
const before=await base.read();if(expectedRaw)assert.equal(before,expectedRaw);
let oracle=head;const store={...base,async cas(a,b){try{return await base.cas(a,b);}finally{oracle=JSON.parse(await base.read()).head;}}};
const c=createIsolatedLayoutSequence({...config,store,verifyHead:async p=>JSON.stringify(p.head)===JSON.stringify(oracle)?{...p,verified:true}:null,verifyAdmission:async p=>({...p,allowed:true}),authorizeCapture:async p=>({...p,allowed:true})});
h.loseNextAck();const result=await c.append(request);assert.equal(result.status,'decided_fixture');assert.equal(h.commits(),1);
const raw=await base.read();writeFileSync(1,JSON.stringify({raw,before,head:result.head}));
// Real process exit without explicit close; SQLite FULL/rollback journal
// local durability only, no process-independent cloud proof.
process.exit(0);
`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',program],{input:JSON.stringify({...input,config:{...input.config,key:input.config.key.toString('base64')}}),encoding:'utf8',timeout:60000,maxBuffer:8*1024*1024});
 assert.equal(result.error,undefined);assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
}
test('actual disk SQLite sequence survives independent Node process exit/reopen, exact seed and native append-only guards',async t=>{
 const dir=directory(t),{config,seed}=await setup(t);
 const first=req(seed.head,operation(),fixedNow),a=child({config,seed,directory:dir,mode:'initialize',request:first,head:seed.head});
 const second=req(a.head,operation('22345678-1234-4234-8234-123456789abc',input,'9007199254740994',fixedNow+7000),fixedNow+7000);
 const b=child({config,seed,directory:dir,mode:'resume',request:second,expectedRaw:a.raw,head:a.head});assert.equal(b.before,a.raw);assert.equal(b.head.sequence,'2');
 await assert.rejects(createIsolatedNativeLayoutSequenceStore({engine:'sqlite',directory:dir,mode:'initialize',config,seed}));
 const h=await createIsolatedNativeLayoutSequenceStore({engine:'sqlite',directory:dir,mode:'resume',config,seed});
 try{
  for(const probe of ['delete','replace','reset'])await assert.rejects(h.probeMutation(probe),/immutable sequence/);
  const c=controller(config,h,b.head);assert.equal(await h.adapter().read(),b.raw);assert.equal((await c.lookup(first)).effect.result.operationId,first.operation.operationId);assert.equal((await c.lookup(second)).effect.result.version,'9007199254740995');assert.equal((await c.captureHead(b.head)).data.rows.size,18);
 }finally{await h.close();}
 const missing=directory(t);await assert.rejects(createIsolatedNativeLayoutSequenceStore({engine:'sqlite',directory:missing,mode:'resume',config,seed}));assert.throws(()=>lstatSync(join(missing,'sequence.sqlite')));
});
test('persistent PGlite local disk close/reopen retains exact sequence and refuses reinitialization',async t=>{
 const dir=directory(t),{config,seed}=await setup(t);
 const h=await createIsolatedNativeLayoutSequenceStore({engine:'pglite',directory:dir,mode:'initialize',config,seed});
 let result;try{result=await appendTwo(config,seed,h);}finally{await h.close();}
 await assert.rejects(createIsolatedNativeLayoutSequenceStore({engine:'pglite',directory:dir,mode:'initialize',config,seed}));
 if(process.platform!=='win32'){
  const child=join(dir,'pgdata'),original=lstatSync(child).mode&0o777;
  chmodSync(child,0o755);
  try{await assert.rejects(createIsolatedNativeLayoutSequenceStore({engine:'pglite',directory:dir,mode:'resume',config,seed}),/storage mismatch/);}
  finally{chmodSync(child,original);}
 }
 const fresh=await createIsolatedNativeLayoutSequenceStore({engine:'pglite',directory:dir,mode:'resume',config,seed});
 try{assert.equal(await fresh.adapter().read(),result.raw);const c=controller(config,fresh,result.head);assert.equal((await c.lookup(result.second)).effect.result.version,'9007199254740995');assert.equal((await c.captureHead(result.head)).data.rows.size,18);}
 finally{await fresh.close();}
});

