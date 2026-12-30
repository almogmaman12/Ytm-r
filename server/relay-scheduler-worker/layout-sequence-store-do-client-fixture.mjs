// Node-only local stub adapter, never a network/cloud endpoint.
import {validateIsolatedLayoutSequenceRecord,validateIsolatedLayoutSequenceAppend,isolatedLayoutSequenceContract} from '../cloud-layout-decision-sequence-fixture.mjs';
import {fixtureSequencePath,fixtureSequenceLimits,boundedFixtureSequenceBody,fixtureSequenceRequestSignature,fixtureSequenceResponseAuthentic} from './layout-sequence-store-do-fixture.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
export function localLayoutSequenceStore({stub,identity,rootKey,config,seed,nonceFactory,now=Date.now}={}){
 if(typeof stub?.fetch!=='function'||typeof nonceFactory!=='function'||!exact(identity,['namespace','generation','bindingDigest','objectId'])||
    !Object.values(identity).every(hex)||identity.namespace!==config.namespace||identity.generation!==config.generation||identity.bindingDigest!==seed.bindingDigest||!hex(rootKey))throw Error('Local sequence fixture identity');
 const i=Object.freeze({...identity});
 // Preserve exact fixture inputs independently. The private Buffer copy is
 // never exposed; fixture validators rederive every canonical effect.
 const c=Object.freeze({...config,baseProof:Object.freeze({...config.baseProof}),key:Buffer.from(config.key)});
 const s=JSON.parse(JSON.stringify(seed));
 validateIsolatedLayoutSequenceRecord(c,s,s.raw);
 async function send(op,fields,ctx){
  const nonce=nonceFactory(),timestamp=String(now()),raw=JSON.stringify({...i,op,...fields});
  if(!hex(nonce)||!/^\d{13}$/.test(timestamp)||Buffer.byteLength(raw)>fixtureSequenceLimits.body)throw Error('Sequence request bound');
  const r=await stub.fetch('https://fixture.invalid'+fixtureSequencePath,{method:'POST',headers:{'Content-Type':'application/json','x-sequence-timestamp':timestamp,'x-sequence-nonce':nonce,'x-sequence-signature':fixtureSequenceRequestSignature(rootKey,i,timestamp,nonce,raw)},body:raw,signal:ctx?.signal});
  if(r.status!==200||r.redirected)throw Error('Sequence transport unconfirmed');
  const body=await boundedFixtureSequenceBody(r);
  if(!fixtureSequenceResponseAuthentic(rootKey,i,nonce,body,r.headers.get('x-sequence-signature')))throw Error('Sequence response unauthenticated');
  const v=JSON.parse(body);
  if(JSON.stringify(v)!==body||!exact(v,['version','namespace','generation','bindingDigest','objectId','op','nonce','value','productionEligible'])||
    v.version!==1||!Object.keys(i).every(k=>v[k]===i[k])||v.op!==op||v.nonce!==nonce||v.productionEligible!==false)throw Error('Sequence response invalid');
  if(op==='read'){if(typeof v.value!=='string'||Buffer.byteLength(v.value)>fixtureSequenceLimits.raw)throw Error('Sequence raw bound');validateIsolatedLayoutSequenceRecord(c,s,v.value);return v.value;}
  if(typeof v.value!=='boolean')throw Error('Sequence CAS unconfirmed');return v.value;
 }
 return Object.freeze({transport:isolatedLayoutSequenceContract,bindingDigest:i.bindingDigest,productionEligible:false,
  read:ctx=>send('read',{},ctx),
  cas:(before,after,ctx)=>{if(typeof before!=='string'||typeof after!=='string'||Buffer.byteLength(before)>fixtureSequenceLimits.raw||Buffer.byteLength(after)>fixtureSequenceLimits.raw)throw Error('Sequence raw bound');validateIsolatedLayoutSequenceAppend(c,s,before,after);return send('cas',{before,after},ctx);}
 });
}

