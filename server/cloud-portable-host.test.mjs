import {createPortableHost} from './cloud-portable-host.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const key='a'.repeat(64), room='b'.repeat(64);
const device={id:'a'.repeat(16),hash:'c'.repeat(64),token:'d'.repeat(24),created:1,lastSeen:1};
const payload={devices:[device],calendar:[[room,{at:2,items:[]}]],subscriptions:[{url:'https://fcm.googleapis.com/fcm/send/x',roomKey:room,sent:{},keys:null}]};
const later=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve};};
function fixture(onClose=()=>{}){
  let generation=Object.freeze({owner:'Supabase',epoch:'1'}), usable=true, observer, data=structuredClone(payload);
  let finalFail=false, bootstrapFail=false, loadDelay=null, accountAllowed=true;
  const sends=[],closes=[],proofs=[];
  const runtime={productionEligible:false,matchesGeneration:g=>usable&&g===generation,
    onHostInvalidated:cb=>{observer=cb;return()=>{observer=null;};},
    async hostBootstrap(){
      const g=generation, snapshot=structuredClone(data);if(loadDelay)await loadDelay.promise;
      if(!usable||g!==generation||bootstrapFail)throw Error('unconfirmed bootstrap');
      return {generation:g,snapshot};
    },
    async withHostScope(g,f){
      if(!runtime.matchesGeneration(g))throw Error('unavailable');
      proofs.push('before');
      const result=await f({allowed:()=>accountAllowed});
      if(!runtime.matchesGeneration(g)||finalFail)throw Error('final proof unavailable');
      proofs.push('after');return result;
    }
  };
  const host=createPortableHost({runtime,closeSocket:(s,code,why)=>{closes.push({s,code,why});onClose(s);},
    send:(s,body)=>{sends.push({s,body});return true;},maxSessions:2});
  return {host,runtime,sends,closes,proofs,
    rotate(next=payload){const old=generation;generation=Object.freeze({owner:'Supabase',epoch:'2'});data=structuredClone(next);observer?.(old);},
    invalidate(){usable=false;observer?.(generation);}, finalFail:()=>{finalFail=true;},bootstrapFail:()=>{bootstrapFail=true;},
    delay:d=>loadDelay=d, permit:v=>accountAllowed=v, setData:v=>data=structuredClone(v)};
}
const auth={authenticate:async()=>true,authorize:async services=>services.allowed()};
test('disabled until complete startup and fresh final proof',async()=>{
 const f=fixture(),s={};
 assert.equal(await f.host.admit(s,auth),null);
 assert.equal(f.host.status().status,'protected');
 assert.equal(await f.host.refresh(key),true);
 assert.deepEqual(f.host.status(),{status:'verified_fixture',productionEligible:false,devices:1,calendar:1,subscriptions:1,sessions:0});
 const t=await f.host.admit(s,auth);assert.ok(t);
 assert.equal(await f.host.sendVerified(t,()=>({ok:true})),true);
 assert.deepEqual(f.sends,[{s,body:{ok:true}}]);assert.deepEqual(f.proofs,['before','after','before','after']);
});
test('same provider a new exact generation disconnects old sessions and drops revoked cached rows',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth);
 f.rotate({devices:[],calendar:[],subscriptions:[]});
 assert.deepEqual(f.closes,[{s,code:1013,why:'authorization unavailable'}]);
 assert.equal(f.host.status().status,'protected');assert.equal(await f.host.sendVerified(t,()=>{throw Error('not called');}),false);
 await f.host.refresh(key);assert.equal(f.host.status().devices,0);assert.equal(f.host.status().calendar,0);assert.equal(f.host.status().subscriptions,0);
 assert.equal(await f.host.admit({}, {...auth,authorize:()=>false}),null);
});
test('pending bootstrap completing after authority rotation cannot publish',async()=>{
 const f=fixture(),d=later();f.delay(d);let p=f.host.refresh(key);
 f.rotate();d.resolve();assert.equal(await p,false);assert.equal(f.host.status().status,'protected');
});
test('same-epoch failed refresh clears previous host publication and never merges',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);await f.host.admit(s,auth);f.bootstrapFail();
 assert.equal(await f.host.refresh(key),false);
 assert.equal(f.host.status().status,'protected');assert.equal(f.closes.length,1);
});
test('malformed/partial or duplicate bootstrap snapshots fail closed',async()=>{
 for(const bad of [{devices:[]},{...payload,devices:[device,device]},{...payload,calendar:[[room,{at:2,items:null}]]},{...payload,subscriptions:[{url:'https://attacker.invalid/x',roomKey:room,sent:{},keys:null}]}]){
   const f=fixture();f.setData(bad);assert.equal(await f.host.refresh(key),false);assert.equal(f.host.status().status,'protected');
 }
});
test('existing auth is required, exact true only, and false admission does not affect another valid session',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth);assert.ok(t);
 assert.equal(await f.host.admit({}, {...auth,authenticate:()=>({ok:true})}),null);
 assert.equal(f.host.status().sessions,1);assert.equal(await f.host.sendVerified(t,()=>1),true);
});
test('revocation in same generation is rechecked before work and denies stale session',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth);f.permit(false);
 let calls=0;assert.equal(await f.host.sendVerified(t,()=>++calls),false);
 assert.equal(calls,0);assert.equal(f.sends.length,0);assert.equal(f.host.status().sessions,0);
});
test('revocation during work denies payload before delivery',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth);
 assert.equal(await f.host.sendVerified(t,()=>{f.permit(false);return {secret:true};}),false);
 assert.equal(f.sends.length,0);assert.equal(f.closes.length,1);
});
test('lost final proof with completed mutation never sends a result or repeats work',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth);
 let executed=0;f.finalFail();
 assert.equal(await f.host.sendVerified(t,()=>{executed++;return {saved:true};}),false);
 assert.equal(executed,1);assert.equal(f.sends.length,0);assert.equal(f.host.status().status,'protected');
 assert.equal(await f.host.sendVerified(t,()=>{executed++;}),false);assert.equal(executed,1);
});
test('stale asynchronous handler cannot send after new publication',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth),d=later(),start=later();
 const result=f.host.sendVerified(t,async()=>{start.resolve();await d.promise;return {secret:true};});await start.promise;
 f.rotate({devices:[],calendar:[],subscriptions:[]});await f.host.refresh(key);
 d.resolve();assert.equal(await result,false);assert.equal(f.sends.length,0);assert.equal(f.host.status().devices,0);
});
test('stale pending admission cannot bind to a new generation',async()=>{
 const f=fixture(),s={},d=later(),start=later();await f.host.refresh(key);
 const p=f.host.admit(s,{...auth,authenticate:async()=>{start.resolve();await d.promise;return true;}});await start.promise;
 f.rotate();await f.host.refresh(key);const newTicket=await f.host.admit({},auth);
 d.resolve();assert.equal(await p,null);assert.ok(newTicket);assert.equal(f.host.status().sessions,1);
});
test('ordinary close invalidates all publication and observers',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);const t=await f.host.admit(s,auth);f.host.close();f.host.close();
 assert.equal(f.closes.length,1);assert.equal(f.host.status().status,'protected');
 assert.equal(await f.host.sendVerified(t,()=>1),false);await assert.rejects(()=>f.host.refresh(key));
});
test('socket closed during pending admission never becomes authorized',async()=>{
 const f=fixture(),s={},d=later(),start=later();await f.host.refresh(key);
 const p=f.host.admit(s,{...auth,authenticate:async()=>{start.resolve();await d.promise;return true;}});await start.promise;
 f.host.removeSocket(s);d.resolve();assert.equal(await p,null);assert.equal(f.host.status().sessions,0);
});
test('runtime generation read failure invalidates all existing sessions',async()=>{
 const f=fixture(),s={};await f.host.refresh(key);await f.host.admit(s,auth);
 f.runtime.matchesGeneration=()=>{throw Error('unconfirmed');};
 assert.equal(f.host.status().status,'protected');assert.equal(f.closes.length,1);
});

