'use strict';
// The caller owns the authoritative serial writer/read gate. Compile SQL for
// the selected provider only after entering that gate. No client input may
// select a SQL string or transport, and uncertain outcomes are never retried.
const {operations}=require('./cloud-operations');
const {checked}=require('./cloud-atomic');
const providers=new Set(['Neon','Supabase','Cloudflare D1','Turso']);
const methods=Object.freeze(Object.keys(operations('Neon',()=>{throw Error('Discovery only');})).sort());
const allowed=new Set(methods);
// A staged journal dispatcher has only the ordinary read paths required
// by its explicitly supported effects. Read-shaped mutations must not
// bypass the journal (e.g. readLayoutLease). The live legacy API is unchanged.
const stagedReads=new Set(['loadLayout','loadPreferences']);
const stagedLayoutCapabilities=new WeakMap(),stagedAlertCapabilities=new WeakMap(),stagedCalendarCapabilities=new WeakMap(),stagedWarningCapabilities=new WeakMap();
const dialect=provider=>['Neon','Supabase'].includes(provider)?'postgres':provider;
// createShare uses unique constraints to try up to ten slots; each confirmed
// empty result is followed by a readback before a different slot is tried.
// Any error is propagated, never treated as an empty mutation result.
const multiBatch=Object.freeze({createShare:20});
function validateLease(value){
  if(!value||!providers.has(value.provider)||typeof value.epoch!=='string'||
    !/^[1-9][0-9]{0,18}$/.test(value.epoch)||BigInt(value.epoch)>9223372036854775807n)throw Error('Named database authority unavailable');
  return Object.freeze({provider:value.provider,epoch:value.epoch});
}
function createNamedDispatch({serialize,select,dispatch,journal=null}={}){
  if(![serialize,select,dispatch].every(x=>typeof x==='function')||journal!==null&&!require('./cloud-journal-orchestration').isJournalOrchestrator(journal))throw Error('Invalid named dispatcher');
  async function invoke(name,args){
    if(typeof name!=='string'||!allowed.has(name)||!Array.isArray(args))throw Error('Unknown named operation');
    if(journal&&!stagedReads.has(name))throw Error('Legacy named operation disabled in staged journal mode');
    return serialize(async()=>{
      const initial=validateLease(await select());
      let count=0,previous=initial;
      const adapter=operations(initial.provider,async batch=>{
        if(++count>(multiBatch[name]||1))throw Error('Named operation requires an explicit multi-batch protocol');
        // No lock release between the named invocation's batches. The existing
        // PG router can advance an epoch or change PG owner while executing
        // a confirmed batch. Revalidate its current authority, and never
        // send statements compiled for a different SQL dialect.
        const lease=validateLease(await select());
        if(BigInt(lease.epoch)<BigInt(previous.epoch)||lease.epoch===previous.epoch&&lease.provider!==previous.provider)throw Error('Named authority regressed');
        if(dialect(lease.provider)!==dialect(initial.provider))throw Error('Named provider changed between batches');
        previous=lease;
        const exact=checked(batch).map(({sql,params})=>({sql,params:[...params]}));
        const result=await dispatch(lease,exact,name);
        if(!Array.isArray(result)||result.length!==exact.length||!result.every(Array.isArray))throw Error('Named operation outcome unconfirmed');
        return result;
      });
      return adapter[name](...args);
    });
  }
  // Explicit internal typed journal request only. Legacy named operations
  // do not have stable intent IDs and cannot be inferred to be journal-safe.
  // Existing router passes no journal, and sees the exact same legacy API.
  // No fallback to legacy SQL after any journal attempt.
  async function executeJournaled(request,context,acceptedTypes=null){
    if(!journal)return Object.freeze({status:'unavailable_unqualified',applicationAck:false,authorityGranted:false,productionEligible:false});
    let intent;
    try{const raw=JSON.stringify(request);if(typeof raw!=='string'||Buffer.byteLength(raw)>1024*1024)throw Error('Invalid request');intent=JSON.parse(raw);if(acceptedTypes&&!acceptedTypes.includes(intent?.type))throw Error('Invalid request type');}
    catch{return Object.freeze({status:'invalid_request',applicationAck:false,authorityGranted:false,productionEligible:false});}
    return serialize(async()=>{
      let initial;try{initial=validateLease(await select());}
      catch{return Object.freeze({status:'unavailable_unqualified',applicationAck:false,authorityGranted:false,productionEligible:false});}
      return journal.execute(initial,intent,context,async()=>validateLease(await select()));
    });
  }
  const invokeJournaled=(request,context)=>executeJournaled(request,context);
  const api=Object.create(null);
  for(const name of methods)api[name]=(...args)=>invoke(name,args);
  // Narrow in-process capability, allocated only for an explicitly supplied
  // staged orchestrator. Not in .api, not a WS command or real owner grant.
  let layoutJournal,alertJournal,calendarJournal,warningJournal;
  if(journal){
    layoutJournal=Object.freeze({submit:(request,context)=>{
      if(!request||!['layout-update','layout-create'].includes(request.type))return Promise.resolve(Object.freeze({status:'invalid_request',applicationAck:false,authorityGranted:false,productionEligible:false}));
      return executeJournaled(request,context,['layout-update','layout-create']);
    },productionEligible:false});
    stagedLayoutCapabilities.set(layoutJournal,api);
    alertJournal=Object.freeze({submit:(request,context)=>{
      if(!request||request.type!=='alert-mark-read')return Promise.resolve(Object.freeze({status:'invalid_request',applicationAck:false,authorityGranted:false,productionEligible:false}));
      return executeJournaled(request,context,['alert-mark-read']);
    },productionEligible:false});
    stagedAlertCapabilities.set(alertJournal,api);
    calendarJournal=Object.freeze({submit:(request,context)=>{
      if(!request||request.type!=='calendar-refresh')return Promise.resolve(Object.freeze({status:'invalid_request',applicationAck:false,authorityGranted:false,productionEligible:false}));
      return executeJournaled(request,context,['calendar-refresh']);
    },productionEligible:false});
    stagedCalendarCapabilities.set(calendarJournal,api);
    warningJournal=Object.freeze({submit:(request,context)=>{
      if(!request||request.type!=='cloud-warning-enable')return Promise.resolve(Object.freeze({status:'invalid_request',applicationAck:false,authorityGranted:false,productionEligible:false}));
      return executeJournaled(request,context,['cloud-warning-enable']);
    },productionEligible:false});
    stagedWarningCapabilities.set(warningJournal,api);
  }
  return Object.freeze({invoke,invokeJournaled,api:Object.freeze(api),...(layoutJournal?{layoutJournal,alertJournal,calendarJournal,warningJournal}:{})});
}
module.exports={createNamedDispatch,methods,isStagedLayoutCapability:(value,api)=>!!value&&!!api&&stagedLayoutCapabilities.get(value)===api,isStagedAlertCapability:(value,api)=>!!value&&!!api&&stagedAlertCapabilities.get(value)===api,isStagedCalendarCapability:(value,api)=>!!value&&!!api&&stagedCalendarCapabilities.get(value)===api,isStagedWarningCapability:(value,api)=>!!value&&!!api&&stagedWarningCapabilities.get(value)===api};


