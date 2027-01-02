'use strict';
// Follow externally committed, drained transfers. A failed provider probe
// can change ranking but never authorizes a transfer or a replay.
const crypto=require('node:crypto');
const {createNativeServiceRuntime}=require('./cloud-native-service-runtime');
const fail=()=>Error('Independent fleet protected');
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const identity=p=>hash(JSON.stringify(['native-fleet-pin-v1',p.namespace,p.deploymentDigest,p.generation,
 p.provider,p.resourceDigest,p.authorityDigest,p.epoch,p.revision,p.digest,p.index,p.headDigest,
 p.qualificationDigest,p.journalResourceDigest,p.verificationKeyDigest,p.journalKeyDigest,p.uncertaintyMs,p.commitMarginMs]));
function rankSuccessors(pin,candidates,at){
 const ranked=[];
 for(const {pin:p,measurement:m} of candidates){
  if(!names.includes(p.provider)||p.namespace!==pin.namespace||p.deploymentDigest!==pin.deploymentDigest||
    p.journalKeyDigest!==pin.journalKeyDigest||p.authorityDigest===pin.authorityDigest||
    p.epoch!==String(BigInt(pin.epoch)+1n)||p.revision!==pin.revision||p.digest!==pin.digest||
    m?.provider!==p.provider||m.resourceDigest!==p.resourceDigest||m.health!=='healthy'||
    m.quotaVerified!==true||m.quotaSource!=='provider'||!Number.isSafeInteger(m.checkedAt)||
    m.checkedAt>at||at-m.checkedAt>30000||!Number.isFinite(m.latencyMs)||m.latencyMs<0||
    !Number.isFinite(m.remainingFraction)||m.remainingFraction>1)continue;
  const cost=m.transferCost;
  if(!cost||cost.epoch!==pin.epoch||cost.digest!==pin.digest||cost.revision!==pin.revision||
    !Number.isSafeInteger(cost.observedAt)||cost.observedAt>at||at-cost.observedAt>30000||
    !Number.isFinite(cost.fraction)||cost.fraction<0)continue;
  const net=m.remainingFraction-cost.fraction;
  if(net>=.25)ranked.push({pin:p,net,latency:m.latencyMs});
 }
 ranked.sort((a,b)=>Math.floor(b.net*20)-Math.floor(a.net*20)||Math.floor(a.latency/100)-Math.floor(b.latency/100)||
   names.indexOf(a.pin.provider)-names.indexOf(b.pin.provider));
 const current=ranked.findIndex(x=>x.pin.provider===pin.provider&&ranked[0].net-x.net<=.20);
 if(current>0)ranked.unshift(...ranked.splice(current,1));
 return ranked.map(x=>x.pin);
}
function createNativeFleet({initial,validators,configuration,discover,serviceOptions,requestIdentity=null,selectionAdmission=null,clock=Date.now,elapsed=()=>performance.now()}){
 if(selectionAdmission!==null&&!require('./cloud-native-selection-admission').isNativeSelectionAdmission(selectionAdmission))throw fail();
 const trusted=validators.map(v=>({...v,key:crypto.createPublicKey(v.publicKey)}));
 if(trusted.length!==3||trusted.some(v=>v.key.asymmetricKeyType!=='ed25519'||typeof v.transfer!=='function')||
   new Set(trusted.map(v=>hash(v.key.export({type:'spki',format:'der'})))).size!==3)throw fail();
 let pin=Object.freeze({...initial}),host,services,closed=false,flight=null,busy=0,retainedBusy=false,high=0,mono=0,reviewAt=0;
 function time(){
  const now=clock(),m=elapsed();
  if(closed||!Number.isSafeInteger(now)||now<=0||now<high||!Number.isFinite(m)||m<mono){close();throw fail();}
  high=now;mono=m;return now;
 }
 function close(){closed=true;host?.close();}
 const open=p=>createNativeServiceRuntime({...configuration(p),validators:trusted,pin:p,requestIdentity,clock,elapsed});
 host=open(pin);
 async function follow(){
  time();
  // Never move while a local request or unretained intent is outstanding.
  const h=host.checkpoint();
  if(!h||busy)throw fail();
  const source=Object.freeze({...pin,...h});
  let options,timer;
  const controller=new AbortController();
  try{
   options=structuredClone(await Promise.race([discover(source,{signal:controller.signal}),
    new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail());},4000);})]));
  }finally{clearTimeout(timer);}
  if(!Array.isArray(options)||options.length>4||new Set(options.map(o=>o.pin.provider)).size!==options.length)throw fail();
  const target=rankSuccessors(source,options,time())[0];
  if(!target){await host.refresh();return host.status();}
  const option=options.find(x=>x.pin===target);
  if(selectionAdmission!==null&&!selectionAdmission.verify(source,target,option))throw fail();
  const issuedAt=time();
  const request=Object.freeze({kind:'ytmr-drained-fenced-transfer-v1',from:identity(source),to:identity(target),
    nonce:crypto.randomBytes(32).toString('hex'),issuedAt,expiresAt:issuedAt+15000});
  const body=Buffer.from(JSON.stringify(request));
  const votes=await Promise.allSettled(trusted.map(async v=>{
   let timer;
   try{
    const signature=await Promise.race([v.transfer(request),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);
    const bytes=Buffer.from(signature,'base64url');
    if(bytes.length!==64||bytes.toString('base64url')!==signature||!crypto.verify(null,body,v.key,bytes))throw fail();
   }finally{clearTimeout(timer);}
  }));
  if(votes.filter(x=>x.status==='fulfilled').length<2)throw fail();
  // A verified exclusion is irreversible even if telemetry has expired.
  host.close();
  const at=time();closed=true;
  if(at>=request.expiresAt||identity(rankSuccessors(source,options,at)[0]??{})!==request.to||selectionAdmission!==null&&!selectionAdmission.verify(source,target,option))throw fail();
  const next=open(Object.freeze(target));
  host=next;services=null;pin=target;closed=false;
  await host.refresh();
  return host.status();
 }
 function tick(){
  if(flight)return flight;
  if(closed||busy)return Promise.reject(fail());
  flight=Promise.resolve().then(follow).finally(()=>{flight=null;});return flight;
 }
 async function execute(fn,dispatch){
  const now=time();if(retainedBusy)throw fail();
  // Demand-driven review avoids idle provider traffic. Discovery cannot
  // force fallback or a second execution of an uncertain application call.
  if(!flight&&!busy&&now>=reviewAt&&host.checkpoint()){
   reviewAt=now+60000;
   tick().catch(()=>{});
  }
  if(flight){
   try{await flight;}catch{
    // The runtime independently rechecks lease, fence and signed head.
    // Once exclusion is certified, the old runtime stays closed forever.
    if(closed)throw fail();
   }
  }
  if(closed)throw fail();
  busy++;
  try{
   const h=host;
   services??=h.bindServices(serviceOptions);
   return await dispatch(h,()=>fn(services));
  }finally{busy--;}
 }
 const run=(scope,effects,fn)=>execute(fn,(host,work)=>host.run(scope,effects,work));
 const runPrepared=(plan,fn)=>execute(fn,(host,work)=>host.runPrepared(plan,work));
 // Explicit continuity lane for an already verified owner only. No
 // discovery, transfer vote, lease issuance/renewal or journal acceptance
 // occurs. Exclusive local entry prevents concurrent write/transfer from
 // replacing the exact retained proof before the read response is released.
 async function runRetainedRead(scope,fn){
  time();
  if(closed||flight||busy||host.status().state!=='verified'||typeof fn!=='function')throw fail();
  const h=host;retainedBusy=true;busy++;
  try{
   services??=h.bindServices(serviceOptions);
   const result=await h.runRetainedRead(scope,()=>fn(services));
   if(closed||host!==h||h.status().state!=='verified')throw fail();
   return result;
  }finally{retainedBusy=false;busy--;}
 }
 async function readHostBootstrap(grant,method){
  time();if(closed||flight||busy||host.status().state!=='verified')throw fail();
  const h=host;retainedBusy=true;busy++;
  try{
   const result=await h[method](grant);
   if(closed||host!==h||h.status().state!=='verified')throw fail();
   return result;
  }finally{retainedBusy=false;busy--;}
 }
 const readHostDeviceBootstrap=grant=>readHostBootstrap(grant,'readHostDeviceBootstrap');
 const readHostCalendarBootstrap=grant=>readHostBootstrap(grant,'readHostCalendarBootstrap');
 const readHostPushBootstrap=grant=>readHostBootstrap(grant,'readHostPushBootstrap');
 return Object.freeze({tick,run,runPrepared,runRetainedRead,readHostDeviceBootstrap,readHostCalendarBootstrap,readHostPushBootstrap,currentCheckpoint:()=>closed||flight||busy?null:host.checkpoint(),status:()=>host.status(),close});
}
module.exports={createNativeFleet,rankSuccessors};
