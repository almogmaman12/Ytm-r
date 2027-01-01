// Read-only synthetic continuity observation. The original legacy terminal
// receipt is allowed to be unavailable only through the existing exact
// archive diagnostic. Does not issue an election, native operation, lease,
// durable write receipt, application ACK, or production authorization.
import {createHash} from 'node:crypto';
import {createCommittedLineageDiagnosticFixture} from './cloud-committed-lineage-diagnostic-fixture.mjs';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
import portable from './cloud-portable.js';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const cpValid=p=>exact(p,['revision','digest','schema','tables'])&&int(p.revision)&&hex(p.digest)&&
 p.schema===portable.schemaVersion&&p.tables===Object.keys(portable.schemas).length;
const outcome=(status,reason,extra={})=>Object.freeze({status,reason,...extra,productionEligible:false,authorityGranted:false,applicationAck:false});
export function createRetiredNativeOwnerDiagnosticFixture({
 mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,expectedAuthorityRaw,expectedAuthorityDigest,
 expectedNativeFloor,native,original,archives,authorityStore,journalStore,timeoutMs=10000
}={}){
 if(mode!=='fixture'||!hex(namespace)||typeof expectedAuthorityRaw!=='string'||Buffer.byteLength(expectedAuthorityRaw)>16384||!hex(expectedAuthorityDigest)||
   sha(expectedAuthorityRaw)!==expectedAuthorityDigest||!cpValid(expectedNativeFloor)||native?.transport!==isolatedTransportContract||
   native.productionEligible!==false||typeof native.observeRetiredActiveFloorFixture!=='function'||
   !Number.isSafeInteger(timeoutMs)||timeoutMs<1200||timeoutMs>10000)throw Error('Invalid isolated native continuity proof');
 // Bind the exact independently retained authority bytes, never learn an
 // updated owner/epoch from an outage sample. The retained data floor is a
 // separate trusted artifact; raw native state cannot supply it.
 const s=validateAuthorityRecord(expectedAuthorityRaw,namespace),floor=Object.freeze(structuredClone(expectedNativeFloor));
 if(s.phase!=='active'||!['Neon','Supabase'].includes(s.owner)||BigInt(floor.revision)<BigInt(s.checkpoint.revision))
  throw Error('Invalid isolated native continuity proof');
 const claim=Object.freeze({namespace,migrationId:s.legacy.migrationId,epoch:s.epoch,transferId:s.transfer.id,target:s.owner,
  priorEpoch:s.transfer.priorEpoch,checkpoint:Object.freeze(structuredClone(s.transfer.checkpoint))});
 const budget=Math.floor(timeoutMs/3);
 const lineage=createCommittedLineageDiagnosticFixture({mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,expectedAuthorityDigest,
  original,archives,authorityStore,journalStore,timeoutMs:budget});
 const readNative=native.observeRetiredActiveFloorFixture.bind(native);
 const verified=r=>r?.status==='committed_lineage_matches_fixture_pin'&&r.reason===null&&
  ['archive','original','mixed_verified'].includes(r.receiptSource)&&r.productionEligible===false&&r.authorityGranted===false&&r.applicationAck===false;
 let busy=false;
 async function inspect(){
  if(busy)return outcome('protected','busy');busy=true;
  const started=performance.now();let timer;
  const remaining=()=>{const elapsed=performance.now()-started;if(!Number.isFinite(elapsed)||elapsed<0||elapsed>=timeoutMs)throw Error('Read-only proof expired');return true;};
  try{
   const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Read-only proof expired')),timeoutMs);});
   const bounded=async fn=>{remaining();const r=await Promise.race([Promise.resolve().then(fn),timeout]);remaining();return r;};
   const first=await bounded(()=>lineage.inspect());
   if(!verified(first))return outcome('protected','lineage_unconfirmed');
   // Actual native fixture locks its guard and scans the complete portable
   // schema. It sees only opaque exact claim/floor metadata; does not
   // consult the original terminal or independently write any row.
   if(await bounded(()=>readNative(structuredClone(claim),structuredClone(floor),'fixture'))!==true)
    return outcome('protected','native_floor_unconfirmed');
   const last=await bounded(()=>lineage.inspect());
   if(!verified(last))return outcome('protected','lineage_unconfirmed');
   // These are repeated observations, NOT a distributed atomic snapshot
   // or new ownership grant. Never return raw authority or a native claim.
   return outcome('retired_native_owner_matches_fixture_pins',null,{owner:s.owner,epoch:s.epoch,revision:floor.revision,
    receiptSource:first.receiptSource===last.receiptSource?first.receiptSource:'mixed_verified'});
  }catch{return outcome('protected','proof_unconfirmed');}
  finally{clearTimeout(timer);busy=false;}
 }
 return Object.freeze({inspect,productionEligible:false,authorityGranted:false,applicationAck:false});
}
