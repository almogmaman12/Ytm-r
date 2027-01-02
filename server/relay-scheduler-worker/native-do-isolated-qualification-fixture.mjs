// Deterministic fictional authority records. No app/user row, real room,
// provider resource identifier, or secret can enter the seed structure.
import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex'),raw=JSON.stringify;
export function fictionalDoAuthority(qualificationId){
 if(typeof qualificationId!=='string'||!/^[a-f0-9]{64}$/.test(qualificationId)||qualificationId==='0'.repeat(64))throw Error('Synthetic qualification ID required');
 const h=label=>sha(raw(['ytmr-isolated-hosted-do-v1',qualificationId,label]));
 const namespace=h('authority namespace'),generation=h('generation'),deploymentDigest=h('deployment'),cp={revision:'100',digest:h('checkpoint'),schema:1,tables:18};
 const legacy={migrationId:h('migration'),witnessDigest:h('witness'),migrationWitnessDigest:h('migration witness'),retiredWitnessDigest:h('retired witness'),source:'Supabase',epoch:'19',checkpoint:cp};
 const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Supabase',legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:h(n+' floor')}]))};
 const retired={version:3,namespace,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null};
 const pending={...retired,index:'2',phase:'pending',epoch:'21',owner:'Supabase',transfer:{id:h('transfer'),from:null,target:'Supabase',priorEpoch:'20',checkpoint:cp}};
 const active={...pending,index:'3',phase:'active'},sealed={...active,index:'4',phase:'sealed'};
 const ptr=x=>({index:x.index,epoch:x.epoch,digest:sha(raw(x)),raw:raw(x)});
 const j=(sequence,committed,proposal=null)=>raw({version:1,namespace,sequence:String(sequence),phase:proposal?'pending':'committed',committed:ptr(committed),proposal:proposal?ptr(proposal):null});
 const initial=[j(1,retired),j(2,retired,pending),j(3,pending),j(4,pending,active),j(5,active)];
 const nextPending={...sealed,index:'5',phase:'pending',epoch:'22',owner:'Neon',transfer:{id:h('second exact transfer'),from:'Supabase',target:'Neon',priorEpoch:'21',checkpoint:cp}};
 const nextActive={...nextPending,index:'6',phase:'active'};
 const transfer=[j(6,active,sealed),j(7,sealed),j(8,sealed,nextPending),j(9,nextPending),j(10,nextPending,nextActive),j(11,nextActive)];
 const ownerResources=Object.fromEntries(['Neon','Supabase','Cloudflare D1','Turso'].map(n=>[n,h(n+' synthetic resource')]));
 return {namespace,generation,deploymentDigest,cp,retired,active,initial,transfer,genesisDigest:sha(initial[0]),ownerResources,scope:h('fictional scope')};
}
