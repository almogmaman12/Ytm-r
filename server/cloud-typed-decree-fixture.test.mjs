import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import {createHash,createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import layouts from './phone-layout.js';
import {createAcceptedHeadReceiptFixture,createAcceptedHeadReceiptAtomicFixture} from './cloud-accepted-head-receipt-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
import {createIsolatedTypedHistorySlot,createIsolatedTypedHistoryInspector,isolatedTypedHistorySeed,createIsolatedTypedHistory,isolatedTypedHistoryContract} from './cloud-typed-effect-history-fixture.mjs';
import {createIsolatedPersistentDecreeAcceptor,createIsolatedSingleDecree,isolatedTypedDecreeBinding} from './cloud-quorum-single-decree-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),time=1800000000000;
const domains=['Cloudflare','Supabase','Turso'],voters=domains.map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
async function fixture(t,type='alert-mark-read'){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of migration(schemaVersion,'turso'))db.exec(m.sql);
 const preference={readAt:time-1,push:true,documents:false,calendar:true,...(type==='cloud-warning-enable'?{cloud:{quota:false,provider:true,sync:false,routing:true,backup:false}}:{})};
 const row=canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify(preference)});
 const {sql,params}=statements('turso','ytmr_ops_prefs_v1').upsert(row);db.prepare(sql).run(...params);
 const layout=canonicalRow('ytmr_phone_layout_v1',{room:scope,layout:'{}',updated:'9007199254740993',lease_until:null});
 const draft=layouts.cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
 const snapshot=at=>({type:'calendar',status:'cached',at,items:[{title:'Synthetic event',date:'2027-01-15',start:at+60000,end:at+120000,time:'Synthetic',allDay:false,live:false}],emptyConfirmed:false});
 const calendar=canonicalRow('ytmr_calendar_v1',{room_key:scope,at_ms:String(time-1000),data:JSON.stringify(snapshot(time-1000))});
 if(type==='layout-update'){const x=statements('turso','ytmr_phone_layout_v1').upsert(layout);db.prepare(x.sql).run(...x.params);}
 if(type==='calendar-refresh'){const x=statements('turso','ytmr_calendar_v1').upsert(calendar);db.prepare(x.sql).run(...x.params);}
 const base=await checkpoint.inventory({provider:'turso',run:async list=>list.map(({sql,params})=>db.prepare(sql).all(...params))});
 const config={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:'12',digest:base.digest,schema:schemaVersion},firstTime:time,key:Buffer.alloc(32,8),maxEntries:3,maxBytes:128*1024};
 const seed=isolatedTypedHistorySeed(config,base),codec=createIsolatedTypedHistorySlot(config,seed.raw);
 const op=(id)=>{
  const common={operationId:id,scope,owner};
  if(type==='alert-mark-read'){const i={...common,expectedDigest:sha(row.data),readAt:time};return {...i,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(i))};}
  if(type==='calendar-refresh'){const i={...common,expectedVersion:calendar.at_ms,expectedDigest:sha(calendar.data),snapshot:snapshot(time)};return {...i,digest:sha('isolated-calendar-refresh-v1\0'+JSON.stringify(i))};}
  if(type==='cloud-warning-enable'){const i={...common,expectedDigest:sha(row.data),category:'quota',enabled:true,at:time};return {...i,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(i))};}
  const i={...common,expectedVersion:type==='layout-update'?layout.updated:null,layout:draft};
  return {...i,digest:sha((type==='layout-update'?'ytmr-cloud-outbox-intent-v1':'isolated-layout-create-intent-v1')+'\0'+JSON.stringify(i)),expiresAt:time+60000};
 };
 const a=codec.candidate(type,time,op('12345678-1234-4234-8234-123456789abc'));
 const b=codec.candidate(type,time,op('22345678-1234-4234-8234-123456789abc'));
 const configSlot={typedConfig:config,previousRaw:seed.raw,voters},binding=isolatedTypedDecreeBinding(configSlot);
 const directory=mkdtempSync(join(tmpdir(),'ytmr-decree-'));const holders={};
 function open(mode){for(const domain of domains)holders[domain]=createIsolatedPersistentDecreeAcceptor({...configSlot,domain,directory,mode});}
 function close(){for(const h of Object.values(holders))h.close();}
 open('initialize');t.after(()=>{close();rmSync(directory,{recursive:true,force:true});});
 let proof=true;
 const make=(override={})=>createIsolatedSingleDecree({...configSlot,acceptors:Object.fromEntries(domains.map(d=>[d,holders[d].adapter()])),
  verifyRetired:async()=>({...proof?{identity:binding.identity,previousRaw:seed.raw,membershipDigest:binding.membershipDigest}:{}}),
  verifyGenesisPin:async()=>({status:'typed_prefix_pinned_fixture',pinDigest:binding.pinDigest,confirmed:2,required:2,productionEligible:false,authorityGranted:false}),...override});
 return {a,b,codec,config,seed,base,binding,holders,make,op,row,reopen(){close();open('resume');},deny(){proof=false;}};
}
test('typed slot chooses exact encrypted bytes, lost acknowledgement, reopen, competing candidate never reports decision',async t=>{
 const f=await fixture(t);f.holders.Cloudflare.loseNextAck('accept');f.holders.Turso.offline(true);
 const p=f.make(),r=await p.propose(f.a,'1');
 assert.equal(r.status,'decided_fixture');assert.equal(r.applicationAck,false);
 assert.deepEqual(r.certificate,f.codec.inspect(f.a));assert.equal(await p.verifyTypedCertificate(r),true);
 assert.equal(await p.verifyTypedCertificate({...r,value:f.b}),false);
 f.reopen();const fresh=f.make();assert.equal(await fresh.verifyTypedCertificate(r),true);
 const adopted=await fresh.propose(f.b,'2');assert.equal(adopted.status,'conflict');assert.equal(adopted.value,f.a);assert.equal(adopted.adopted,true);
 assert.equal(adopted.applicationAck,false);assert.equal(await fresh.verifyTypedCertificate(adopted),true);
 assert.equal(await fresh.verifyTypedCertificate(r),false);
 f.holders.Supabase.offline(true);f.holders.Turso.offline(true);assert.equal(await f.make().verifyTypedCertificate(adopted),false);
 assert.equal((await f.make().propose(f.b,'3')).status,'blocked');
});
test('different valid encrypted prefix, wrong generation, tampering and missing independent prefix evidence blocked',async t=>{
 const f=await fixture(t),p=f.make();
 const another=isolatedTypedHistorySeed(f.config,f.base),other=createIsolatedTypedHistorySlot(f.config,another.raw);
 assert.notEqual(another.raw,f.seed.raw);
 assert.throws(()=>other.inspect(f.a));
 const bad=JSON.parse(f.a);bad.entries[0].cipher='AAAA';assert.equal((await p.propose(JSON.stringify(bad),'1')).status,'blocked');
 const r=await p.propose(f.a,'2');assert.equal(r.status,'decided_fixture');
 assert.equal(await p.verifyTypedCertificate({...r,slot:'0'.repeat(64)}),false);
 assert.equal(await p.verifyTypedCertificate({...r,ballot:{...r.ballot,round:'3'}}),false);
 f.deny();assert.equal(await p.verifyTypedCertificate(r),false);
 assert.equal((await p.propose(f.b,'3')).status,'blocked');
});
test('read-only certificate verification snapshots receipt before asynchronous proof and rejects malformed voter',async t=>{
 const f=await fixture(t),r=await f.make().propose(f.a,'1');
 const receipt={...r,ballot:{...r.ballot,round:'2'}};
 const verifyRetired=async()=>{receipt.ballot.round=r.ballot.round;return {identity:f.binding.identity,previousRaw:f.seed.raw,membershipDigest:f.binding.membershipDigest};};
 assert.equal(await f.make({verifyRetired}).verifyTypedCertificate(receipt),false);
 assert.equal(receipt.ballot.round,r.ballot.round);
 const acceptors=Object.fromEntries(domains.map(d=>[d,f.holders[d].adapter()]));
 acceptors.Turso={...acceptors.Turso,async read(){const row=JSON.parse(await f.holders.Turso.adapter().read());row.slot='0'.repeat(64);return JSON.stringify(row);}};
 const bad=f.make({acceptors});
 assert.equal(await bad.verifyTypedCertificate(r),false);
 assert.equal((await bad.propose(f.b,'3')).status,'blocked');
});

