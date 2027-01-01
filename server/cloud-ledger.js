'use strict';
// D1 is the single CAS witness. A ready epoch is immutable on both Postgres
// servers. Exactly one contender may consume it and advance the writer epoch.
const {createD1}=require('./cloudflare-d1');
const {createHash}=require('node:crypto');
const {parseSealedLegacyWitness}=require('./cloud-witness-migration');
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
  // Process-local read-only exact-body observation, not a new witness or
  // durable authorization. Invalidate before EVERY load/CAS attempt; a
  // late older read must not restore evidence after a newer observation
  // or a possibly committed mutation. Only the existing primary readback
  // establishes raw-byte evidence, never a CAS acknowledgement alone.
  let observation=null,latestTicket=null,pendingCas=0;
  function invalidate(){observation=null;return latestTicket={};}
  const rawDigest=raw=>createHash('sha256').update(raw,'utf8').digest('hex');
  function observedSealedDigest(expected){
    if(!observation||pendingCas)return null;
    try{
      const raw=JSON.stringify(expected);
      return typeof raw==='string'&&Buffer.byteLength(raw)<=32768&&rawDigest(raw)===observation.digest?observation.digest:null;
    }catch{return null;}
  }
  async function run(sql,params,requirePrimary=false){
    const start=Date.now();
    try{return await d1(sql,params,requirePrimary);}
    finally{observe('d1',Date.now()-start);}
  }
  async function readWitness(allowFallback){
    // Accept only primary-confirmed reads. Ordinary legacy authority
    // retains its existing RETURNING fallback when D1 metadata is missing.
    // Optional observation MUST NOT spend a write just to get primary proof.
    const ticket=invalidate();
    let rows=await run('SELECT body FROM ytmr_writer_v1 WHERE id=1',[],true);
    if(rows===null){
      if(!allowFallback)throw Object.assign(Error('Primary witness read unconfirmed'),{code:'WITNESS_PRIMARY_UNCONFIRMED'});
      rows=await run('UPDATE ytmr_writer_v1 SET id=id WHERE id=1 RETURNING body');
    }
    const [r]=rows;
    if(!r)throw Object.assign(Error('Missing witness'),{code:'WITNESS_MISSING'});
    if(typeof r.body!=='string')throw invalid();
    let state;
    try{state=JSON.parse(r.body);}catch{throw invalid();}
    validate(state);
    if(ticket===latestTicket&&!pendingCas&&state.ready===true&&Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)&&
       r&&typeof r==='object'&&Object.keys(r).length===1&&Object.hasOwn(r,'body')){
      // The migration parser checks the actual exact serialized v1 shape:
      // all 18 tables, safe epoch, exact keys, canonical encoding and history.
      // Unknown/historical encodings still follow the old runtime validator;
      // they simply cannot become a migration observation.
      try{
        parseSealedLegacyWitness(r.body);
        observation={digest:rawDigest(r.body)};
      }catch{}
    }
    return state;
  }
  async function cas(old,next){
    invalidate();pendingCas++;
    try{
      validateTransition(old,next);
      const rows=await run('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=? RETURNING id',[JSON.stringify(next),JSON.stringify(old)]);
      if(rows.length!==1||rows[0].id!==1)throw Error('Lost ownership race');
      return next;
    }finally{
      // A reader could complete while a CAS is in flight. Neither that
      // read nor the CAS ACK is independent post-commit raw evidence.
      pendingCas--;invalidate();
    }
  }
  // Boot only reconciles a provisioned witness. It never initializes an empty
  // database or interprets a missing row as a new deployment.
  const load=()=>readWitness(true),loadReadOnly=()=>readWitness(false);
  return {init:load,load,loadReadOnly,cas,observedSealedDigest};
}
module.exports={ledger,transition,initial,NEXT};
