// Explicit isolated cold-start seam. No environment/legacy router/DB discovery,
// writer grants or production transport. A trusted independent verifier
// supplies a canonical already-verified projection of current signed
// authority, accepted head and time-bounded incumbent lease. It MUST NOT
// derive this projection from the survivor's untrusted self-assertion.
import {AsyncLocalStorage} from 'node:async_hooks';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
import binding from './cloud-service-binding.js';
import named from './cloud-named-dispatch.js';
import portable from './cloud-portable.js';
import calendarCache from './calendar-cache.js';
import deviceStore from './neon-store.js';
import cloudOps from './cloud-operations.js';
import {createPortableHost} from './cloud-portable-host.mjs';

const providers=['Neon','Supabase','Cloudflare D1','Turso'];
const services=['cloudDevices','cloudCalendar','activity','aiShares','companionBackup','phoneLayout','listening','system','ops'];
const reads=new Set(['getCompanionBackup','getListeningSettings','getOpsPreferences','listDevices','listListeningSettings','listShares','listeningStats','loadLayout','loadPreferences','lookupDevice','exportListening','measureTableStorage','readActivity','readConnections','readEvents','readHostCalendarSnapshots','readHostDevices','readHostPushSubscriptions','readLatency','readOpsBreakdown','readRelaySession','readRelaySessions','readShare','readShareByHash','readShareForSync','readShareSnapshot','readUsageTotals']);
const fail=()=>Error('Portable cold-start proof unavailable');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const clone=x=>freeze(structuredClone(x));
const pinFields=['namespace','owner','resourceDigest','retirementDigest','authorityDigest','headDigest','leaseId'];
const proofFields=[...pinFields,'claim','nativeFloor','notBefore','expiresAt'];
const cp=x=>exact(x,['revision','digest','schema','tables'])&&int(x.revision)&&hex(x.digest)&&x.schema===portable.schemaVersion&&x.tables===Object.keys(portable.schemas).length;
const validPin=x=>exact(x,pinFields)&&providers.includes(x.owner)&&pinFields.filter(k=>k!=='owner').every(k=>hex(x[k]));
const validClaim=(c,p)=>exact(c,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpoint'])&&c.namespace===p.namespace&&c.target===p.owner&&
  hex(c.migrationId)&&hex(c.transferId)&&int(c.epoch)&&int(c.priorEpoch)&&BigInt(c.epoch)===BigInt(c.priorEpoch)+1n&&cp(c.checkpoint);
const readyNames=Object.freeze({cloudDevices:'read_verified',cloudCalendar:'snapshot_staged',activity:'read_available',aiShares:'list_available',companionBackup:'read_available',phoneLayout:'read_verified',listening:'read_available',system:'journal_start_required',ops:'journal_start_required'});
const unready=()=>Object.fromEntries(services.map(k=>[k,'unverified']));
function receipt(c){return {namespace:c.namespace,migrationId:c.migrationId,epoch:c.epoch,transferId:c.transferId,target:c.target,priorEpoch:c.priorEpoch,checkpointDigest:c.checkpoint.digest,revision:c.checkpoint.revision};}
export function createPortableColdStartup({pin,adapter,readVerifiedAuthority,pushKeyId,pcCode,calendarSecure,isOnline=()=>false,now=Date.now,
  // Local test bound, not a hosted lease policy. Caller qualification must
  // account for distributed clock uncertainty and maximum issuance lifetime.
  clockUncertaintyMs=5000,maxLeaseMs=300000,maxPending=32,onRawQuery=()=>{}}={}){
  if(!validPin(pin)||!hex(pushKeyId)||adapter?.transport!==isolatedTransportContract||adapter.productionEligible!==false||
    ['inspect','verifyActiveSchema','verifyActiveDataFloor','invoke'].some(k=>typeof adapter[k]!=='function')||
    [readVerifiedAuthority,pcCode,calendarSecure,isOnline,now,onRawQuery].some(f=>typeof f!=='function')||
    !Number.isSafeInteger(clockUncertaintyMs)||clockUncertaintyMs<1||clockUncertaintyMs>30000||
    !Number.isSafeInteger(maxLeaseMs)||maxLeaseMs<2*clockUncertaintyMs+1||maxLeaseMs>3600000||
    !Number.isSafeInteger(maxPending)||maxPending<1||maxPending>256)throw fail();
  const expected=clone(pin),scopeStore=new AsyncLocalStorage();
  let active=null,observer=null,closed=false,tail=Promise.resolve(),pending=0,high=-1;
  let report=freeze({status:'protected',authorityVerified:false,authorizationReady:false,servicesReady:false,serviceReadiness:unready(),reason:'cold_unverified',productionEligible:false});
  function clock(){const t=now();if(!time(t)||t<high||!time(t+clockUncertaintyMs))throw fail();high=t;return t;}
  function validProof(p,t){
    return exact(p,proofFields)&&pinFields.every(k=>p[k]===expected[k])&&validClaim(p.claim,p)&&cp(p.nativeFloor)&&BigInt(p.nativeFloor.revision)>=BigInt(p.claim.checkpoint.revision)&&
      time(p.notBefore)&&time(p.expiresAt)&&p.expiresAt-p.notBefore<=maxLeaseMs&&p.notBefore<=t-clockUncertaintyMs&&t+clockUncertaintyMs<p.expiresAt;
  }
  async function proof(){
    const t=clock(),p=clone(await readVerifiedAuthority(expected));
    if(!validProof(p,t)||!validProof(p,clock()))throw fail();return p;
  }
  async function native(p){
    const g=clone(await adapter.inspect());
    if(!g||g.phase!=='active'||g.epoch!==p.claim.epoch||g.revision!==p.nativeFloor.revision||!equal(g.receipt,receipt(p.claim)))throw fail();
    // An active guard may not carry a sealed materialized digest. The full
    // native data floor is verified at cold startup; the independent head and
    // immutable exact native revision are rechecked around every read scope.
    if(!validProof(p,clock()))throw fail();
  }
  function drop(reason){
    const old=active;active=null;
    report=freeze({status:'protected',authorityVerified:false,authorizationReady:false,servicesReady:false,serviceReadiness:unready(),reason,productionEligible:false});
    if(old&&observer)try{observer(old.generation);}catch{}
    return report;
  }
  function matchesGeneration(g){
    if(closed||!active||active.generation!==g)return false;
    try{if(validProof(active.proof,clock()))return true;}catch{}
    drop('lease_expired_or_clock_unconfirmed');return false;
  }
  async function exactCurrent(s){
    if(closed||active!==s||!matchesGeneration(s.generation)||!s.scope||scopeStore.getStore()!==s.scope)throw fail();
    const p=await proof();if(!equal(p,s.proof))throw fail();
    await native(p);
    if(!equal(await proof(),p)||!matchesGeneration(s.generation))throw fail();
  }
  function serialize(fn){
    if(closed||scopeStore.getStore()||pending>=maxPending)return Promise.reject(fail());
    pending++;const p=tail.then(fn).finally(()=>pending--);tail=p.catch(()=>{});return p;
  }
  async function start(){
    drop('cold_verifying');
    try{
      const p=await proof();await native(p);
      if(await adapter.verifyActiveSchema(p.claim)!==true||await adapter.verifyActiveDataFloor(p.claim,p.nativeFloor)!==true||
        !equal(await proof(),p))throw fail();
      await native(p);
      const s={proof:p,generation:freeze({}),scope:null,registry:null,host:null,operations:new Set()};active=s;
      const runNamed=(n,args)=>{
        if(!reads.has(n))return Promise.reject(Error('Journal admission required'));
        const work=(async()=>{try{
          await exactCurrent(s);const r=await adapter.invoke(p.claim,n,args);await exactCurrent(s);return r;
        }catch(e){drop('native_or_authority_unconfirmed');throw e;}})();
        s.operations.add(work);work.then(()=>s.operations.delete(work),()=>s.operations.delete(work));return work;
      };
      const operations=Object.freeze(Object.fromEntries(named.methods.map(n=>[n,(...args)=>runNamed(n,args)])));
      const registry=binding.createPortableServices({operations,verifyExistingSchema:async()=>{await exactCurrent(s);return true;},
        pcCode,calendarSecure,isOnline,now,leases:false,onRawQuery});
      // No activity.init (prune), system.init (insert boot + flush),
      // ops.init (flush), calendar.load/vapid/subscriptions (writes), or
      // any retention work here. Only pure existing-schema service reads.
      s.registry=registry;
      const scope=freeze({});s.scope=scope;
      await scopeStore.run(scope,async()=>{
        await registry.phoneLayout.init();
        const devices=await registry.cloudDevices.initExisting();if(!Array.isArray(devices))throw fail();
        await registry.cloudCalendar.init();await registry.aiShares.init();await registry.companionBackup.init();
        if(await registry.listening.init()!==true)throw fail();
        const deviceRows=await operations.readHostDevices();
        const at=clock();if(at<calendarCache.TTL)throw fail();
        const calendarRows=await operations.readHostCalendarSnapshots(String(at-calendarCache.TTL));
        const subs=cloudOps.confirmHostPushSubscriptionRows(await operations.readHostPushSubscriptions(pushKeyId),pushKeyId);
        if(!Array.isArray(deviceRows)||deviceRows.length>10000||!Array.isArray(calendarRows)||calendarRows.length>100||!Array.isArray(subs)||subs.length>1000)throw fail();
        let bytes=0;const parse=(raw,max)=>{if(typeof raw!=='string')throw fail();const length=Buffer.byteLength(raw);if(length>max||(bytes+=length)>16*1024*1024)throw fail();return JSON.parse(raw);};
        const checkedDevices=deviceRows.map(r=>{const d=parse(r.data,65536);if(!deviceStore.validDevice(d)||r.id!==d.id)throw fail();return d;});
        // Device initializer/list and host projection must agree in full.
        if(!equal([...devices].sort((a,b)=>a.id.localeCompare(b.id)),[...checkedDevices].sort((a,b)=>a.id.localeCompare(b.id))))throw fail();
        const calendar=calendarRows.map(r=>{const c=parse(r.data,512*1024);if(!c||!Number.isSafeInteger(c.at)||String(c.at)!==r.at_ms||c.at<=at-calendarCache.TTL||c.at>at+60000)throw fail();return [r.room_key,c];}).reverse();
        s.host=clone({devices:checkedDevices,calendar,subscriptions:subs.map(r=>({url:r.endpoint,roomKey:r.room_key,sent:parse(r.sent,512*1024),keys:r.push_keys===null?null:parse(r.push_keys,4096)}))});
        await exactCurrent(s);
      });
      s.scope=null;if(s.operations.size||!matchesGeneration(s.generation))throw fail();
      report=freeze({status:'read_only_fixture_verified',owner:p.owner,epoch:p.claim.epoch,authorityVerified:true,authorizationReady:false,servicesReady:false,
        serviceReadiness:{...readyNames},reason:'journal_admission_required',productionEligible:false});return report;
    }catch{return drop('cold_authority_or_data_unconfirmed');}
  }
  async function access(g,callback){
    const s=active;if(!s?.registry||!s.host||!matchesGeneration(g)||typeof callback!=='function')throw fail();
    const scope=freeze({}),started=new Set();let open=true;s.scope=scope;
    const method=(fn)=>(...args)=>{
      if(!open||!matchesGeneration(g)||scopeStore.getStore()!==scope)throw fail();
      const work=Promise.resolve().then(()=>fn(...args));started.add(work);work.then(()=>started.delete(work),()=>{started.delete(work);drop('scoped_read_unconfirmed');});return work;
    };
    const r=s.registry;
    // This fixture only exposes a deliberately narrow pure read surface.
    // Every service still exists in the registry; notably account writes,
    // permission changes, share download accounting and startup telemetry
    // remain fenced until journal admission is implemented.
    const view=Object.freeze({
      cloudDevices:Object.freeze({lookup:method(r.cloudDevices.lookup)}),
      cloudCalendar:Object.freeze({}), // snapshot is private host bootstrap, not general cache API
      activity:Object.freeze({list:method(r.activity.list)}),
      aiShares:Object.freeze({manage:method((room,msg)=>{if(!msg||msg.action!=='list')throw fail();return r.aiShares.manage(room,msg);})}),
      companionBackup:Object.freeze({handle:method(r.companionBackup.handle)}), // opaque existing HMAC; writes cannot reach adapter
      phoneLayout:Object.freeze({load:method(r.phoneLayout.load)}),
      listening:Object.freeze({request:method((scope,action,value,paired)=>{if(!['settings','read','export'].includes(action))throw fail();return r.listening.request(scope,action,value,paired);})}),
      system:Object.freeze({}),ops:Object.freeze({})
    });
    return scopeStore.run(scope,async()=>{try{
      await exactCurrent(s);const result=await callback(view);open=false;
      while(started.size||s.operations.size)await Promise.allSettled([...started,...s.operations]);
      await exactCurrent(s);return result;
    }catch(e){open=false;drop('scoped_read_unconfirmed');while(started.size||s.operations.size)await Promise.allSettled([...started,...s.operations]);throw e;}
    finally{open=false;s.scope=null;}});
  }
  const runtime=Object.freeze({productionEligible:false,
    startup:()=>serialize(start),matchesGeneration,
    onHostInvalidated(fn){if(observer||typeof fn!=='function')throw fail();observer=fn;return()=>{if(observer===fn)observer=null;};},
    hostBootstrap(key){return serialize(async()=>{const s=active;if(key!==pushKeyId||!s?.host)throw fail();
      return access(s.generation,async()=>({generation:s.generation,snapshot:structuredClone(s.host)}));});},
    withHostScope(g,cb){return serialize(()=>access(g,cb));},
    withServices(cb){return serialize(()=>{if(!active)throw fail();return access(active.generation,cb);});},
    status(){if(active)matchesGeneration(active.generation);return structuredClone(report);},
    close(){closed=true;drop('runtime_closed');return tail;}
  });
  // Existing host performs strict snapshot validation and authorization. It
  // remains separate so no normal live socket is admitted by this module.
  let hostCreated=false,hostRefreshId=0;
  const createHost=opts=>{
    if(hostCreated||!opts||Object.hasOwn(opts,'runtime'))throw fail();
    const host=createPortableHost({...opts,runtime});hostCreated=true;
    const updateAuthorization=ready=>{
      if(active&&matchesGeneration(active.generation)&&report.authorityVerified)report=freeze({...report,authorizationReady:ready,serviceReadiness:{...report.serviceReadiness,cloudCalendar:ready?'snapshot_verified':'snapshot_staged'}});
    };
    return Object.freeze({...host,
      async refresh(){
        const s=active,attempt=++hostRefreshId;updateAuthorization(false);
        const ready=await host.refresh(pushKeyId);
        const ok=ready===true&&s===active&&s!==null&&matchesGeneration(s.generation)&&attempt===hostRefreshId;
        if(attempt===hostRefreshId)updateAuthorization(ok);return ok;
      },
      admit(socket,auth){if(!report.authorizationReady)return Promise.resolve(null);return host.admit(socket,auth);},
      sendVerified(ticket,work){if(!report.authorizationReady)return Promise.resolve(false);return host.sendVerified(ticket,work);},
      invalidate(){++hostRefreshId;updateAuthorization(false);return host.invalidate();},
      close(){++hostRefreshId;updateAuthorization(false);return host.close();}
    });
  };
  return Object.freeze({runtime,createHost,productionEligible:false});
}