test('warning typed certificate accepts one exact effect and only exact archives',async t=>{
 const f=await fixture(t,'cloud-warning-enable'),p=f.make(),id='32345678-1234-4234-8234-123456789abc';
 const {digest:ignored,...intent}=f.op(id);
 const sign=i=>({...i,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(i))});
 for(const patch of [{scope:'e'.repeat(64)},{owner:'e'.repeat(64)},{category:'__proto__'},{category:'provider'},{enabled:false},{expectedDigest:'0'.repeat(64)},{at:time+1},{push:false}]){
  assert.throws(()=>f.codec.candidate('cloud-warning-enable',time,sign({...intent,...patch})));
 }
 assert.throws(()=>f.codec.candidate('ops-metric-refresh',time,sign(intent)),/global_metric_slot_unqualified/);
 f.holders.Cloudflare.loseNextAck('accept');f.holders.Turso.offline(true);
 const r=await p.propose(f.a,'1');assert.equal(r.status,'decided_fixture');assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);
 const inspected=f.codec.inspect(f.a);assert.deepEqual(r.certificate,inspected);assert.equal(await p.verifyTypedCertificate(r),true);assert.equal(await p.verifyTypedCertificate({...r,value:f.b}),false);
 const archive={bindingDigest:f.binding.identity.bindingDigest,priorRawDigest:f.binding.identity.predecessorRawDigest,rawDigest:inspected.rawDigest,sequence:f.binding.identity.sequence,recordDigest:inspected.recordDigest};
 assert.deepEqual(await p.verifyTypedArchiveRequest(archive,r),{...archive,verified:true});
 f.reopen();const fresh=f.make();assert.equal(await fresh.verifyTypedCertificate(r),true);assert.deepEqual(await fresh.verifyTypedArchiveRequest(archive,r),{...archive,verified:true});
 const adopted=await fresh.propose(f.b,'2');assert.equal(adopted.status,'conflict');assert.equal(adopted.value,f.a);assert.equal(adopted.adopted,true);assert.equal(adopted.applicationAck,false);assert.equal(await fresh.verifyTypedCertificate(adopted),true);assert.equal(await fresh.verifyTypedCertificate(r),false);
 assert.deepEqual(await fresh.verifyTypedArchiveRequest(archive,adopted),{...archive,verified:true});
 const nextCodec=createIsolatedTypedHistorySlot(f.config,f.a),otherCodec=createIsolatedTypedHistorySlot(f.config,f.b);
 const prefs=JSON.parse(f.row.data);prefs.cloud.quota=true;
 const nextAt=time+1000,a={operationId:id,scope,owner,expectedDigest:sha(portable.canonicalJson(JSON.stringify(prefs))),readAt:nextAt};
 const next=nextCodec.candidate('alert-mark-read',nextAt,{...a,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(a))});
 assert.equal(nextCodec.inspect(next).identity.sequence,'2');assert.throws(()=>otherCodec.inspect(next));assert.equal(nextCodec.archiveQualified(next),true);
 f.holders.Supabase.offline(true);f.holders.Turso.offline(true);assert.equal(await f.make().verifyTypedCertificate(adopted),false);assert.equal((await f.make().propose(f.b,'3')).status,'blocked');
});

