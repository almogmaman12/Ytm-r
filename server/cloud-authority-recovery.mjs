// Isolated recovery policy. Never grant production eligibility, initialize or
// retire legacy authority, or infer provider health from UI/user input.
import {isolatedTransportContract as transport} from './cloud-witness-coordinator.mjs';
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const pairs=['retired_read_only>pending','sealed>pending','pending>active','active>sealed'];
export function createRecoveryController({coordinator,witness,adapters,measure,now=Date.now,cooldownMs=60000,maxAgeMs=30000}={}){
  if(coordinator?.productionEligible!==false||!['inspectAuthority','startup','begin','resume'].every(k=>typeof coordinator[k]==='function')||witness?.transport!==transport||typeof witness.recoverPending!=='function'||!adapters||Object.keys(adapters).some(n=>!names.includes(n))||Object.values(adapters).some(a=>a?.transport!==transport||typeof a.inspect!=='function'||typeof a.verifySeal!=='function')||typeof measure!=='function'||!Number.isSafeInteger(cooldownMs)||cooldownMs<1000||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<1000||maxAgeMs>300000)throw Error('Isolated recovery contract required');
  const report=(status,reason,owner=null)=>({status,reason,owner,productionEligible:false});
  let flight,lastClock=now(),nextElectionAt=lastClock+cooldownMs;
  const clock=()=>{const t=now();if(!Number.isSafeInteger(t)||t<lastClock)throw Error('Clock unavailable');lastClock=t;return t;};
  function eligible(m,n,t){return m?.provider===n&&m.health==='healthy'&&m.quotaSource==='provider'&&m.quotaVerified===true&&Number.isSafeInteger(m.checkedAt)&&m.checkedAt<=t&&t-m.checkedAt<=maxAgeMs&&Number.isFinite(m.remainingFraction)&&m.remainingFraction>=.25&&m.remainingFraction<=1&&Number.isFinite(m.latencyMs)&&m.latencyMs>=0;}
  async function run(){try{
    let s;
    try{s=await coordinator.inspectAuthority();}
    catch{
      // A read can fail because the one existing journal has a durable pending
      // proposal. Recover only its exact non-retirement transition, never a
      // different witness or a proposal to retire the legacy writer.
      try{const r=await witness.recoverPending({allowedTransitions:pairs});return report(r.status==='confirmed'?'pending_recovered':'protected','journal_recovery_only');}
      catch{return report('protected','authority_or_journal_unavailable');}
    }
    const raw=JSON.stringify(s);clock();
    if(s.phase==='migration_read_only')return report('protected','explicit_retirement_required');
    if(s.phase==='pending'){const r=await coordinator.resume(raw);return report(r.status,r.reason||'exact_pending_only',r.status==='active'?r.owner??s.owner:null);}
    if(s.phase==='active'){const r=await coordinator.startup();return report(r.status,r.reason||'existing_owner_only',r.status==='active_fixture_verified'?r.owner:null);}
    if(!['retired_read_only','sealed'].includes(s.phase))return report('protected','sealed_authority_required');
    if(clock()<nextElectionAt)return report('deferred','cooldown');
    // Rank fresh bounded telemetry first; complete canonical seal scans can
    // be costly. Verify in deterministic order and stop after the first exact
    // candidate. A failed *read-only* proof can move to the next candidate,
    // but an attempted election can never do so.
    const candidates=[];
    for(const n of names){
      if(!adapters[n])continue;
      try{const m=await measure(n);if(eligible(m,n,clock()))candidates.push({n,m:structuredClone(m)});}catch{}
    }
    const t=clock(),available=candidates.filter(({n,m})=>eligible(m,n,t));
    available.sort((a,b)=>Math.floor(b.m.remainingFraction*20)-Math.floor(a.m.remainingFraction*20)||
      Math.floor(a.m.latencyMs/100)-Math.floor(b.m.latencyMs/100)||names.indexOf(a.n)-names.indexOf(b.n));
    // Keep a healthy current sealed owner rather than churn for a small
    // estimated advantage. No owner is implied for a retired genesis.
    const best=Math.max(0,...available.map(x=>x.m.remainingFraction));
    const current=available.findIndex(x=>x.n===s.owner&&best-x.m.remainingFraction<=.20);
    if(current>0)available.unshift(...available.splice(current,1));
    let selected;
    for(const c of available){
      try{
        const {n,m}=c,a=adapters[n];
        if(!eligible(m,n,clock()))continue;
        const phase=n===s.owner?'frozen':'standby';
        const matches=g=>g?.phase===phase&&g.epoch===s.epoch&&g.revision===s.checkpoint.revision&&g.digest===s.checkpoint.digest;
        if(!matches(await a.inspect())||await a.verifySeal(s.epoch,structuredClone(s.checkpoint))!==true||
          !matches(await a.inspect())||!eligible(m,n,clock()))continue;
        selected=c;break;
      }catch{}
    }
    if(!selected)return report('protected','no_verified_candidate');
    nextElectionAt=clock()+cooldownMs;
    const r=await coordinator.begin(selected.n,raw,()=>eligible(selected.m,selected.n,clock()));
    return report(r.status,r.reason||'selected_verified_candidate',r.status==='pending'?r.owner:null);
  }catch{return report('protected','recovery_unconfirmed');}}
  // Pace repeated failed proof/candidate checks; no cached writer permission,
  // automatic timer, alternate witness, or retry of a different proposal.
  let failures=0,nextProbeAt=0;
  const progress=new Set(['pending_recovered','pending','active','active_fixture_verified']);
  async function paced(){
    let t;
    try{t=clock();}catch{return report('protected','clock_unavailable');}
    if(t<nextProbeAt)return report('deferred','recovery_backoff');
    const result=await run();
    try{t=clock();}catch{return report('protected','clock_unavailable');}
    // Explicit manual retirement is not provider failure; the next tick may
    // observe a separately verified authorized transition immediately.
    if(result.status==='protected'&&result.reason!=='explicit_retirement_required'){
      failures=Math.min(failures+1,10);
      nextProbeAt=t+Math.min(300000,1000*2**(failures-1));
    }else if(progress.has(result.status)||result.reason==='cooldown'||result.reason==='explicit_retirement_required'){
      failures=0;nextProbeAt=0;
    }
    return result;
  }
  return Object.freeze({tick(){if(!flight)flight=paced().finally(()=>{flight=null;});return flight;},productionEligible:false});
}
