import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import layouts from './phone-layout.js';
import {createAcceptedHeadReceiptFixture} from './cloud-accepted-head-receipt-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
import {createIsolatedTypedHistorySlot,isolatedTypedHistorySeed} from './cloud-typed-effect-history-fixture.mjs';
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

test('warning typed certificate accepts one exact effect while archives remain blocked',async t=>{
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
 assert.deepEqual(await p.verifyTypedArchiveRequest(archive,r),{...archive,verified:false});
 f.reopen();const fresh=f.make();assert.equal(await fresh.verifyTypedCertificate(r),true);assert.deepEqual(await fresh.verifyTypedArchiveRequest(archive,r),{...archive,verified:false});
 const adopted=await fresh.propose(f.b,'2');assert.equal(adopted.status,'conflict');assert.equal(adopted.value,f.a);assert.equal(adopted.adopted,true);assert.equal(adopted.applicationAck,false);assert.equal(await fresh.verifyTypedCertificate(adopted),true);assert.equal(await fresh.verifyTypedCertificate(r),false);
 assert.deepEqual(await fresh.verifyTypedArchiveRequest(archive,adopted),{...archive,verified:false});
 const nextCodec=createIsolatedTypedHistorySlot(f.config,f.a),otherCodec=createIsolatedTypedHistorySlot(f.config,f.b);
 const prefs=JSON.parse(f.row.data);prefs.cloud.quota=true;
 const nextAt=time+1000,a={operationId:id,scope,owner,expectedDigest:sha(portable.canonicalJson(JSON.stringify(prefs))),readAt:nextAt};
 const next=nextCodec.candidate('alert-mark-read',nextAt,{...a,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(a))});
 assert.equal(nextCodec.inspect(next).identity.sequence,'2');assert.throws(()=>otherCodec.inspect(next));assert.equal(nextCodec.archiveQualified(next),false);
 f.holders.Supabase.offline(true);f.holders.Turso.offline(true);assert.equal(await f.make().verifyTypedCertificate(adopted),false);assert.equal((await f.make().propose(f.b,'3')).status,'blocked');
});

function receiptCopies(t,f){
 const directory=mkdtempSync(join(tmpdir(),'ytmr-copy-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const stores={};
 for(const [i,domain] of domains.entries()){
  const path=join(directory,domain+'.sqlite'),key=Buffer.alloc(32,40+i);
  let db=new DatabaseSync(path),store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key,seedRaw:f.seed.raw,initialize:true}),offline=false,lost=false,calls=0;
  t.after(()=>db.close());
  const floor=()=>{const {sequence,receipt}=store.read();return{sequence,receipt};};
  stores[domain]={domain,identity:sha('typed-copy:'+domain),productionEligible:false,
    async read(){if(offline)throw Error('copy offline');return store.read();},
    async accept(before,after){if(offline)throw Error('copy offline');calls++;const r=store.accept(before,after);if(lost){lost=false;throw Error('lost copy ACK');}return r;},
    offline(v){offline=v;},lose(){lost=true;},calls:()=>calls,
    reopen(expected){db.close();db=new DatabaseSync(path);store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key,seedRaw:f.seed.raw,expected});},floor,
    corrupt(){db.prepare('UPDATE fixture_accepted_head SET receipt=? WHERE seq=1').run('0'.repeat(64));}
  };
 }
 return stores;
}
for(const type of ['layout-update','alert-mark-read','layout-create','calendar-refresh']){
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