test('accepted-head receipts reject an undecodable successor before HMAC pinning and on reopen',async t=>{
 const f=await fixture(t),db=new DatabaseSync(':memory:'),key=Buffer.alloc(32,17);t.after(()=>db.close());
 const options={mode:'fixture',db,key,seedRaw:f.seed.raw,typedConfig:f.config};
 const store=createAcceptedHeadReceiptFixture({...options,initialize:true}),prior=store.read();
 const inspector=createIsolatedTypedHistoryInspector(f.config,f.seed.raw),head=inspector.inspect(f.a),expectedHead=f.codec.inspect(f.a).head;
 assert.deepEqual(head,expectedHead);head.proof.digest='0'.repeat(64);
 assert.deepEqual(inspector.inspect(f.a),expectedHead); // never expose memo metadata by reference
 const bad=JSON.parse(f.a),entry=bad.entries[0];
 // The record is structurally self-consistent, but its encrypted payload
 // cannot authenticate. Recompute both public record-digest references.
 entry.cipher=entry.cipher.slice(0,-8)+(entry.cipher.slice(-8)==='AAAAAAAA'?'BBBBBBBB':'AAAAAAAA');
 const {recordDigest:discarded,...header}=entry;
 entry.recordDigest=sha(JSON.stringify(header));bad.head.recordDigest=entry.recordDigest;
 const forged=JSON.stringify(bad);
 assert.throws(()=>inspector.inspect(forged)); // changed ciphertext is never a cache hit
 assert.deepEqual(inspector.inspect(f.a),expectedHead);
 assert.throws(()=>store.accept(prior.raw,forged),/accepted history unconfirmed/);
 assert.deepEqual(store.read(),prior);
 // Simulate an older fixture version having signed the bogus bytes.
 // Even a valid local receipt MAC never substitutes for typed decoding.
 const mac=createHmac('sha256',key).update(JSON.stringify(['isolated-accepted-head-v1',f.seed.bindingDigest,sha(f.seed.raw),1,sha(forged),prior.receipt])).digest('hex');
 db.prepare('INSERT INTO fixture_accepted_head VALUES (?,?,?,?)').run(1,forged,prior.receipt,mac);
 assert.throws(()=>store.read(),/accepted history unconfirmed/);
 assert.throws(()=>createAcceptedHeadReceiptFixture({...options,expected:{sequence:0,receipt:prior.receipt}}),/accepted history unconfirmed/);
 db.prepare('DELETE FROM fixture_accepted_head WHERE seq=1').run();
 const expected={sequence:0,receipt:prior.receipt};
 assert.throws(()=>createAcceptedHeadReceiptFixture({...options,typedConfig:{...f.config,key:Buffer.alloc(32,19)},expected}),/accepted history unconfirmed/);
 const alternate=isolatedTypedHistorySeed(f.config,f.base);
 assert.throws(()=>createAcceptedHeadReceiptFixture({...options,seedRaw:alternate.raw,expected}),/accepted history unconfirmed/);
 const reopened=createAcceptedHeadReceiptFixture({...options,expected});
 assert.equal(reopened.accept(prior.raw,f.a),true);
 assert.equal(reopened.verifyHead(f.codec.inspect(f.a).head),true);
 const terminal=reopened.read(); // warm exact immutable ciphertext cache
 db.prepare('UPDATE fixture_accepted_head SET receipt=? WHERE seq=1').run('0'.repeat(64));
 assert.throws(()=>reopened.read(),/accepted history unconfirmed/); // fresh MAC check still mandatory
 db.prepare('UPDATE fixture_accepted_head SET receipt=? WHERE seq=1').run(terminal.receipt);
 assert.deepEqual(reopened.read(),terminal);
 db.prepare('DELETE FROM fixture_accepted_head WHERE seq=1').run();
 assert.throws(()=>reopened.read(),/accepted history unconfirmed/); // warm retained floor still mandatory
 assert.throws(()=>createAcceptedHeadReceiptFixture({...options,expected:{sequence:terminal.sequence,receipt:terminal.receipt}}),/accepted history unconfirmed/);
});
function receiptCopies(t,f){
 const directory=mkdtempSync(join(tmpdir(),'ytmr-copy-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const stores={};
 for(const [i,domain] of domains.entries()){
  const path=join(directory,domain+'.sqlite'),key=Buffer.alloc(32,40+i);
  let db=new DatabaseSync(path),store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key,seedRaw:f.seed.raw,typedConfig:f.config,initialize:true}),offline=false,lost=false,calls=0;
  t.after(()=>db.close());
  const floor=()=>{const {sequence,receipt}=store.read();return{sequence,receipt};};
  stores[domain]={domain,identity:sha('typed-copy:'+domain),productionEligible:false,
    async read(){if(offline)throw Error('copy offline');return store.read();},
    async accept(before,after){if(offline)throw Error('copy offline');calls++;const r=store.accept(before,after);if(lost){lost=false;throw Error('lost copy ACK');}return r;},
    offline(v){offline=v;},lose(){lost=true;},calls:()=>calls,
    reopen(expected){db.close();db=new DatabaseSync(path);store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key,seedRaw:f.seed.raw,typedConfig:f.config,expected});},floor,
    corrupt(){db.prepare('UPDATE fixture_accepted_head SET receipt=? WHERE seq=1').run('0'.repeat(64));}
  };
 }
 return stores;
}
for(const type of ['layout-update','alert-mark-read','layout-create','calendar-refresh','cloud-warning-enable']){
 test('native typed decree + archive exact readback: '+type,async t=>{
  const f=await fixture(t,type),stores=receiptCopies(t,f);
  const archive=p=>createCertifiedReceiptCopiesFixture({mode:'fixture',stores,verifyCertificate:p.verifyTypedArchiveRequest});
  const p=f.make(),before=f.seed.raw;
  f.holders.Cloudflare.loseNextAck('accept');f.holders.Turso.offline(true);
  const r=await p.propose(f.a,'1');assert.equal(r.status,'decided_fixture');
  const input={before,after:f.a,certificate:r};
  const a=archive(p),calls=()=>Object.values(stores).reduce((n,s)=>n+s.calls(),0);
  assert.equal((await a.replicate({...input,after:f.b})).reason,'certificate_unconfirmed');
  assert.equal((await a.replicate({...input,certificate:{...r,pinDigest:'0'.repeat(64)}})).reason,'certificate_unconfirmed');
  assert.equal(calls(),0);
  stores.Cloudflare.lose();stores.Turso.offline(true);
  const copy=await a.replicate(input);
  assert.equal(copy.status,'verified_fixture_copies');assert.equal(copy.verifiedCopies,2);
  assert.equal(copy.applicationAck,false);assert.equal(copy.authorityGranted,false);assert.equal(calls(),2);
  // Floors are captured separately from the file before close; reopening
  // does not infer a trusted floor from whichever copied file survives.
  const floors=Object.fromEntries(domains.map(d=>[d,stores[d].floor()]));
  f.reopen();for(const d of domains)stores[d].reopen(floors[d]);
  const fresh=f.make(),b=archive(fresh);
  assert.equal((await b.verify(input)).verifiedCopies,2);assert.equal(calls(),2);
  // Copies (including three identical copies) never substitute for voters.
  f.holders.Cloudflare.offline(true);f.holders.Supabase.offline(true);
  assert.equal((await b.verify(input)).reason,'certificate_unconfirmed');assert.equal(calls(),2);
  f.holders.Cloudflare.offline(false);f.holders.Supabase.offline(false);
  stores.Turso.offline(false);
  assert.equal((await b.replicate(input)).verifiedCopies,3);assert.equal(calls(),3);
  // A competing proposal at a higher ballot can only adopt the chosen
  // bytes: never archive the losing proposal or reuse an obsolete ballot.
  const adopted=await fresh.propose(f.b,'2');assert.equal(adopted.status,'conflict');assert.equal(adopted.value,f.a);
  assert.equal((await b.verify(input)).reason,'certificate_unconfirmed');
  assert.equal((await b.verify({...input,certificate:adopted})).verifiedCopies,3);
  assert.equal((await b.replicate({...input,after:f.b,certificate:adopted})).reason,'certificate_unconfirmed');
  assert.equal(calls(),3);
  stores.Turso.corrupt();
  // Known HMAC failure is a conflict, not a transport outage. No repairs
  // or verified copy success can be inferred from the remaining two.
  const surviving=await b.verify({...input,certificate:adopted});
  assert.equal(surviving.reason,'copy_conflict');assert.equal(calls(),3);
  f.deny();assert.equal((await b.verify({...input,certificate:adopted})).reason,'certificate_unconfirmed');
 });
}

