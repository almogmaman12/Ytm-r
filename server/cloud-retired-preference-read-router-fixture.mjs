// Default-off, isolated provider-neutral read boundary. Only existing,
// already materialized preference decision from the accepted V3 journal.
// No arbitrary named operation, write, repair, election, archive bootstrap,
// legacy retirement, production eligibility, auth grant or application ACK.
import {createHash} from 'node:crypto';
import {createCommittedLineageDiagnosticFixture} from './cloud-committed-lineage-diagnostic-fixture.mjs';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
import {isPgRetiredPreferenceReadFixture} from './cloud-pg-v3-fixture.mjs';
import {isV3AcceptedSlotFixture} from './cloud-v3-accepted-slot-fixture.mjs';
import {createV3PreferenceJournalFixture,compoundPreferenceContract} from './cloud-v3-preference-journal-fixture.mjs';
import portable from './cloud-portable.js';
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const fields=['sequence','pin','receipt'],pinFields=['sequence','receipt','recordDigest','decisionDigest'];
const validHead=h=>exact(h,fields)&&exact(h.pin,pinFields)&&Number.isSafeInteger(h.sequence)&&h.sequence>0&&h.sequence<=2&&h.pin.sequence===h.sequence&&[h.receipt,h.pin.receipt,h.pin.recordDigest,h.pin.decisionDigest].every(hex);
const fail=()=>Error('Archived preference read unconfirmed');
const result=(status,reason,extra={})=>Object.freeze({status,reason,...extra,productionEligible:false,authorityGranted:false,applicationAck:false});
const grants=new WeakMap(),readRouters=new WeakMap();
export const retiredPreferenceReadRouterScope=value=>readRouters.get(value);
// Only a router-created, currently live, one-shot read grant may reach the
// separate native read path. No raw witness or writer capability is returned.
export async function verifyRetiredPreferenceReadGrant(grant,phase){
 const g=grants.get(grant);if(!g||!g.live)throw fail();
 if(phase==='open'&&!g.opened){g.opened=true;return structuredClone(g.proof);}
 if(phase!=='confirm'||!g.opened||g.confirming)throw fail();
 g.confirming=true;const p=await g.verify();if(!g.live||!eq(p,g.proof))throw fail();g.confirmed=true;return structuredClone(p);
}
export function createRetiredPreferenceReadRouterFixture({mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,expectedAuthorityRaw,expectedAuthorityDigest,expectedAcceptedHead,journalConfig,acceptedSlot,readRetainedHead,native,original,archives,authorityStore,journalStore,timeoutMs=10000}={}){
 if(mode!=='fixture'||!hex(namespace)||!hex(expectedAuthorityDigest)||typeof expectedAuthorityRaw!=='string'||sha(expectedAuthorityRaw)!==expectedAuthorityDigest||!validHead(expectedAcceptedHead)||!isV3AcceptedSlotFixture(acceptedSlot)||typeof readRetainedHead!=='function'||!isPgRetiredPreferenceReadFixture(native)||native?.transport!==isolatedTransportContract||native.productionEligible!==false||typeof native.readRetiredPinnedPreferencesFixture!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1200||timeoutMs>10000)throw fail();
 const s=validateAuthorityRecord(expectedAuthorityRaw,namespace);
 if(s.phase!=='active'||!['Neon','Supabase'].includes(s.owner))throw fail(); // current native accepted-slot contract only qualifies PG fixtures
 const claim={namespace,migrationId:s.legacy.migrationId,epoch:s.epoch,transferId:s.transfer.id,target:s.owner,priorEpoch:s.transfer.priorEpoch,checkpoint:s.transfer.checkpoint};
 const codec=createV3PreferenceJournalFixture(journalConfig);
 if(codec.binding.contract!==compoundPreferenceContract||!eq(codec.binding.claim,claim))throw fail();
 const expected=structuredClone(expectedAcceptedHead),lineage=createCommittedLineageDiagnosticFixture({mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,expectedAuthorityDigest,original,archives,authorityStore,journalStore,timeoutMs:Math.floor(timeoutMs/3)});
 let busy=false,terminated=false;
 const verified=x=>x?.status==='committed_lineage_matches_fixture_pin'&&x.reason===null&&['original','archive','mixed_verified'].includes(x.receiptSource)&&x.productionEligible===false&&x.authorityGranted===false&&x.applicationAck===false;
 async function read(){
  if(terminated||busy)return result('protected','busy_or_quarantined');busy=true;
  const start=performance.now();let timer,grant,record;const live=()=>{const elapsed=performance.now()-start;if(terminated||!Number.isFinite(elapsed)||elapsed<0||elapsed>=timeoutMs)throw fail();};
  try{
   const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),timeoutMs);});
   const bounded=async fn=>{live();const v=await Promise.race([Promise.resolve().then(fn),timeout]);live();return v;};
   async function verify(){
    if(!verified(await bounded(()=>lineage.inspect())))throw fail();
    const head=await bounded(readRetainedHead);if(!eq(head,expected))throw fail();
    const a=await bounded(()=>acceptedSlot.read());
    if(!exact(a,['head','entries','productionEligible','applicationAck','authorityGranted'])||!eq(a.head,expected)||a.productionEligible!==false||a.applicationAck!==false||a.authorityGranted!==false)throw fail();
    const decision=codec.verify(a.entries,expected.pin);
    if(!eq(decision.claim,claim)||decision.effect.after.scope!==codec.binding.scope||decision.proof.schema!==portable.schemaVersion||decision.proof.tables!==Object.keys(portable.schemas).length||BigInt(decision.proof.revision)<BigInt(s.checkpoint.revision))throw fail();
    if(!eq(await bounded(readRetainedHead),expected)||!verified(await bounded(()=>lineage.inspect())))throw fail();
    const pin={namespace,provider:s.owner,migrationId:claim.migrationId,transferId:claim.transferId,epoch:claim.epoch,checkpointDigest:claim.checkpoint.digest,revision:decision.proof.revision,scope:codec.binding.scope,rowDigest:sha(JSON.stringify(decision.effect.after))};
    return {claim:structuredClone(claim),floor:structuredClone(decision.proof),pin,acceptedPin:structuredClone(expected.pin)};
   }
   const proof=await verify();
   grant=Object.freeze({});record={proof,verify,live:true,opened:false,confirming:false,confirmed:false};grants.set(grant,record);
   const observed=await bounded(()=>native.readRetiredPinnedPreferencesFixture(grant));
   if(!exact(observed,['status','row','productionEligible','authorityGranted','applicationAck'])||observed.status!=='verified_fixture_row'||observed.productionEligible!==false||observed.authorityGranted!==false||observed.applicationAck!==false||observed.row?.scope!==proof.pin.scope||sha(JSON.stringify(observed.row))!==proof.pin.rowDigest||record.confirmed!==true)throw fail();
   return result('retired_preference_read_verified_fixture',null,{row:Object.freeze(structuredClone(observed.row)),revision:proof.floor.revision});
  }catch{terminated=true;return result('protected','proof_unconfirmed');}
  finally{if(record)record.live=false;if(grant)grants.delete(grant);clearTimeout(timer);busy=false;}
 }
 const router=Object.freeze({read,productionEligible:false,authorityGranted:false,applicationAck:false});
 readRouters.set(router,codec.binding.scope);return router;
}
