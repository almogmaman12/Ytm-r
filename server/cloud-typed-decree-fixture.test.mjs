import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import {createIsolatedTypedHistorySlot,isolatedTypedHistorySeed} from './cloud-typed-effect-history-fixture.mjs';
import {createIsolatedPersistentDecreeAcceptor,createIsolatedSingleDecree,isolatedTypedDecreeBinding} from './cloud-quorum-single-decree-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),time=1800000000000;
const domains=['Cloudflare','Supabase','Turso'],voters=domains.map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of migration(schemaVersion,'turso'))db.exec(m.sql);
 const row=canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify({readAt:time-1,push:true,documents:false,calendar:true})});
 const {sql,params}=statements('turso','ytmr_ops_prefs_v1').upsert(row);db.prepare(sql).run(...params);
 const base=await checkpoint.inventory({provider:'turso',run:async list=>list.map(({sql,params})=>db.prepare(sql).all(...params))});
 const config={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:'12',digest:base.digest,schema:schemaVersion},firstTime:time,key:Buffer.alloc(32,8),maxEntries:3,maxBytes:128*1024};
 const seed=isolatedTypedHistorySeed(config,base),codec=createIsolatedTypedHistorySlot(config,seed.raw);
 const op=(id,readAt=time)=>{const i={operationId:id,scope,owner,expectedDigest:sha(row.data),readAt};return {...i,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(i))};};
 const a=codec.candidate('alert-mark-read',time,op('12345678-1234-4234-8234-123456789abc'));
 const b=codec.candidate('alert-mark-read',time,op('22345678-1234-4234-8234-123456789abc'));
 const configSlot={typedConfig:config,previousRaw:seed.raw,voters},binding=isolatedTypedDecreeBinding(configSlot);
 const directory=mkdtempSync(join(tmpdir(),'ytmr-decree-'));const holders={};
 function open(mode){for(const domain of domains)holders[domain]=createIsolatedPersistentDecreeAcceptor({...configSlot,domain,directory,mode});}
 function close(){for(const h of Object.values(holders))h.close();}
 open('initialize');t.after(()=>{close();rmSync(directory,{recursive:true,force:true});});
 let proof=true;
 const make=(override={})=>createIsolatedSingleDecree({...configSlot,acceptors:Object.fromEntries(domains.map(d=>[d,holders[d].adapter()])),
  verifyRetired:async()=>({...proof?{identity:binding.identity,previousRaw:seed.raw,membershipDigest:binding.membershipDigest}:{}}),
  verifyGenesisPin:async()=>({status:'typed_prefix_pinned_fixture',pinDigest:binding.pinDigest,confirmed:2,required:2,productionEligible:false,authorityGranted:false}),...override});
 return {a,b,codec,config,seed,base,binding,holders,make,reopen(){close();open('resume');},deny(){proof=false;}};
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