test('archive verifier binds every digest and freezes the original proof across independent reads',async t=>{
 const f=await fixture(t),stores=receiptCopies(t,f),p=f.make(),r=await p.propose(f.a,'1');
 const inspected=f.codec.inspect(f.a);
 const request={bindingDigest:f.binding.identity.bindingDigest,priorRawDigest:f.binding.identity.predecessorRawDigest,
  rawDigest:inspected.rawDigest,sequence:f.binding.identity.sequence,recordDigest:inspected.recordDigest};
 assert.deepEqual(await p.verifyTypedArchiveRequest(request,r),{...request,verified:true});
 for(const field of Object.keys(request)){
  const bad={...request,[field]:field==='sequence'?'2':'0'.repeat(64)};
  assert.equal((await p.verifyTypedArchiveRequest(bad,r)).verified,false);
 }
 const supplied=JSON.parse(JSON.stringify(r)),firstProof={...supplied};
 let calls=0;
 const archive=createCertifiedReceiptCopiesFixture({mode:'fixture',stores,verifyCertificate:async (q,evidence)=>{
  calls++;
  // Simulate mutation by the requesting caller after the copy begins.
  supplied.value=f.b;supplied.ballot.round='5';supplied.certificate.recordDigest='0'.repeat(64);
  assert.equal(evidence.value,firstProof.value);assert.equal(evidence.ballot.round,r.ballot.round);
  return p.verifyTypedArchiveRequest(q,evidence);
 }});
 const copy=await archive.replicate({before:f.seed.raw,after:f.a,certificate:supplied});
 assert.equal(copy.verifiedCopies,3);assert(calls>1);assert.equal(copy.applicationAck,false);
 assert.equal((await archive.verify({before:f.seed.raw,after:f.a,certificate:supplied})).status,'protected');
});

