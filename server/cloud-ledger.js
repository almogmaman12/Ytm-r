'use strict';
// D1 is the single CAS witness. A ready epoch is immutable on both Postgres
// servers. Exactly one contender may consume it and advance the writer epoch.
const {createD1}=require('./cloudflare-d1');
const NEXT=Object.freeze({Neon:'Supabase',Supabase:'Neon'});
const initial=()=>({source:'Neon',epoch:1,ready:false,cursor:'0',digest:'',verifiedAt:0,tables:0,history:[]});
const knownProvider=name=>typeof name==='string'&&Object.hasOwn(NEXT,name);
const validEpoch=value=>Number.isSafeInteger(value)&&value>=1;
const validTime=value=>Number.isSafeInteger(value)&&value>0;
const validCursor=value=>typeof value==='string'&&/^(0|[1-9]\d{0,18})$/.test(value)&&BigInt(value)<=9223372036854775807n;
const validDigest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const invalid=()=>Object.assign(Error('Invalid witness'),{code:'WITNESS_INVALID'});

function validEvent(event){
  if(!event||!validTime(event.at)||!knownProvider(event.from)||NEXT[event.from]!==event.to||
    typeof event.reason!=='string'||!/^[a-z][a-z0-9_]{0,63}$/.test(event.reason))return false;
  return event.kind==='repair'||event.kind===(event.to==='Neon'?'failback':'failover');
}

function validate(state){
  // Initialized witnesses retain their last sealed proof while the writer is
  // active. A seed with no checkpoint cannot authorize a production writer.
  if(!state||!knownProvider(state.source)||!validEpoch(state.epoch)||typeof state.ready!=='boolean'||
    !validCursor(state.cursor)||!validDigest(state.digest)||!validTime(state.verifiedAt)||
    !Number.isSafeInteger(state.tables)||state.tables<1||!Array.isArray(state.history)||
    state.history.length>24||!state.history.every(validEvent)||
    (Object.hasOwn(state,'neonQuotaHoldAt')&&(!validTime(state.neonQuotaHoldAt)||state.source!=='Supabase'))||
    (state.epoch===1&&(!state.ready||state.source!=='Neon'||state.history.length!==0)))throw invalid();
  return state;
}

function validateTransition(old,next){
  validate(old);
  validate(next);
  const sameHistory=JSON.stringify(next.history)===JSON.stringify(old.history);
  if(!old.ready){
    if(!next.ready||next.epoch!==old.epoch||next.source!==old.source||!sameHistory||
      next.neonQuotaHoldAt!==old.neonQuotaHoldAt||BigInt(next.cursor)<BigInt(old.cursor))throw invalid();
    return;
  }
  if(next.ready||next.epoch!==old.epoch+1||next.cursor!==old.cursor||next.digest!==old.digest||
    next.verifiedAt!==old.verifiedAt||next.tables!==old.tables)throw invalid();
  const event=next.history[0];
  const ownershipChanged=next.source!==old.source;
  if(ownershipChanged||!sameHistory){
    const expectedKind=ownershipChanged?(next.source==='Neon'?'failback':'failover'):'repair';
    if(event?.kind!==expectedKind||event.from!==old.source||event.to!==NEXT[old.source]||
      JSON.stringify(next.history.slice(1))!==JSON.stringify(old.history.slice(0,23)))throw invalid();
  }
  let hold=old.neonQuotaHoldAt;
  if(ownershipChanged&&next.source==='Neon')hold=undefined;
  if(ownershipChanged&&event.reason==='provider_quota'&&next.source==='Supabase')hold=event.at;
  if(next.neonQuotaHoldAt!==hold)throw invalid();
}

function transition(current,source,reason,now=Date.now()){
  if(!current.ready||!knownProvider(source)||!validDigest(current.digest)||!validEpoch(current.epoch+1))throw Error('No verified checkpoint');
  const next={...current,epoch:current.epoch+1,source,ready:false};
  if(source!==current.source){
    const event={at:now,kind:source==='Neon'?'failback':'failover',from:current.source,to:source,reason};
    next.history=[event,...current.history].slice(0,24);
  }
  return next;
}
function ledger(env,observe,onUsage,fetchImpl=globalThis.fetch){
  const d1=createD1(env,fetchImpl,onUsage);
  if(!d1)throw Error('Missing witness');
  async function run(sql,params,requirePrimary=false){
    const start=Date.now();
    try{return await d1(sql,params,requirePrimary);}
    finally{observe('d1',Date.now()-start);}
  }
  async function load(){
    // Accept only primary-confirmed reads. Older D1 responses may omit
    // that metadata, in which case RETURNING forces a primary round trip.
    const rows=await run('SELECT body FROM ytmr_writer_v1 WHERE id=1',[],true);
    const [r]=rows??await run('UPDATE ytmr_writer_v1 SET id=id WHERE id=1 RETURNING body');
    if(!r)throw Object.assign(Error('Missing witness'),{code:'WITNESS_MISSING'});
    if(typeof r.body!=='string')throw invalid();
    let state;
    try{state=JSON.parse(r.body);}catch{throw invalid();}
    return validate(state);
  }
  async function cas(old,next){
    validateTransition(old,next);
    const rows=await run('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=? RETURNING id',[JSON.stringify(next),JSON.stringify(old)]);
    if(rows.length!==1||rows[0].id!==1)throw Error('Lost ownership race');
    return next;
  }
  // Boot only reconciles a provisioned witness. It never initializes an empty
  // database or interprets a missing row as a new deployment.
  return {init:load,load,cas};
}
module.exports={ledger,transition,initial,NEXT};
