// Isolated committed-generation diagnostic only. This cannot substitute for
// the migration chain's original receipt gate, bootstrap/quorum admission,
// runtimeReadOnlyWitness, writer fencing, or application acknowledgements.
import {createHash} from 'node:crypto';
import {createReadOnlyWitness,validateAuthorityRecord,isolatedJournalTransportContract} from './cloud-witness-journal.mjs';
import {createTerminalReceiptObserverFixture} from './cloud-terminal-receipt-observer-fixture.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
export function createCommittedLineageDiagnosticFixture({mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,expectedAuthorityDigest,original,archives,authorityStore,journalStore,timeoutMs=6000}={}){
 if(mode!=='fixture'||!hex(expectedAuthorityDigest)||!Number.isSafeInteger(timeoutMs)||timeoutMs<400||timeoutMs>10000)throw Error('Isolated committed diagnostic dependencies required');
 // The expected generation digest is a retained trusted fixture input, not
 // inferred from either currently reachable authority/journal records.
 const budget=Math.floor(timeoutMs/4),observer=createTerminalReceiptObserverFixture({mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,original,archives,timeoutMs:budget});
 const view=store=>{
  if(store?.namespace!==namespace||store.transport!==isolatedJournalTransportContract||typeof store.failureDomain!=='string'||!store.failureDomain||typeof store.read!=='function')throw Error('Isolated committed diagnostic dependencies required');
  return Object.freeze({namespace,transport:isolatedJournalTransportContract,failureDomain:store.failureDomain,read:store.read.bind(store)});
 };
 const witness=createReadOnlyWitness({namespace,authorityStore:view(authorityStore),journalStore:view(journalStore),timeoutMs:budget});
 let busy=false;
 const result=(status,reason,receiptSource=null)=>Object.freeze({status,reason,receiptSource,productionEligible:false,authorityGranted:false,applicationAck:false});
 const verified=x=>x?.productionEligible===false&&x.authorityGranted===false&&x.applicationAck===false&&['original_receipt_verified_fixture','archived_receipt_verified_fixture'].includes(x.status);
 function matches(raw){
  const s=validateAuthorityRecord(raw,namespace);
  const reconstructed=JSON.stringify({version:3,namespace,index:'1',phase:'retired_read_only',epoch:s.retirement?.retiredEpoch,
   owner:null,legacy:s.legacy,retirement:s.retirement,checkpoint:s.legacy.checkpoint,transfer:null});
  return sha(raw)===expectedAuthorityDigest&&reconstructed===genesisRaw;
 }
 async function inspect(){
  if(busy)return result('protected','busy');busy=true;const start=performance.now();
  const time=()=>performance.now()-start<timeoutMs;
  try{
   const first=await observer.observe();if(!time()||!verified(first))return result('protected','terminal_receipt_unconfirmed');
   const a=await witness.read();if(!time()||!matches(a))return result('protected','committed_generation_unconfirmed');
   const last=await observer.observe();if(!time()||!verified(last))return result('protected','terminal_receipt_unconfirmed');
   const b=await witness.read();if(!time()||a!==b||!matches(b))return result('protected','committed_generation_unconfirmed');
   // No raw record, genesis proof, owner lease, capability or writable API is
   // returned. Multiple reads are not a distributed atomic or freshness proof.
   return result('committed_lineage_matches_fixture_pin',null,first.status===last.status?(first.status.startsWith('archived')?'archive':'original'):'mixed_verified');
  }catch{return result('protected','committed_generation_unconfirmed');}
  finally{busy=false;}
 }
 return Object.freeze({inspect,productionEligible:false,authorityGranted:false,applicationAck:false});
}