test('warning capture uses exact retained owner pin and current two independent archive readbacks only',async t=>{
 const f=await fixture(t,'cloud-warning-enable'),stores=receiptCopies(t,f),p=f.make();
 const r=await p.propose(f.a,'1');assert.equal(r.status,'decided_fixture');
 const input={before:f.seed.raw,after:f.a,certificate:r};
 const makeCopies=()=>createCertifiedReceiptCopiesFixture({mode:'fixture',stores,verifyCertificate:f.make().verifyTypedArchiveRequest});
 stores.Turso.offline(true);assert.equal((await makeCopies().replicate(input)).verifiedCopies,2);
 const floors=Object.fromEntries(domains.map(d=>[d,stores[d].floor()]));
 const directory=mkdtempSync(join(tmpdir(),'ytmr-warning-pin-')),path=join(directory,'retained.sqlite'),key=Buffer.alloc(32,99);
 let pinDb=new DatabaseSync(path);t.after(()=>{pinDb.close();rmSync(directory,{recursive:true,force:true});});
 let pin=createAcceptedHeadReceiptFixture({mode:'fixture',db:pinDb,key,seedRaw:f.seed.raw,typedConfig:f.config,initialize:true});
 assert.equal(pin.accept(f.seed.raw,f.a),true);const retained=pin.read(),floor={sequence:retained.sequence,receipt:retained.receipt};
 pinDb.close();pinDb=new DatabaseSync(path);pin=createAcceptedHeadReceiptFixture({mode:'fixture',db:pinDb,key,seedRaw:f.seed.raw,typedConfig:f.config,expected:floor});
 f.reopen();for(const d of domains)stores[d].reopen(floors[d]);
 let archiveCalls=0,warningChecks=0,revocationAfter=0,casCalls=0,kind='JOURNAL_TRANSPORT_UNAVAILABLE',captureAllowed=true,ownerAllowed=true,fault=null;
 const exactHead=h=>pin.verifyHead(h,floor.receipt)&&pin.read().raw===f.a;
 const make=()=>createIsolatedTypedHistory({config:f.config,seedRaw:f.seed.raw,store:{transport:isolatedTypedHistoryContract,bindingDigest:f.seed.bindingDigest,seedDigest:f.seed.seedDigest,productionEligible:false,
  read:async()=>{throw Object.assign(Error('synthetic journal unavailable'),{code:kind});},cas:async()=>{casCalls++;throw Error('read only');}},
  verifyHead:async q=>({...q,accepted:exactHead(q.head)}),verifyAdmission:async q=>({...q,allowed:false}),verifyCapture:async q=>({...q,allowed:captureAllowed&&ownerAllowed&&exactHead(q.head)}),
  readUnavailableArchive:async q=>{archiveCalls++;if(!captureAllowed||!ownerAllowed||q.owner!==owner||q.scope!==scope||!exactHead(q.head)||q.bindingDigest!==f.seed.bindingDigest||q.purpose!=='capture')throw Error('archive unconfirmed');
   return {...q,...(fault==='scope'?{scope:'e'.repeat(64)}:{}),raw:f.a};},
  verifyWarningArchive:async q=>{
   if(q.rawDigest!==sha(f.a)||q.owner!==owner||q.scope!==scope||q.bindingDigest!==f.seed.bindingDigest||!exactHead(q.head)||!captureAllowed||!ownerAllowed)return {...q,allowed:false};
   const v=await makeCopies().verify(input);if(v.status!=='verified_fixture_copies'||v.verifiedCopies<2||v.applicationAck!==false||v.authorityGranted!==false||v.productionEligible!==false)throw Error('archive unconfirmed');
   warningChecks++;if(fault==='revoke'&&warningChecks===revocationAfter)captureAllowed=false;return {...q,allowed:captureAllowed&&ownerAllowed&&exactHead(q.head)};
  }});
 const api=make(),writes=()=>Object.values(stores).reduce((n,s)=>n+s.calls(),0),beforeWrites=writes(),beforeCalls=archiveCalls;
 const got=await api.capture(retained.head);assert.equal(got.productionEligible,false);assert.equal(got.applicationAck,false);assert.equal(got.authorityGranted,false);assert.equal(got.eligible,false);
 assert.equal(got.decisions.length,1);assert.equal(got.decisions[0].type,'cloud-warning-enable');assert.equal(got.data.digest,retained.head.proof.digest);
 const prefs=JSON.parse(f.row.data),after=JSON.parse(got.data.rows.get('ytmr_ops_prefs_v1').get(JSON.stringify({scope})).value.data);
 assert.deepEqual(after,{...prefs,cloud:{...prefs.cloud,quota:true}});assert.equal(archiveCalls,beforeCalls+2);
 assert.equal(writes(),beforeWrites);assert.equal(casCalls,0);
 const confirmedCalls=archiveCalls;kind='generic';await assert.rejects(api.capture(retained.head),/journal unavailable/);assert.equal(archiveCalls,confirmedCalls);kind='deadline';await assert.rejects(api.capture(retained.head),/journal unavailable/);assert.equal(archiveCalls,confirmedCalls);kind='JOURNAL_TRANSPORT_UNAVAILABLE';
 await assert.rejects(api.capture(f.seed.head),/head_unconfirmed/);assert.equal(archiveCalls,confirmedCalls);
 captureAllowed=false;await assert.rejects(api.capture(retained.head),/admission_unconfirmed/);captureAllowed=true;ownerAllowed=false;await assert.rejects(api.capture(retained.head),/admission_unconfirmed/);ownerAllowed=true;
 f.holders.Cloudflare.offline(true);f.holders.Supabase.offline(true);await assert.rejects(api.capture(retained.head),/archive unconfirmed/);f.holders.Cloudflare.offline(false);f.holders.Supabase.offline(false);
 stores.Cloudflare.offline(true);await assert.rejects(api.capture(retained.head),/archive unconfirmed/);stores.Cloudflare.offline(false);
 fault='scope';await assert.rejects(api.capture(retained.head),/archive_unconfirmed/);fault='revoke';revocationAfter=warningChecks+2;await assert.rejects(api.capture(retained.head),/admission_unconfirmed/);assert.equal(warningChecks,revocationAfter);captureAllowed=true;fault=null;
 assert.equal(writes(),beforeWrites);assert.equal(casCalls,0);
 stores.Turso.offline(false);assert.equal((await makeCopies().replicate(input)).verifiedCopies,3);const afterWrites=writes();stores.Turso.corrupt();await assert.rejects(api.capture(retained.head),/archive unconfirmed/);assert.equal(writes(),afterWrites);assert.equal(casCalls,0);
});

