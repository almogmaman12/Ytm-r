// Isolated one-shot scheduled fixture, never imported by production.
// The caller must independently verify the disposable DB/Worker binding and
// token's Specified Workers Editor scope. This client cannot create either.
const hex32=/^[a-f0-9]{32}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
  workerPattern=/^ytmr-(?:d1-)?fence-capability-[0-9]{8}-[0-9]{4}$/;
function cronAt(ms){const d=new Date(ms);return [d.getUTCMinutes(),d.getUTCHours(),d.getUTCDate(),d.getUTCMonth()+1,'*'].join(' ');}
export function createScopedFixtureSchedule({account,worker,token,marker,claimInstall,now=Date.now,fetchImpl=fetch}={}){
  if(typeof account!=='string'||!hex32.test(account)||typeof worker!=='string'||!workerPattern.test(worker)||
    typeof token!=='string'||token.length<20||token.length>200||/\s/.test(token)||
    marker?.purpose!=='ytmr-d1-fence-capability-v1'||marker?.state!=='pending'||!uuid.test(marker?.database_id||'')||
    !Number.isSafeInteger(marker?.target_minute)||marker.target_minute%60000!==0||
    typeof claimInstall!=='function'||typeof now!=='function'||typeof fetchImpl!=='function')throw Error('Exact disposable fixture configuration required');
  const target=marker.target_minute,cron=cronAt(target);
  const endpoint='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/'+worker+'/schedules';
  const same=arr=>arr.length===1&&arr[0]===cron;
  const report=(status,reason)=>({status,reason,cron,productionEligible:false});
  async function request(method,data){
    const r=await fetchImpl(endpoint,{method,redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
    if(!r.ok)throw Error('Scoped schedule request unavailable');
    const raw=await r.text();if(raw.length>16384)throw Error('Schedule response exceeds bound');
    const p=JSON.parse(raw);
    if(p?.success!==true||!Array.isArray(p.result)||p.result.length>8||
       p.result.some(x=>typeof x?.cron!=='string'||x.cron.length>100))throw Error('Schedule readback unavailable');
    return p.result.map(x=>x.cron);
  }
  let attempted=false,tail=Promise.resolve();
  const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
  async function inspect(){
    try{const existing=await request('GET');return existing.length===0?report('empty','verified_empty'):
      same(existing)?report('exact','verified_single_schedule'):report('blocked','unexpected_schedule');}
    catch{return report('unconfirmed','schedule_readback_unavailable');}
  }
  async function install(confirmation){
    try{
      const at=now();if(confirmation!==true||attempted||!Number.isSafeInteger(at)||target-at<45*60000||target-at>24*3600000)
        return report('blocked','explicit_exact_window_required');
      const prior=await request('GET');
      if(same(prior))return report('exact','already_verified_do_not_repeat');
      if(prior.length!==0)return report('blocked','unexpected_schedule');
      attempted=true;
      // The caller must durably consume this exact isolated operation BEFORE
      // the first possible schedule mutation. An uncertain/missing claim is
      // not permission to try again on another process.
      if(await claimInstall(Object.freeze({account,worker,databaseId:marker.database_id,target,cron}))!==true)
        return report('blocked','durable_install_claim_unavailable');
      try{await request('PUT',[{cron}]);}catch{/* lost response: only read back, never blind retry */}
      const after=await request('GET');
      return same(after)?report('exact','verified_single_schedule'):report('unconfirmed','schedule_not_verified');
    }catch{return report('unconfirmed','scoped_request_unavailable');}
  }
  async function cleanup(confirmation){
    if(confirmation!==true)return report('blocked','explicit_cleanup_required');
    try{
      const prior=await request('GET');if(!prior.length)return report('empty','verified_empty');
      if(!same(prior))return report('blocked','unexpected_schedule_never_overwrite');
      try{await request('PUT',[]);}catch{}
      const result=await request('GET');
      return result.length===0?report('empty','verified_removed'):report('unconfirmed','cleanup_not_verified');
    }catch{return report('unconfirmed','cleanup_readback_unavailable');}
  }
  return Object.freeze({inspect:()=>serial(inspect),install:c=>serial(()=>install(c)),cleanup:c=>serial(()=>cleanup(c)),productionEligible:false});
}
