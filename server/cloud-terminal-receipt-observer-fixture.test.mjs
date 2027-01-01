import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import portable from './cloud-portable.js';
import {createTerminalReceiptObserverFixture as create,terminalReceiptObserverTransport as transport,terminalReceiptTransportUnavailable as unavailable} from './cloud-terminal-receipt-observer-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),raw=JSON.stringify,ptr=x=>({digest:sha(x),raw:x});
const namespace='a'.repeat(64),migrationId='b'.repeat(64),schema=portable.schemaVersion;
const legacy=raw({source:'Neon',epoch:7,ready:true,cursor:'1000',digest:'c'.repeat(64),verifiedAt:123,tables:18,history:[]});
const checkpoint={revision:'1000',digest:'d'.repeat(64),schema,tables:18};
const candidate=raw({version:2,mode:'migration_read_only',source:'Neon',epoch:'8',ready:false,legacyBody:legacy,portable:{epoch:'7',...checkpoint},migrationId,createdAt:124});
const retired=raw({...JSON.parse(candidate),mode:'retired_read_only'});
const l={migrationId,witnessDigest:sha(legacy),migrationWitnessDigest:sha(candidate),retiredWitnessDigest:sha(retired),source:'Neon',epoch:'7',checkpoint};
// Reconstruct the exact synthetic terminal floor for each native PG
// provider from the immutable legacy + migration + retirement lineage.
// Provider identity is part of the digest; a placeholder or swapped hash
// cannot stand in for a retained native retirement proof.
const nativeFloor={epoch:'8',revision:'1000',phase:'retired_v2:'+migrationId,digest:JSON.parse(legacy).digest};
const floors=Object.fromEntries(['Neon','Supabase'].map(provider=>[provider,{
 epoch:nativeFloor.epoch,phase:nativeFloor.phase,checkpointDigest:checkpoint.digest,
 proofDigest:sha(raw({namespace,provider,retiredWitnessDigest:sha(retired),native:nativeFloor,canonical:checkpoint}))
}]));
const retirement={namespace,migrationId,legacyWitnessDigest:l.witnessDigest,migrationWitnessDigest:l.migrationWitnessDigest,retiredWitnessDigest:l.retiredWitnessDigest,legacySource:'Neon',legacyEpoch:'7',retiredEpoch:'8',checkpoint,floors};
const genesisRaw=raw({version:3,namespace,index:'1',phase:'retired_read_only',epoch:'8',owner:null,legacy:l,retirement,checkpoint,transfer:null});
const bootstrapMarker=raw({version:0,namespace,phase:'bootstrap_ready',beforeDigest:sha(retired),afterDigest:sha(genesisRaw)});
const committed=raw({version:1,namespace,sequence:'3',phase:'migration_committed',legacy:ptr(legacy),proposal:ptr(candidate)});
const pending=raw({...JSON.parse(committed),sequence:'2',phase:'pending'});
const otherCandidate=raw({...JSON.parse(candidate),migrationId:'e'.repeat(64)});
const alternate=raw({...JSON.parse(committed),proposal:ptr(otherCandidate)});
const domains=['Cloudflare','Supabase','Turso'];
function fixtures(t){
 const directory=mkdtempSync(join(tmpdir(),'ytmr-terminal-receipt-'));
 const stores={};
 for(const domain of ['legacy-original',...domains]){
  const path=join(directory,domain+'.sqlite');let db=new DatabaseSync(path),failure=null,reads=0,afterRead=null;
  db.exec('CREATE TABLE terminal(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');db.prepare('INSERT INTO terminal VALUES(1,?)').run(committed);
  const snapshot=()=>db.prepare('SELECT body FROM terminal WHERE id=1').get()?.body;
  stores[domain]={namespace,transport,failureDomain:domain,identity:sha(domain),productionEligible:false,
   async read({signal}){reads++;if(failure==='hang'){await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));}
    if(failure)throw Object.assign(Error('fixture unavailable'),{code:failure});const value=snapshot();afterRead?.();return value;},
   set failure(v){failure=v;},set afterRead(v){afterRead=v;},get reads(){return reads;},snapshot,
   replace(value){db.prepare('UPDATE terminal SET body=? WHERE id=1').run(value);},remove(){db.exec('DELETE FROM terminal');},reopen(){db.close();db=new DatabaseSync(path);},close(){db.close();}};
 }
 t.after(()=>{Object.values(stores).forEach(s=>s.close());rmSync(directory,{recursive:true,force:true});});
 const original=stores['legacy-original'],archives=Object.fromEntries(domains.map(d=>[d,stores[d]]));
 const make=(extra={})=>create({mode:'fixture',namespace,legacyReceiptDigest:sha(committed),bootstrapMarker,genesisRaw,original,archives,timeoutMs:500,...extra});
 return {make,original,archives,stores};
}
test('read-only original and exact archive quorum survive real SQLite close/reopen, unchanged rows and no authority or ACK',async t=>{
 const {make,original,archives,stores}=fixtures(t);let o=make();
 assert.equal((await o.observe()).status,'original_receipt_verified_fixture');assert.equal(archives.Cloudflare.reads,0);
 original.failure=unavailable;archives.Turso.failure=unavailable;
 for(const s of Object.values(stores))s.reopen();o=make();
 const report=await o.observe();assert.deepEqual(report,{status:'archived_receipt_verified_fixture',reason:null,verifiedCopies:2,productionEligible:false,authorityGranted:false,applicationAck:false});
 assert.equal(archives.Cloudflare.reads,2);assert.equal(archives.Supabase.reads,2);
 assert.equal(original.reads,4); // initial 2 plus classified first/final
 for(const s of Object.values(stores))assert.equal(s.snapshot(),committed);
 assert.deepEqual(Object.keys(o).sort(),['applicationAck','authorityGranted','observe','productionEligible']);
});
test('generic failure or actual deadline never enters original fallback; explicit outage with insufficient matching copies rejects',async t=>{
 const {make,original,archives}=fixtures(t);const o=make({timeoutMs:100});
 original.failure='UNKNOWN';assert.equal((await o.observe()).reason,'read_unconfirmed');assert.equal(archives.Cloudflare.reads,0);
 original.failure='hang';assert.equal((await o.observe()).reason,'read_unconfirmed');assert.equal(archives.Cloudflare.reads,0);
 original.failure=unavailable;archives.Cloudflare.failure=unavailable;archives.Supabase.failure=unavailable;
 assert.deepEqual(await o.observe(),{status:'protected',reason:'archive_quorum_unconfirmed',verifiedCopies:1,productionEligible:false,authorityGranted:false,applicationAck:false});
 archives.Cloudflare.failure='UNKNOWN';assert.equal((await o.observe()).reason,'read_unconfirmed');
});
test('rollback, alternative exact-format receipt, missing row, invalid bytes, and a returning stale original poison the reader',async t=>{
 const {make,original,archives}=fixtures(t);
 for(const bad of [pending,alternate,'not json']){const o=make();original.replace(bad);assert.equal((await o.observe()).reason,'receipt_conflict');original.replace(committed);original.failure=unavailable;const n=archives.Cloudflare.reads;assert.equal((await o.observe()).reason,'receipt_conflict');assert.equal(archives.Cloudflare.reads,n);original.failure=null;}
 original.failure=unavailable;archives.Turso.remove();const o=make();assert.equal((await o.observe()).reason,'receipt_conflict');
 // Returning primary may never override a successful matching archive.
 const another=make();archives.Turso.failure=unavailable;archives.Supabase.afterRead=()=>{original.replace(pending);original.failure=null;};
 assert.equal((await another.observe()).reason,'receipt_conflict');original.replace(committed);assert.equal((await another.observe()).reason,'receipt_conflict');
});
test('no stale/cross-binding or alias identity, independent pinned receipt digest and marker required',async t=>{
 const {make,original,archives}=fixtures(t);
 assert.throws(()=>make({archives:{...archives,Turso:{...archives.Turso,identity:archives.Supabase.identity}}}),/conflict/);
 assert.throws(()=>make({bootstrapMarker:raw({...JSON.parse(bootstrapMarker),beforeDigest:'0'.repeat(64)})}),/conflict/);
 assert.throws(()=>make({namespace:'f'.repeat(64)}));
 const o=make({legacyReceiptDigest:sha(alternate)});assert.equal((await o.observe()).reason,'receipt_conflict');assert.equal(original.snapshot(),committed);
});

test('forged native retirement floor digest is rejected even with a self-consistent outer genesis marker',async t=>{
 const {make,original,archives}=fixtures(t);
 for(const [provider,replacement] of [['Neon',floors.Supabase.proofDigest],['Supabase','0'.repeat(64)]]){
  const forged=JSON.parse(genesisRaw);forged.retirement.floors[provider].proofDigest=replacement;
  const forgedRaw=raw(forged),forgedMarker=raw({...JSON.parse(bootstrapMarker),afterDigest:sha(forgedRaw)});
  const observer=make({genesisRaw:forgedRaw,bootstrapMarker:forgedMarker});
  assert.equal((await observer.observe()).reason,'receipt_conflict');
  original.failure=unavailable;
  assert.equal((await observer.observe()).reason,'receipt_conflict');
  assert.equal(archives.Cloudflare.reads,0);
  original.failure=null;
 }
 assert.equal(original.snapshot(),committed);
});
