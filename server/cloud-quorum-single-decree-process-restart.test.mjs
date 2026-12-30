import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createIsolatedGenesisPin,isolatedGenesisVoterEmpty,isolatedGenesisVoterContract as transport} from './cloud-quorum-genesis-pin.mjs';
const NS='a'.repeat(64),GEN='b'.repeat(64),legacyReceiptDigest='c'.repeat(64);
const voters=['Cloudflare','Supabase','Turso'].map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
const hash=x=>createHash('sha256').update(x).digest('hex');
function lineage(label='real synthetic seal'){
 const cp={revision:'9007199254740993',digest:hash(label),schema:1,tables:18};
 const legacy={migrationId:'d'.repeat(64),witnessDigest:'e'.repeat(64),migrationWitnessDigest:'f'.repeat(64),retiredWitnessDigest:'9'.repeat(64),source:'Supabase',epoch:'19',checkpoint:cp};
 const retirement={namespace:NS,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:hash(n+label)}]))};
 const raw=JSON.stringify({version:3,namespace:NS,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null});
 return {genesisRaw:raw,bootstrapMarker:JSON.stringify({version:0,namespace:NS,phase:'bootstrap_ready',beforeDigest:legacy.retiredWitnessDigest,afterDigest:hash(raw)})};
}


import {createIsolatedPersistentDecreeAcceptor} from './cloud-quorum-single-decree-fixture.mjs';
import {mkdtempSync,rmSync,openSync,closeSync,lstatSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
function candidate(raw,target,id){
 const old=JSON.parse(raw);
 return JSON.stringify({...old,index:'2',phase:'pending',epoch:'21',owner:target,transfer:{id:hash(id),from:null,target,priorEpoch:old.epoch,checkpoint:old.checkpoint}});
}
function directory(t){
 const dir=mkdtempSync(join(tmpdir(),'ytmr-decree-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
const moduleURL=name=>JSON.stringify(new URL(name,import.meta.url).href);
function child(input){
 const program=`
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createIsolatedGenesisPin} from ${moduleURL('./cloud-quorum-genesis-pin.mjs')};
import {createIsolatedNativeGenesisVoter} from ${moduleURL('./cloud-quorum-native-genesis-fixture.mjs')};
import {createIsolatedPersistentDecreeAcceptor,createIsolatedSingleDecree} from ${moduleURL('./cloud-quorum-single-decree-fixture.mjs')};
const {config,directory,mode,preferred,counter,previous}=JSON.parse(readFileSync(0,'utf8'));
const proof={genesisRaw:config.genesisRaw,legacyReceiptDigest:config.legacyReceiptDigest,bootstrapMarker:config.bootstrapMarker};
const pins={},acceptors={};
for(const v of config.voters){
 const g=await createIsolatedNativeGenesisVoter({engine:v.domain==='Supabase'?'pglite':'sqlite',...config,domain:v.domain});pins[v.domain]=g.adapter();
 acceptors[v.domain]=createIsolatedPersistentDecreeAcceptor({...config,domain:v.domain,directory,mode}).adapter();
}
const read=()=>Promise.all(config.voters.map(v=>acceptors[v.domain].read()));
const before=await read();
if(mode==='resume'){
 assert.deepEqual(before,previous);
 for(const v of config.voters)assert.equal(await acceptors[v.domain].prepare({round:'4',proposer:'0'.repeat(64)}),null);
}
// This synthetic genesis pin is recreated identically in each child.
// Only the separate SQLite acceptor records are persisted and tested.
const verifyRetired=async()=>proof,pin=createIsolatedGenesisPin({...config,stores:pins,verifyRetired});
assert.equal((await pin.pin()).status,'genesis_pinned_fixture');
const p=createIsolatedSingleDecree({...config,acceptors,verifyRetired,verifyGenesisPin:()=>pin.verify()});
const result=await p.propose(preferred,counter);assert.equal(result.status,'decided_fixture');
const after=await read();
writeFileSync(1,JSON.stringify({pid:process.pid,before,after,result}));
// Real separate process termination, intentionally no explicit DB close.
process.exit(0);
`;
 const run=spawnSync(process.execPath,['--input-type=module','-e',program],{input:JSON.stringify(input),encoding:'utf8',timeout:60000,maxBuffer:1024*1024});
 assert.equal(run.error,undefined);assert.equal(run.status,0,run.stderr);return JSON.parse(run.stdout);
}
test('native file-backed isolated acceptors retain promises and accepted value across two actual Node processes',t=>{
 const dir=directory(t),proof={...lineage(),legacyReceiptDigest},config={namespace:NS,generation:GEN,voters,...proof};
 const first=candidate(proof.genesisRaw,'Supabase','first'),other=candidate(proof.genesisRaw,'Turso','other');
 const a=child({config,directory:dir,mode:'initialize',preferred:first,counter:'5'});
 assert.equal(a.result.value,first);assert.equal(a.result.authorityGranted,false);
 for(const raw of a.after){const x=JSON.parse(raw);assert.equal(x.promise.round,'5');assert.equal(x.accepted.ballot.round,'5');assert.equal(x.accepted.value,first);}
 const b=child({config,directory:dir,mode:'resume',preferred:other,counter:'6',previous:a.after});
 assert(Number.isSafeInteger(a.pid)&&Number.isSafeInteger(b.pid));assert.deepEqual(b.before,a.after);assert.equal(b.result.value,first);assert.equal(b.result.adopted,true);assert.equal(b.result.authorityGranted,false);
 for(const raw of b.after){const x=JSON.parse(raw);assert.equal(x.promise.round,'6');assert.equal(x.accepted.ballot.round,'6');assert.equal(x.accepted.value,first);}
});
test('persistent fixture never provisions missing state on resume or reinitializes an existing slot',async t=>{
 const dir=directory(t),config={namespace:NS,generation:GEN,voters,...lineage(),legacyReceiptDigest,directory:dir,domain:'Cloudflare'};
 assert.throws(()=>createIsolatedPersistentDecreeAcceptor({...config,mode:'resume'}));
 assert.throws(()=>lstatSync(join(dir,'Cloudflare.sqlite')));
 const holder=createIsolatedPersistentDecreeAcceptor({...config,mode:'initialize'}),a=holder.adapter();
 const promise={round:'9',proposer:'6'.repeat(64)},value=candidate(config.genesisRaw,'Supabase','one');
 await a.prepare(promise);await a.accept(promise,value);const before=await a.read();holder.close();
 assert.throws(()=>createIsolatedPersistentDecreeAcceptor({...config,mode:'initialize'}));
 assert.throws(()=>createIsolatedPersistentDecreeAcceptor({...config,mode:'resume',generation:'7'.repeat(64)}));
 const fresh=createIsolatedPersistentDecreeAcceptor({...config,mode:'resume'});try{assert.equal(await fresh.adapter().read(),before);}finally{fresh.close();}
 // Explicit incomplete genesis from interrupted initialization cannot be
 // silently converted into an empty voter: it is an unavailable fixture.
 const path=join(dir,'Turso.sqlite');closeSync(openSync(path,'wx',0o600));
 assert.throws(()=>createIsolatedPersistentDecreeAcceptor({...config,domain:'Turso',mode:'resume'}));
 assert.equal(lstatSync(path).size,0);
});

