'use strict';
const {pairedPermissionState}=require('./relay-device-auth');
const {coordinationTopology}=require('./cloud-failure-domains');
// The only authority is the D1 CAS witness. This report never grants access.
function resilience(routing,shadow=null){
  const r=routing?.replication,witness=routing?.witness||'pending';
  const database=routing?.database||'pending';
  const sealed=!!r?.ready&&witness==='verified'&&database==='verified';
  const mode=witness!=='verified'||database!=='verified'?'blocked':r?.state==='blocked'?'degraded':'normal';
  const adapters=['Neon','Supabase'].map(name=>{
    const role=name===routing?.primary?'primary':'standby';
    const quotaBlocked=role==='standby'&&name===r?.target&&r.targetQuotaExhausted===true;
    const eligible=sealed&&routing?.health?.[name]==='connected'&&!quotaBlocked;
    return {name,role,eligible,reason:quotaBlocked?'quota_pressure':eligible?'verified':'verification_required'};
  });
  adapters.push({name:'Cloudflare D1',role:'witness',eligible:false,reason:'shared_failure_domain'},
    {name:'Turso',role:shadow?.enabled?'shadow':'archive',eligible:false,reason:!shadow?.enabled?'adapter_disabled':
      shadow.phase==='verified'?(shadow.stale===true||shadow.sourceAdvanced===true?'historical_checkpoint':'writer_not_qualified'):'verification_required'});
  return {mode,witness,database,adapters,journal:{mode:'staged',active:false},queue:{enabled:false,pending:0,reason:'durability_unverified'},
    coordinationDesign:coordinationTopology(),
    ...(sealed?{fences:{verified:r.tables,total:r.tables}}:{})};
}
const playback=new Set(['get_state','play','pause','toggle','next','previous','volume','seek','skip']);
function emergencyAllowed(role,msg,{joined,paired,secure,pcOnline}){
  if(!joined||paired||!secure)return false;
  if(role==='pc')return ['state','command_receipt','connection_probe_result'].includes(msg.type);
  if(role!=='phone'||msg.type!=='cmd')return false;
  // Live connection diagnostics disclose only established device connectivity
  // and sanitized version status. They do not authorize file/tab access.
  if(msg.cmd==='connection_check')return true;
  if(msg.cmd==='ops_cloud')return !msg.value?.action||msg.value.action==='sync';
  return !!pcOnline&&playback.has(msg.cmd);
}
// No cached guest permission can authorize a command in degraded mode.
async function verifyGuestAuthority(guest,{lookup,active,profile,uncertain}){
  if(!guest||uncertain())return 'unavailable';
  try{
    const current=await lookup(guest.id);
    if(uncertain())return 'unavailable';
    return pairedPermissionState(guest,current,active,profile);
  }catch{return 'unavailable';}
}
module.exports={resilience,emergencyAllowed,verifyGuestAuthority};
