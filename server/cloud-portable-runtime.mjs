// Isolated assembly of the independent, lineage-gated authority and the nine
// portable services. Deliberately not imported from server.js: the transport
// contracts do NOT qualify any hosted writer. No environment, raw SQL, legacy
// router fallback, retirement endpoint or credentials are accepted here.
import {AsyncLocalStorage} from 'node:async_hooks';
import {createMigrationChain} from './cloud-migration-chain.mjs';
import {createCoordinator,createPendingVerifier,isolatedTransportContract} from './cloud-witness-coordinator.mjs';
import {createRecoveryController} from './cloud-authority-recovery.mjs';
import binding from './cloud-service-binding.js';
import dispatch from './cloud-named-dispatch.js';
import serviceStartup from './relay-service-startup.js';
import calendarCache from './calendar-cache.js';
import deviceStore from './neon-store.js';
import cloudOperations from './cloud-operations.js';

const names=['Neon','Supabase','Cloudflare D1','Turso'];
const keys=['cloudDevices','cloudCalendar','activity','aiShares','companionBackup','phoneLayout','listening','system','ops'];
const retired=async()=>{throw Error('Legacy authority cannot be retired or accessed by the portable runtime');};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function operationClaim(s){
  return {namespace:s.namespace,migrationId:s.legacy.migrationId,epoch:s.epoch,transferId:s.transfer.id,
    target:s.owner,priorEpoch:s.transfer.priorEpoch,checkpoint:structuredClone(s.transfer.checkpoint)};
}