test('a socket removed while authorizing cannot execute stale work even if re-admitted',async()=>{
 const f=fixture(),s={},gate=later(),entered=later();await f.host.refresh(key);
 let delayed=false,calls=0;const checks={authenticate:()=>true,authorize:async()=>{if(delayed){entered.resolve();await gate.promise;}return true;}};
 const old=await f.host.admit(s,checks);delayed=true;
 const pending=f.host.sendVerified(old,()=>++calls);await entered.promise;
 f.host.removeSocket(s);
 const replacement=await f.host.admit(s,auth);assert.ok(replacement);
 gate.resolve();assert.equal(await pending,false);assert.equal(calls,0);
 assert.equal(await f.host.sendVerified(replacement,()=>1),true);
});
test('removed pending authentication cannot run authorization on a replacement socket',async()=>{
 const f=fixture(),s={},gate=later(),entered=later();await f.host.refresh(key);
 let calls=0;const p=f.host.admit(s,{authenticate:async()=>{entered.resolve();await gate.promise;return true;},authorize:()=>++calls});
 await entered.promise;f.host.removeSocket(s);const replacement=await f.host.admit(s,auth);assert.ok(replacement);
 gate.resolve();assert.equal(await p,null);assert.equal(calls,0);assert.equal(f.host.status().sessions,1);
});

test('malformed subscription key material, notification markers and endpoint variants are rejected',async()=>{
 for(const diff of [{keys:{}},{keys:{p256dh:'A'.repeat(87),auth:'A'.repeat(22)}},{sent:{invalid:1}},{sent:{['a'.repeat(64)]:-1}},{url:'https://fcm.googleapis.com/fcm/send/one/two'}]){
  const f=fixture();f.setData({...payload,subscriptions:[{...payload.subscriptions[0],...diff}]});
  assert.equal(await f.host.refresh(key),false);
 }
});

test('reentrant refresh during close can publish only the latest attempt and no old socket',async()=>{
 let newest,observed;const f=fixture(()=>{observed=f.host.status().status;newest=f.host.refresh(key);});
 const s={};await f.host.refresh(key);const ticket=await f.host.admit(s,auth);
 assert.equal(await f.host.refresh(key),false);
 assert.equal(observed,'protected');assert.equal(await newest,true);
 assert.equal(f.closes.length,1);assert.equal(f.host.status().sessions,0);
 assert.equal(await f.host.sendVerified(ticket,()=>1),false);
});
