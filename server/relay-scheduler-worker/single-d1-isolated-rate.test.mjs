import {test} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {singleD1RateProof,validateSingleD1RateProof,wrapSingleD1RateEnv,rateRootName} from './single-d1-isolated-rate.mjs';
import {singleD1AuthorityBindings,singleD1QualificationBindings} from './single-d1-qualification-worker.mjs';
const h=x=>createHash('sha256').update(x).digest('hex'),root=h('synthetic private rate root');
function fixture(id,bindings=singleD1QualificationBindings,secret=root,shared=new Map()){
 const p={qualificationId:id,authorityPinDigest:h('authority pin'),appPinDigest:h('app pin')},raw=JSON.stringify(p),seen=[];
 const limiter={limit:async({key})=>{seen.push(key);const n=shared.get(key)||0;shared.set(key,n+1);return {success:n===0};}};
 const e=Object.fromEntries(bindings.map(k=>[k,undefined]));
 Object.assign(e,{SINGLE_D1_PLAN_RAW:raw,SINGLE_D1_PLAN_DIGEST:h(raw),NATIVE_APP_LOG_PIN_DIGEST:p.appPinDigest,[rateRootName]:secret,NATIVE_AUTHORITY_RATE_LIMITER:limiter,NATIVE_APP_LOG_RATE_LIMITER:limiter});
 for(const k of ['SINGLE_D1_TOKEN','NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'])e[k]=h(k);
 return {p,e,seen,shared,bindings};
}
test('private counter facade preserves fixture binding shape, exact role pins and isolates shared numeric counters across channels/runs',async()=>{
 const id=h('run 1'),shared=new Map(),a=fixture(id,singleD1QualificationBindings,root,shared),b=fixture(h('run 2'),singleD1QualificationBindings,root,shared),c=fixture(id,singleD1AuthorityBindings,root,shared);
 const q=wrapSingleD1RateEnv(a.e,a.bindings),other=wrapSingleD1RateEnv(b.e,b.bindings),authority=wrapSingleD1RateEnv(c.e,c.bindings);
 assert.deepEqual(Object.keys(q.env).sort(),[...a.bindings].sort());assert.equal(Object.hasOwn(q.env,rateRootName),false);assert.deepEqual(q.proof,authority.proof);assert.deepEqual(q.proof,singleD1RateProof(root,id));validateSingleD1RateProof(q.proof,id);
 const native='native-authority:'+a.p.authorityPinDigest,app='native-app-log:'+a.p.appPinDigest,admin='single-d1-qualification:'+id;
 shared.set(native,999);shared.set(app,999);shared.set(admin,999);
 assert.equal((await q.env.NATIVE_AUTHORITY_RATE_LIMITER.limit({key:admin})).success,true);
 assert.equal((await q.env.NATIVE_AUTHORITY_RATE_LIMITER.limit({key:native})).success,true);
 assert.equal((await q.env.NATIVE_APP_LOG_RATE_LIMITER.limit({key:app})).success,true);
 assert.equal((await other.env.NATIVE_AUTHORITY_RATE_LIMITER.limit({key:native})).success,true);
 assert.equal((await authority.env.NATIVE_AUTHORITY_RATE_LIMITER.limit({key:native})).success,false);
 assert.equal(new Set([...a.seen,...b.seen]).size,4);assert.ok(a.seen.every(k=>k.startsWith('ytmr-single-d1-isolated-rate-v1:')&& ![native,app,admin].includes(k)));
 assert.notDeepEqual(q.proof,other.proof);assert.ok(!JSON.stringify(q.proof).includes(root));
 for(const x of [{key:app},{key:native,delta:2},{key:'untrusted caller'}])await assert.rejects(q.env.NATIVE_AUTHORITY_RATE_LIMITER.limit(x));
 await assert.rejects(q.env.NATIVE_APP_LOG_RATE_LIMITER.limit({key:admin}));assert.equal(a.seen.length,3);
});
test('root/plan binding drift, unknown env and legacy proof fail closed without provider call',()=>{
 const id=h('run'),f=fixture(id);
 for(const changed of [{...f.e,[rateRootName]:f.e.SINGLE_D1_TOKEN},{...f.e,SINGLE_D1_PLAN_DIGEST:h('other')},{...f.e,NATIVE_APP_LOG_PIN_DIGEST:h('wrong')},{...f.e,OTHER:'unexpected'}])assert.throws(()=>wrapSingleD1RateEnv(changed,f.bindings));
 assert.throws(()=>validateSingleD1RateProof({...singleD1RateProof(root,id),format:'old'},id));assert.throws(()=>validateSingleD1RateProof(singleD1RateProof(root,id),h('other')));assert.equal(f.seen.length,0);
});
