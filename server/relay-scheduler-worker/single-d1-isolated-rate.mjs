// Hosted adapter only, not a production lane and not a change to the proven
// single-D1 native fixture. Private per-key isolation, not historical numeric
// namespace exclusivity. Provider's per-binding limiter is defense in depth.
import {createHash,createHmac} from 'node:crypto';
const sha=v=>createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const exact=(v,ks)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const fail=()=>Error('Single D1 private counter policy unconfirmed');
const must=v=>{if(v!==true)throw fail();};
export const rateRootName='SINGLE_D1_RATE_ROOT';
const channels=['admin','authority','application'];
const providerBindings=['NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER'];
const policy=Object.freeze({format:'ytmr-single-d1-rate-policy-v1',providerScope:'account-namespace-location-exact-key',keyAlgorithm:'HMAC-SHA256-independent-256-bit-root',precondition:'exact-native-pinned-key-before-prf',keyDomain:'YTM-SINGLE-D1-ISOLATED-RATE-KEY-V1',proofDomain:'YTM-SINGLE-D1-ISOLATED-RATE-PROOF-V1',prefix:'ytmr-single-d1-isolated-rate-v1:',channels:Object.freeze(channels),providerBindings:Object.freeze(providerBindings),limit:100,period:60});
export const singleD1RatePolicyDigest=()=>sha(JSON.stringify(policy));
export function singleD1RateIds(id){must(hex(id));const a=['authority','application'].map(c=>String(1000000+parseInt(sha('ytmr-single-d1-rate-v1:'+id+':'+c).slice(0,7),16)));must(new Set(a).size===2);return a;}
function root(secret,id){must(hex(secret)&&hex(id));return Buffer.from(secret,'hex');}
function derived(secret,id,channel){must(channels.includes(channel));return policy.prefix+createHmac('sha256',root(secret,id)).update(JSON.stringify([policy.keyDomain,id,channel])).digest('hex');}
export function singleD1RateProof(secret,id){const ids=singleD1RateIds(id),commitments=Object.fromEntries(channels.map(c=>[c,createHmac('sha256',root(secret,id)).update(JSON.stringify([policy.proofDomain,id,c,derived(secret,id,c)])).digest('hex')]));
 must(new Set(Object.values(commitments)).size===3);return {format:'ytmr-single-d1-rate-proof-v1',policyDigest:singleD1RatePolicyDigest(),namespaceIds:{authority:ids[0],application:ids[1]},commitments};}
export function validateSingleD1RateProof(proof,id){const ids=singleD1RateIds(id);must(exact(proof,['format','policyDigest','namespaceIds','commitments'])&&proof.format==='ytmr-single-d1-rate-proof-v1'&&proof.policyDigest===singleD1RatePolicyDigest()&&exact(proof.namespaceIds,['authority','application'])&&proof.namespaceIds.authority===ids[0]&&proof.namespaceIds.application===ids[1]&&exact(proof.commitments,channels)&&Object.values(proof.commitments).every(hex)&&new Set(Object.values(proof.commitments)).size===3);return proof;}
function config(env){
 const raw=env.SINGLE_D1_PLAN_RAW;must(typeof raw==='string'&&Buffer.byteLength(raw)<=262144&&hex(env.SINGLE_D1_PLAN_DIGEST)&&sha(raw)===env.SINGLE_D1_PLAN_DIGEST);
 const p=JSON.parse(raw);must(hex(p.qualificationId)&&hex(p.authorityPinDigest)&&hex(p.appPinDigest)&&env.NATIVE_APP_LOG_PIN_DIGEST===p.appPinDigest);
 must(hex(env[rateRootName])&&[env.SINGLE_D1_TOKEN,env.NATIVE_AUTHORITY_READ_KEY,env.NATIVE_AUTHORITY_CAS_KEY,env.NATIVE_APP_LOG_READ_KEY,env.NATIVE_APP_LOG_APPEND_KEY].every(v=>hex(v)&&v!==env[rateRootName]));
 return {p,secret:env[rateRootName]};
}
// Only these exact native key shapes enter the private limiter facade.
// Original fixture receives all original bindings and no additional secret.
export function wrapSingleD1RateEnv(env,originalBindings){
 must(exact(env,[...originalBindings,rateRootName]));const {p,secret}=config(env),out={...env};delete out[rateRootName];
 const fixed={admin:'single-d1-qualification:'+p.qualificationId,authority:'native-authority:'+p.authorityPinDigest,application:'native-app-log:'+p.appPinDigest};
 for(const [binding,allowed] of [[providerBindings[0],['admin','authority']],[providerBindings[1],['application']]]){
  const actual=env[binding];must(typeof actual?.limit==='function');
  out[binding]=Object.freeze({async limit(input){must(exact(input,['key']));const role=allowed.find(c=>fixed[c]===input.key);must(!!role);return actual.limit({key:derived(secret,p.qualificationId,role)});}});
 }
 return Object.freeze({env:Object.freeze(out),proof:singleD1RateProof(secret,p.qualificationId)});
}