for(const provider of ['postgres','d1','turso'])test(provider+' isolated native accepted head one competing append, lost ACK, retained floor after reopen',async t=>{
 const f=await fixture(t),directory=mkdtempSync(join(tmpdir(),'ytmr-native-head-')),path=join(directory,provider==='postgres'?'pg':'head.sqlite');
 let db=provider==='postgres'?new PGlite(path):new DatabaseSync(path);t.after(async()=>{await db.close();rmSync(directory,{recursive:true,force:true});});
 const physical=async batch=>{
   if(provider==='postgres')return db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
   db.exec('BEGIN IMMEDIATE');try{const out=batch.map(({sql,params})=>params.length?db.prepare(sql).all(Object.fromEntries(params.map((v,i)=>[String(i+1),v]))):db.prepare(sql).all());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}
 };
 let armed=false,arrived=0,release;const barrier=new Promise(r=>release=r);let writeCalls=0,drop=false;
 const runAtomic=async batch=>{const out=await physical(batch);
  if(armed&&batch.length===1&&/^SELECT seq,CASE/.test(batch[0].sql)&&arrived<2){if(++arrived===2)release();await barrier;}
  if(batch.length===1&&/^INSERT INTO fixture_accepted_head/.test(batch[0].sql)){writeCalls++;if(drop&&out[0].length===1){drop=false;throw Error('synthetic lost append ACK');}}
  return out;};
 const opts={mode:'fixture',provider,runAtomic,key:Buffer.alloc(32,9),seedRaw:f.seed.raw,typedConfig:f.config};
 const first=await createAcceptedHeadReceiptAtomicFixture({...opts,initialize:true}),seed=await first.read(),floor0={sequence:seed.sequence,receipt:seed.receipt};
 const second=await createAcceptedHeadReceiptAtomicFixture({...opts,expected:floor0});
 armed=true;drop=true;const outcomes=await Promise.allSettled([first.accept(f.seed.raw,f.a),second.accept(f.seed.raw,f.b)]);armed=false;
 assert.equal(writeCalls,2);assert.equal(outcomes.filter(x=>x.status==='rejected'&&/lost append ACK/.test(x.reason.message)).length,1);assert.equal(outcomes.filter(x=>x.status==='fulfilled'&&x.value===false).length,1);
 const retained=await first.read();assert([f.a,f.b].includes(retained.raw));assert.equal(retained.sequence,1);const floor={sequence:retained.sequence,receipt:retained.receipt};
 await db.close();db=provider==='postgres'?new PGlite(path):new DatabaseSync(path);
 const fresh=await createAcceptedHeadReceiptAtomicFixture({...opts,expected:floor});assert.deepEqual(await fresh.read(),retained);assert.equal(await fresh.verifyHead(retained.head,retained.receipt),true);
 assert.equal(await fresh.accept(f.seed.raw,retained.raw===f.a?f.b:f.a),false);assert.equal(writeCalls,2);assert.equal(fresh.productionEligible,false);
 await physical([{sql:'DELETE FROM fixture_accepted_head WHERE seq=1',params:[]}]);await assert.rejects(fresh.read(),/accepted history unconfirmed/);await assert.rejects(createAcceptedHeadReceiptAtomicFixture({...opts,expected:floor}),/accepted history unconfirmed/);
 // A confirmed append advances its warm floor before any next read.
 const low=await createAcceptedHeadReceiptAtomicFixture({...opts,expected:floor0});assert.equal(await low.accept(f.seed.raw,f.a),true);
 await physical([{sql:'DELETE FROM fixture_accepted_head WHERE seq=1',params:[]}]);await assert.rejects(low.read(),/accepted history unconfirmed/);
 const checkTrigger=await createAcceptedHeadReceiptAtomicFixture({...opts,expected:floor0});
 if(provider==='postgres')await physical([
   {sql:"CREATE FUNCTION fixture_suppress_append() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.seq=1 THEN RETURN NULL; END IF; RETURN NEW; END; $$",params:[]},
   {sql:'CREATE TRIGGER suppress_append BEFORE INSERT ON fixture_accepted_head FOR EACH ROW EXECUTE FUNCTION fixture_suppress_append()',params:[]}]);
 else await physical([{sql:'CREATE TRIGGER suppress_append BEFORE INSERT ON fixture_accepted_head WHEN NEW.seq=1 BEGIN SELECT RAISE(IGNORE); END',params:[]}]);
 assert.equal(await checkTrigger.accept(f.seed.raw,f.a),false);assert.equal((await checkTrigger.read()).sequence,0);
 if(provider==='postgres')await physical([
   {sql:'DROP TRIGGER suppress_append ON fixture_accepted_head',params:[]},
   {sql:"CREATE FUNCTION fixture_delete_append() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.seq=1 THEN DELETE FROM fixture_accepted_head WHERE seq=1; END IF; RETURN NEW; END; $$",params:[]},
   {sql:'CREATE TRIGGER delete_append AFTER INSERT ON fixture_accepted_head FOR EACH ROW EXECUTE FUNCTION fixture_delete_append()',params:[]}]);
 else await physical([{sql:'DROP TRIGGER suppress_append',params:[]},{sql:'CREATE TRIGGER delete_append AFTER INSERT ON fixture_accepted_head WHEN NEW.seq=1 BEGIN DELETE FROM fixture_accepted_head WHERE seq=1; END',params:[]}]);
 await assert.rejects(checkTrigger.accept(f.seed.raw,f.a),/accepted history unconfirmed/);await assert.rejects(checkTrigger.read(),/accepted history unconfirmed/);
});