// Service initialization is shared with the relay's service registry; this
// fixture must never import a legacy device file or accept a schema creator.
export function createPortableRuntime({chainOptions,adapters,measure,pcCode,calendarSecure,
  now=Date.now,leases=true,isOnline=()=>false,onAlert=()=>{},onRawQuery=()=>{},cooldownMs=60000,maxAgeMs=30000,maxPending=32,id}={}){
  const namespace=chainOptions?.namespace;
  if(!adapters||!Object.keys(adapters).length||Object.keys(adapters).some(n=>!names.includes(n))||
    Object.values(adapters).some(a=>a?.transport!==isolatedTransportContract||a.productionEligible!==false||
      !['inspect','verifySeal','activate','freeze','invoke','verifyActiveSchema'].every(k=>typeof a[k]==='function'))||
    [measure,pcCode,calendarSecure,now,isOnline,onAlert,onRawQuery].some(f=>typeof f!=='function')||
    !Number.isSafeInteger(maxPending)||maxPending<1||maxPending>256)
    throw Error('Complete isolated portable runtime required');
  const registry=Object.freeze({...adapters});
  // Runtime consumes the already-committed chain only. Do not retain even an
  // optionally supplied legacy endpoint; any attempted migration/retirement
  // proof would hit these explicit denial stubs instead of a legacy store.
  const {authorityStore,legacyJournal,bootstrapJournal,legacyReceiptDigest,marker}=chainOptions;
  const chain=createMigrationChain({namespace,authorityStore,legacyJournal,bootstrapJournal,legacyReceiptDigest,marker,
    db:{Neon:{transaction:retired},Supabase:{transaction:retired}},budget:()=>false});
  const witness=chain.runtimeWitness(createPendingVerifier({namespace,adapters:registry,verifyRetirement:retired}));
  const coordinator=createCoordinator({namespace,witness,adapters:registry,verifyRetirement:retired,...(id?{id}:{})});
  const recovery=createRecoveryController({coordinator,witness,adapters:registry,measure,now,cooldownMs,maxAgeMs});
  let tail=Promise.resolve(),slot=null,report=Object.freeze({status:'protected',reason:'startup_unverified',productionEligible:false});
  const scopes=new AsyncLocalStorage();
  let pendingCalls=0,closing=false,closePromise=null,hostObserver=null;
  // Host identity is a local object, never serialized or supplied by a peer.
  // Observer is optional, bounded to one internal fixture host, and cannot
  // grant authority. All host publication remains independently proof-gated.
  function notifyHost(s){
    if(!s||s.hostInvalidated)return;
    s.hostInvalidated=true;
    try{hostObserver?.(s.generation);}catch{/* Host observer cannot restore a dropped generation. */}
  }
  function invalidate(s){if(s){s.valid=false;notifyHost(s);}}
  function matchesGeneration(generation){
    return !closing&&slot?.valid===true&&!!slot?.services&&slot.generation===generation&&
      report.status==='active_fixture_verified';
  }
  function onHostInvalidated(listener){
    if(closing||hostObserver||typeof listener!=='function')throw Error('Portable host observer unavailable');
    hostObserver=listener;
    return ()=>{if(hostObserver===listener)hostObserver=null;};
  }
  const serial=fn=>{
    if(scopes.getStore())return Promise.reject(Error('Nested portable scope unavailable'));
    if(closing)return Promise.reject(Error('Portable runtime closing'));
    if(pendingCalls>=maxPending)return Promise.reject(Error('Portable runtime busy'));
    pendingCalls++;
    const p=tail.then(fn).finally(()=>{pendingCalls--;});tail=p.catch(()=>{});return p;
  };
  // Admission closes synchronously. Already admitted calls are allowed to finish
  // under their existing proof, and no timeout can authorize a new generation.
  // Closing does not flush/replay unconfirmed buffered telemetry or close shared
  // adapters; those lifetimes belong to the fixture owner.
  function close(){
    if(scopes.getStore())return Promise.reject(Error('Nested portable scope unavailable'));
    if(closePromise)return closePromise;
    closing=true;notifyHost(slot);
    closePromise=tail.then(()=>drop('runtime_closed'));
    return closePromise;
  }
  function drop(reason){invalidate(slot);slot=null;report=Object.freeze({status:'protected',reason,productionEligible:false});return report;}
  // The existing coordinator checks the exact journal, lineage and native
  // active receipt before we accept a generation. No legacy query is attempted.
  async function verified(){
    const state=await coordinator.inspectAuthority();
    if(state.phase!=='active')throw Error('Portable authority unavailable');
    const proof=await coordinator.startup();
    if(proof.status!=='active_fixture_verified'||proof.owner!==state.owner||proof.epoch!==state.epoch||!equal(await coordinator.inspectAuthority(),state))
      throw Error('Portable authority unconfirmed');
    return state;
  }
  // Revalidate the exact committed authority on every named operation, in
  // addition to the adapter's native transaction checks before/after mutation.
  // The same generation is also required before a cached result is returned.
  async function exact(s){
    if(!s.valid||slot!==s||!s.scope||scopes.getStore()!==s.scope)throw Error('Portable service scope closed');
    if(!equal(await coordinator.inspectAuthority(),s.authority))throw Error('Portable generation changed');
  }
  function operation(s,fn){return (...args)=>{
    // Delayed work inherited from a closed scope cannot enter a later scope,
    // even when the same verified generation and service objects are reused.
    if(!s.scope||scopes.getStore()!==s.scope)return Promise.reject(Error('Portable service scope closed'));
    const p=(async()=>{
      try{await exact(s);const result=await fn(...args);await exact(s);return result;}
      catch(e){invalidate(s);if(slot===s)report=Object.freeze({status:'protected',reason:'runtime_unconfirmed',productionEligible:false});throw e;}
    })();
    s.operations.add(p);p.then(()=>s.operations.delete(p),()=>s.operations.delete(p));return p;
  };}
  // Include named operations started by service-internal asynchronous flushes,
  // not just promises directly returned to the caller. Never release a valid
  // scope while a started operation has an uncertain result.
  async function drain(s,pending=new Set()){
    while(pending.size||s.operations.size)await Promise.allSettled([...pending,...s.operations]);
  }
  async function initialize(state){
    if(slot&&slot.valid&&equal(slot.authority,state))return;
    invalidate(slot);
    const scope=Object.freeze({});const s={authority:state,valid:true,scope,services:null,operations:new Set(),
      generation:Object.freeze({}),hostInvalidated:false};slot=s;
    const adapter=registry[state.owner],claim=()=>operationClaim(state);
    const operations=Object.freeze(Object.fromEntries(dispatch.methods.map(n=>[n,operation(s,(...a)=>adapter.invoke(claim(),n,a))])));
    // These three reads are for an isolated host bootstrap only. No legacy
    // calendar pruning, subscription deletion, key insertion or push delivery.
    s.hostLoad=async pushKeyId=>{
      const deviceRows=await operations.readHostDevices();
      const at=now();if(!Number.isSafeInteger(at)||at<calendarCache.TTL)throw Error('Invalid host clock');
      const rows=await operations.readHostCalendarSnapshots(String(at-calendarCache.TTL));
      const subscriptionRows=cloudOperations.confirmHostPushSubscriptionRows(await operations.readHostPushSubscriptions(pushKeyId),pushKeyId);
      if(!Array.isArray(deviceRows)||deviceRows.length>10000||!Array.isArray(rows)||rows.length>100||
        !Array.isArray(subscriptionRows)||subscriptionRows.length>1000)throw Error('Host bootstrap unconfirmed');
      let bytes=0;const parse=(raw,max)=>{if(typeof raw!=='string')throw Error('Host row unconfirmed');const length=Buffer.byteLength(raw);if(length>max||(bytes+=length)>16*1024*1024)throw Error('Host bootstrap exceeds byte bound');return JSON.parse(raw);};
      const devices=deviceRows.map(r=>{const d=parse(r.data,65536);if(!deviceStore.validDevice(d)||r.id!==d.id)throw Error('Host device load invalid');return d;});
      const calendar=rows.map(r=>{const c=parse(r.data,512*1024);if(!c||!Number.isSafeInteger(c.at)||String(c.at)!==r.at_ms||c.at<=at-calendarCache.TTL||c.at>at+60000)throw Error('Host calendar load invalid');return [r.room_key,c];}).reverse();
      return {devices,calendar,
        subscriptions:subscriptionRows.map(r=>({url:r.endpoint,roomKey:r.room_key,sent:parse(r.sent,512*1024),
          keys:r.push_keys===null?null:parse(r.push_keys,4096)}))};
    };
    try{
      const services=binding.createPortableServices({operations,verifyExistingSchema:operation(s,()=>adapter.verifyActiveSchema(claim())),
        pcCode,calendarSecure,leases,now,isOnline,onAlert,onRawQuery});
      // Only isolated migrated data is loaded; no legacy file import marker
      // or old provider is read through the portable startup helper.
      const devices=await scopes.run(scope,()=>serviceStartup.initializePortableRelayServices(services));
      if(!Array.isArray(devices))throw Error('Portable service initialization incomplete');
      await drain(s);s.scope=null;const final=await verified();
      if(!s.valid||slot!==s||s.operations.size||!equal(final,s.authority))throw Error('Portable generation changed');s.services=services;
    }catch(e){invalidate(s);await drain(s);throw e;}finally{s.scope=null;}
  }
  async function tick(){
    try{
      const out=await recovery.tick();
      if(!['active','active_fixture_verified'].includes(out.status))return drop(out.reason||'recovery_unconfirmed');
      const state=await verified();await initialize(state);
      report=Object.freeze({status:'active_fixture_verified',owner:state.owner,epoch:state.epoch,productionEligible:false});return report;
    }catch{return drop('runtime_unconfirmed');}
  }
  // Trusted internal callers may use an initialized service only within this
  // serialized scope. Never expose a registry that can survive a proof failure
  // or generation change. We do not run callbacks or replay operations twice.
  // This is not an HTTP endpoint or a client command surface.
  async function access(callback){
    if(typeof callback!=='function')throw Error('Internal service callback required');
    const s=slot;
    if(!s?.valid||!s.services)throw Error('Portable services unavailable');
    const pending=new Set(),scope=Object.freeze({});let open=false;
    return scopes.run(scope,async()=>{try{
      s.scope=scope;await exact(s);
      if(!equal(await verified(),s.authority))throw Error('Portable generation changed');
      open=true;
      const view=Object.freeze(Object.fromEntries(keys.map(name=>[name,Object.freeze(Object.fromEntries(
        Object.entries(s.services[name]).filter(([method,fn])=>typeof fn==='function'&&!['init','query'].includes(method)).map(([method,fn])=>[method,(...args)=>{
          if(!open||!s.valid||slot!==s||scopes.getStore()!==scope)throw Error('Portable service scope closed');
          const result=fn.apply(s.services[name],args);
          if(result&&typeof result.then==='function'){
            const p=Promise.resolve(result);pending.add(p);
            p.then(()=>pending.delete(p),()=>{pending.delete(p);invalidate(s);});
          }
          return result;
        }])))])));
      const result=await callback(view);open=false;
      // A caller that launches an async service method without awaiting it
      // cannot cause us to return before it settles and authority is rechecked.
      await drain(s,pending);s.scope=null;const final=await verified();
      if(!s.valid||slot!==s||s.operations.size||!equal(final,s.authority))throw Error('Portable generation changed');
      return result;
    }catch(e){open=false;invalidate(s);await drain(s,pending);drop('runtime_unconfirmed');throw e;}
    finally{open=false;s.scope=null;}});
  }
  // Private fixture host bootstrap, under exact scope and final proof, with
  // a trusted existing notification key digest. The snapshot contains private
  // records; no external route or caller-supplied authorization is created.
  function hostBootstrap(pushKeyId){
    return serial(async()=>{
      const s=slot;
      if(!s||!matchesGeneration(s.generation)||typeof pushKeyId!=='string'||!/^[0-9a-f]{64}$/.test(pushKeyId))
        throw Error('Host bootstrap unavailable');
      const snapshot=await access(()=>s.hostLoad(pushKeyId));
      if(!matchesGeneration(s.generation))throw Error('Host bootstrap unavailable');
      return Object.freeze({generation:s.generation,snapshot:structuredClone(snapshot)});
    });
  }
  function withHostScope(generation,callback){
    return serial(async()=>{
      if(!matchesGeneration(generation))throw Error('Portable host generation unavailable');
      const result=await access(callback);
      if(!matchesGeneration(generation))throw Error('Portable host generation unavailable');
      return result;
    });
  }
  // Optional internal timer work belongs to the generation which admitted it.
  // A stale callback queued behind recovery must not operate on the new registry,
  // and liveness/idle traffic must not cause proof or persistence requests.
  // No timer is installed by this fixture; the eventual host supplies due times.
  const maintenanceFlights=new Map();
  function maintain(kind,{genuineActivity=false}={}){
    if(!['activity','listening','system'].includes(kind)||typeof genuineActivity!=='boolean')
      return Promise.reject(Error('Invalid portable maintenance request'));
    if(scopes.getStore())return Promise.reject(Error('Nested portable scope unavailable'));
    const s=slot;
    if(!genuineActivity||closing||!s?.valid||!s.services||report.status!=='active_fixture_verified')
      return Promise.resolve({status:'skipped'});
    const current=maintenanceFlights.get(kind);
    if(current?.slot===s)return current.promise;
    const promise=serial(async()=>{
      if(slot!==s||!s.valid||!s.services)return {status:'skipped'};
      try{
        await access(async services=>{
          if(kind==='activity'){
            if(await services.activity.flush()!==true)throw Error('Activity flush unconfirmed');
          }else if(kind==='listening'){
            await services.listening.flush();
            // Listening's legacy timer methods swallow errors. Named-operation
            // failures still invalidate the scope; do not continue pruning.
            if(!s.valid)throw Error('Listening flush unconfirmed');
            await services.listening.prune();
          }else{
            if(await services.system.flush()!==true)throw Error('System flush unconfirmed');
            if(await services.ops.flush()!==true)throw Error('Operations flush unconfirmed');
          }
        });
        return {status:'verified'};
      }catch{return {status:'unconfirmed'};}
    }).catch(()=>({status:'skipped'})).finally(()=>{
      if(maintenanceFlights.get(kind)?.promise===promise)maintenanceFlights.delete(kind);
    });
    maintenanceFlights.set(kind,{slot:s,promise});
    return promise;
  }
  return Object.freeze({productionEligible:false,tick:()=>serial(tick),withServices:callback=>serial(()=>access(callback)),
    maintain,close,hostBootstrap,withHostScope,matchesGeneration,onHostInvalidated,status:()=>structuredClone(closing&&report.reason!=='runtime_closed'?{status:'protected',reason:'runtime_closing',productionEligible:false}:report)});
}