test('local synchronous accepted-head insert cannot confirm suppressed or immediately removed receipt',async t=>{
 const f=await fixture(t),db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key:Buffer.alloc(32,9),seedRaw:f.seed.raw,typedConfig:f.config,initialize:true});
 db.exec('CREATE TRIGGER suppress_head BEFORE INSERT ON fixture_accepted_head WHEN NEW.seq=1 BEGIN SELECT RAISE(IGNORE); END');
 assert.throws(()=>store.accept(f.seed.raw,f.a),/accepted history unconfirmed/);assert.equal(store.read().sequence,0);
 db.exec('DROP TRIGGER suppress_head; CREATE TRIGGER delete_head AFTER INSERT ON fixture_accepted_head WHEN NEW.seq=1 BEGIN DELETE FROM fixture_accepted_head WHERE seq=1; END');
 assert.throws(()=>store.accept(f.seed.raw,f.a),/accepted history unconfirmed/);
 assert.throws(()=>store.read(),/accepted history unconfirmed/);
});
async function nativeReceiptCopies(t,f){
 const directory=mkdtempSync(join(tmpdir(),'ytmr-native-copy-')),stores={};
 const handles=[];t.after(async()=>{for(const close of handles)await close();rmSync(directory,{recursive:true,force:true});});
 for(const [i,domain] of domains.entries()){
  const provider=domain==='Supabase'?'postgres':domain==='Cloudflare'?'d1':'turso',path=join(directory,provider==='postgres'?'pg':domain+'.sqlite'),key=Buffer.alloc(32,70+i);
  const open=()=>provider==='postgres'?new PGlite(path):new DatabaseSync(path);
  let db=open(),store,offline=false,lost=false,calls=0,seedCalls=0;
  handles.push(async()=>{await db.close();});
  const physical=async batch=>{
   if(provider==='postgres')return db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
   db.exec('BEGIN IMMEDIATE');try{const out=batch.map(({sql,params})=>params.length?db.prepare(sql).all(Object.fromEntries(params.map((v,j)=>[String(j+1),v]))):db.prepare(sql).all());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}
  };
  const runAtomic=async batch=>{
   if(batch.some(x=>/^CREATE TABLE fixture_accepted_head/.test(x.sql)))seedCalls++;
   const out=await physical(batch);
   if(lost&&batch.length===1&&/^INSERT INTO fixture_accepted_head/.test(batch[0].sql)&&out[0].length===1){lost=false;throw Error('lost native copy ACK');}
   return out;
  };
  const opts={mode:'fixture',provider,runAtomic,key,seedRaw:f.seed.raw,typedConfig:f.config};
  store=await createAcceptedHeadReceiptAtomicFixture({...opts,initialize:true});
  const floor=async()=>{if(offline)throw Error('copy offline');const {sequence,receipt}=await store.read();return{sequence,receipt};};
  stores[domain]={domain,identity:sha('typed-native-copy:'+domain),productionEligible:false,
   async read(){if(offline)throw Error('copy offline');return store.read();},
   async accept(before,after){if(offline)throw Error('copy offline');calls++;return store.accept(before,after);},
   offline(v){offline=v;},lose(){lost=true;},calls:()=>calls,seedCalls:()=>seedCalls,
   async reopen(expected){await db.close();db=open();store=await createAcceptedHeadReceiptAtomicFixture({...opts,expected});},floor,
   async corrupt(){await physical([{sql:provider==='postgres'?'UPDATE fixture_accepted_head SET receipt=$1 WHERE seq=1':'UPDATE fixture_accepted_head SET receipt=?1 WHERE seq=1',params:['0'.repeat(64)]}]);},
   async truncate(){await physical([{sql:'DELETE FROM fixture_accepted_head WHERE seq=1',params:[]}]);}
  };
 }
 return stores;
}
test('certified typed copies use three distinct local native archives, lost ACK and retained floor',async t=>{
 const f=await fixture(t),stores=await nativeReceiptCopies(t,f),p=f.make(),r=await p.propose(f.a,'1');assert.equal(r.status,'decided_fixture');
 const input={before:f.seed.raw,after:f.a,certificate:r},archive=x=>createCertifiedReceiptCopiesFixture({mode:'fixture',stores,verifyCertificate:x.verifyTypedArchiveRequest});
 const calls=()=>Object.values(stores).reduce((n,s)=>n+s.calls(),0),seeds=()=>Object.values(stores).reduce((n,s)=>n+s.seedCalls(),0);
 assert.equal((await archive(p).replicate({...input,after:f.b})).reason,'certificate_unconfirmed');assert.equal(calls(),0);assert.equal(seeds(),3);
 const tursoSeedFloor=await stores.Turso.floor();stores.Cloudflare.lose();stores.Turso.offline(true);
 const copy=await archive(p).replicate(input);assert.equal(copy.status,'verified_fixture_copies');assert.equal(copy.verifiedCopies,2);assert.equal(copy.applicationAck,false);assert.equal(copy.authorityGranted,false);assert.equal(copy.productionEligible,false);assert.equal(calls(),2);
 const floors={Cloudflare:await stores.Cloudflare.floor(),Supabase:await stores.Supabase.floor(),Turso:tursoSeedFloor};
 assert.equal(floors.Cloudflare.sequence,1);assert.equal(floors.Supabase.sequence,1);assert.equal(floors.Turso.sequence,0);
 f.reopen();for(const d of domains)await stores[d].reopen(floors[d]);assert.equal(seeds(),3);
 const fresh=f.make();assert.equal((await archive(fresh).verify(input)).verifiedCopies,2);assert.equal(calls(),2);
 // Independent voters remain mandatory even when native copies survive.
 f.holders.Cloudflare.offline(true);f.holders.Supabase.offline(true);assert.equal((await archive(fresh).verify(input)).reason,'certificate_unconfirmed');assert.equal(calls(),2);
 f.holders.Cloudflare.offline(false);f.holders.Supabase.offline(false);stores.Turso.offline(false);
 assert.equal((await archive(fresh).replicate(input)).verifiedCopies,3);assert.equal(calls(),3);assert.equal(seeds(),3);
 const newFloor=await stores.Turso.floor();assert.equal(newFloor.sequence,1);
 const adopted=await fresh.propose(f.b,'2');assert.equal(adopted.status,'conflict');assert.equal(adopted.value,f.a);
 assert.equal((await archive(fresh).verify(input)).reason,'certificate_unconfirmed');assert.equal((await archive(fresh).verify({...input,certificate:adopted})).verifiedCopies,3);assert.equal(calls(),3);
 await stores.Turso.corrupt();assert.equal((await archive(fresh).verify({...input,certificate:adopted})).reason,'copy_conflict');assert.equal(calls(),3);
 await assert.rejects(stores.Turso.reopen(newFloor),/accepted history unconfirmed/);assert.equal(seeds(),3);
 await stores.Cloudflare.truncate();await assert.rejects(stores.Cloudflare.read(),/accepted history unconfirmed/);
 await assert.rejects(stores.Cloudflare.reopen(floors.Cloudflare),/accepted history unconfirmed/);assert.equal(seeds(),3);
});

import {supplierElectionFixture,continuation,acknowledge} from './cloud-owner-continuity-fixture.mjs';
import failureDomains from './cloud-failure-domains.js';
test('conditional ongoing-owner model consumes actual native certified archive evidence, not supplier labels or a new election',async t=>{
 const f=await fixture(t),stores=await nativeReceiptCopies(t,f),p=f.make(),cert=await p.propose(f.a,'1');assert.equal(cert.status,'decided_fixture');
 const input={before:f.seed.raw,after:f.a,certificate:cert},archive=()=>createCertifiedReceiptCopiesFixture({mode:'fixture',stores,verifyCertificate:f.make().verifyTypedArchiveRequest});
 assert.equal((await archive().replicate(input)).verifiedCopies,3);const floors=Object.fromEntries(await Promise.all(domains.map(async d=>[d,await stores[d].floor()])));
 f.reopen();for(const d of domains)await stores[d].reopen(floors[d]);
 const evidence=async()=>{
  const v=await archive().verify(input),groups=new Set((v.copies||[]).filter(r=>r.state==='exact').map(r=>failureDomains.supplierGroupFor[r.domain]));
  // Distinct known labels are only a modeled independent-supplier condition;
  // the actual native reads prove local exact copies, not hosted independence.
  return {report:v,qualifiedModel:v.status==='verified_fixture_copies'&&v.verifiedCopies>=2&&groups.size>=2};
 };
 const clock=(now,uncertainty=10)=>({now,uncertainty,verified:true,continuityVerified:true});
 const choose=supplierElectionFixture({representative:'Supabase',supplierQualificationVerified:true});
 const operation={id:sha(f.codec.inspect(f.a).recordDigest),payloadDigest:sha(f.a)};
 const modelArgs=(owner,archiveQualified,nativeFenceVerified=false)=>{
  const issue=choose({quorum:{verified:true,domains:['Cloudflare','Supabase']},clock:clock(1000),prior:null,priorHistoryVerified:true,owner,epoch:1});
  assert.equal(issue.status,'lease_fixture');assert.equal(issue.productionEligible,false);
  return {lease:issue.lease,clock:clock(1500),owner,epoch:1,nativeFenceVerified,dataCurrent:true,authorization:{freshIndependentProof:true,expires:3000},
   journal:{canonicalDataRecoverable:archiveQualified,durabilityVerified:archiveQualified,commitTimeFenceVerified:nativeFenceVerified},operationMaxMs:100,operationBoundVerified:true,operation};
 };
 const setOffline=failed=>{for(const d of domains){const off=failed.includes(d);stores[d].offline(off);f.holders[d].offline(off);}};
 const good=await evidence();assert.equal(good.qualifiedModel,true);
 for(const owner of ['Neon','Supabase','Cloudflare D1','Turso']){
  // DB-instance-only loss: auxiliary archive/voters are still reachable.
  // No real timed writer fence was proved: actual path remains protected.
  const actual=modelArgs(owner,good.qualifiedModel,false);assert.equal(continuation(actual).status,'protected');
  // Pure hypothetical other safety prerequisites, never a runtime grant.
  const conditional={...actual,nativeFenceVerified:true,journal:{...actual.journal,commitTimeFenceVerified:true}};
  const permitted=continuation(conditional);assert.equal(permitted.status,'commit_check_fixture');assert.equal(permitted.authorityGranted,false);assert.equal(permitted.productionEligible,false);
  assert.equal(acknowledge({permit:permitted,receipt:null,materialized:false}).ack,false);
  assert.equal(continuation({...conditional,clock:clock(conditional.lease.end+20)}).status,'protected');
  assert.equal(choose({quorum:null,clock:clock(1500),prior:conditional.lease,priorHistoryVerified:true,owner,epoch:2}).status,'protected');
 }
 // Full/correlated provider loss cases: only each data survivor remains.
 for(const [owner,failed] of [['Neon',domains],['Supabase',['Cloudflare','Turso']],['Cloudflare D1',['Supabase','Turso']],['Turso',['Cloudflare','Supabase']]]){
  setOffline(failed);const x=await evidence();assert.equal(x.qualifiedModel,false);
  assert.equal(continuation(modelArgs(owner,x.qualifiedModel,true)).status,'protected');
 }
 // Two surviving logical voters/copies under one supplier are not enough.
 setOffline(['Cloudflare']);const correlated=await evidence();assert.equal(correlated.report.verifiedCopies,2);assert.equal(correlated.qualifiedModel,false);
 assert.equal(continuation(modelArgs('Supabase',correlated.qualifiedModel,true)).status,'protected');
 // Conservatively deny even if copies themselves survive but voter quorum is lost.
 setOffline([]);f.holders.Cloudflare.offline(true);f.holders.Supabase.offline(true);
 assert.equal((await evidence()).report.reason,'certificate_unconfirmed');
 setOffline([]);assert.equal((await evidence()).qualifiedModel,true);assert.equal(Object.values(stores).reduce((n,s)=>n+s.calls(),0),3);
});
