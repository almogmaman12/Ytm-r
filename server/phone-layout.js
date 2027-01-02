'use strict';
const {canonicalJson}=require('./cloud-portable');
const uncertainLayoutMutations=new WeakSet();
function layoutMutationUnconfirmed(){
  const error=Error('Layout save outcome unconfirmed');uncertainLayoutMutations.add(error);return error;
}
const isLayoutMutationUnconfirmed=error=>!!error&&(typeof error==='object'||typeof error==='function')&&uncertainLayoutMutations.has(error);
const CARDS=['music','pc','chrome','calendar','health'];
const NAV=['dashboard','playing','search','library','queue','pc'];
const ACTIONS=['toggle','next','previous','site','calendar','sync','pc','health','settings'];
// Legacy phone versions double as JS Date timestamps. Preserve exact full
// int64 in the portable/native adapter; this cap applies only to legacy saves.
const LEGACY_LAYOUT_VERSION_MAX='8640000000000000',INT64_MAX='9223372036854775807';
function exactVersion(value){
  const raw=typeof value==='number'&&Number.isSafeInteger(value)?String(value):typeof value==='bigint'?String(value):value;
  if(typeof raw!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(raw)||BigInt(raw)>BigInt(INT64_MAX))throw Error('Layout version unavailable');
  return raw;
}
function validLayoutExpectedVersion(value){
  return value===null||(typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value)&&BigInt(value)<=BigInt(INT64_MAX));
}
function legacyVersion(value,forWrite=false){
  const raw=exactVersion(value);
  if(BigInt(raw)>BigInt(LEGACY_LAYOUT_VERSION_MAX)){
    if(forWrite)throw Error('Layout version unavailable');
    // Older phones can still load the layout without a misleading date.
    return {updated:null,version:raw};
  }
  return {updated:Number(raw)};
}
function confirmLayoutVersion(value,requested,expected,upper=LEGACY_LAYOUT_VERSION_MAX){
  try{
    if(typeof value!=='string')throw Error();
    const actual=BigInt(exactVersion(value)),base=BigInt(exactVersion(requested)),limit=BigInt(upper);
    if(actual<base||actual>limit)throw Error();
    if(expected===null&&actual!==base)throw Error();
    if(typeof expected==='string'){
      const prior=BigInt(exactVersion(expected))+1n,want=prior>base?prior:base;
      if(actual!==want)throw Error();
    }
    return {updated:value};
  }catch{throw layoutMutationUnconfirmed();}
}
function confirmLayoutSave(rows,scope,input,requested,expected,upper=LEGACY_LAYOUT_VERSION_MAX){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  try{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==3||
      !['room','layout','updated'].every(k=>Object.hasOwn(row,k))||row.room!==scope||typeof row.layout!=='string'||
      canonicalJson(row.layout)!==canonicalJson(JSON.stringify(input)))throw Error();
    return confirmLayoutVersion(row.updated,requested,expected,upper);
  }catch{throw layoutMutationUnconfirmed();}
}
function confirmNamedLayoutSave(row,requested,expected){
  if(row===null)return null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==1||!Object.hasOwn(row,'updated'))throw layoutMutationUnconfirmed();
  return confirmLayoutVersion(row.updated,requested,expected);
}
function confirmLayoutRead(rows,scope,leases=false){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  const keys=leases?['room','layout','updated','lease_valid']:['room','layout','updated'];
  try{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==keys.length||
      !keys.every(k=>Object.hasOwn(row,k))||row.room!==scope||typeof row.layout!=='string'||typeof row.updated!=='string'||
      leases&&row.lease_valid!=='1')throw Error();
    return {layout:cleanLayout(JSON.parse(row.layout)),updated:exactVersion(row.updated)};
  }catch{throw Error('Layout read outcome unconfirmed');}
}
function confirmNamedLayoutRead(row){
  if(row===null)return null;
  try{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||
      !['layout','updated'].every(k=>Object.hasOwn(row,k))||typeof row.updated!=='string')throw Error();
    return {layout:cleanLayout(row.layout),updated:exactVersion(row.updated)};
  }catch{throw Error('Layout read outcome unconfirmed');}
}
function cleanLayout(v){
  if(!v||typeof v!=='object'||!Array.isArray(v.cards)||!Array.isArray(v.nav)||!Array.isArray(v.actions))throw Error('Invalid layout');
  function rows(source,allowed,wide){
    if(source.length!==allowed.length)throw Error('Invalid layout rows');
    const seen=new Set();
    return source.map(r=>{
      if(!r||!allowed.includes(r.id)||seen.has(r.id)||typeof r.show!=='boolean'||wide&&typeof r.wide!=='boolean')throw Error('Invalid row');
      seen.add(r.id);return {id:r.id,show:r.id==='dashboard'||r.id==='playing'||r.show,...(wide?{wide:r.wide}:{})};
    });
  }
  if(!['playing','dashboard'].includes(v.landing)||!['normal','compact'].includes(v.density)||v.actions.length>ACTIONS.length||v.actions.some(x=>!ACTIONS.includes(x))||new Set(v.actions).size!==v.actions.length)throw Error('Invalid layout values');
  return {landing:v.landing,density:v.density,cards:rows(v.cards,CARDS,true),actions:[...v.actions],nav:rows(v.nav,NAV,false)};
}
function createPhoneLayoutStore(query,{leases=false,operations=null,schemaInitializer=null,layoutJournal=null,ownerLayoutWrite=null}={}){
  // No implicit routing. A separate staged service instance must use a
  // branded in-process dispatcher capability, verified existing schema,
  // and non-mutating loads. Never mix direct legacy saves with a pending
  // journal intent in the same configured service.
  if(layoutJournal!==null&&(!query||!operations||leases||typeof schemaInitializer!=='function'||!require('./cloud-named-dispatch').isStagedLayoutCapability(layoutJournal,operations)))throw Error('Staged layout capability unavailable');
  if(operations&&['saveLayout','loadLayout','readLayoutLease'].some(name=>typeof operations[name]!=='function'))throw Error('Invalid layout operations');
  let initialized=null;
  function init(){if(!query)throw Error('Neon unavailable');if(!initialized)initialized=(schemaInitializer?Promise.resolve().then(()=>{if(!operations)throw Error('Provider operations required');return layoutJournal?Promise.resolve(schemaInitializer()).then(verified=>{if(verified!==true)throw Error('Staged layout schema unverified');return verified;}):schemaInitializer();}):query('CREATE TABLE IF NOT EXISTS ytmr_phone_layout_v1 (room text PRIMARY KEY, layout jsonb NOT NULL, updated bigint NOT NULL)').then(()=>leases?query('ALTER TABLE ytmr_phone_layout_v1 ADD COLUMN IF NOT EXISTS lease_until timestamptz'):undefined)).catch(e=>{initialized=null;throw e;});return initialized;}
  function key(room){if(typeof room!=='string'||!/^[0-9a-f]{64}$/.test(room))throw Error('Invalid scope');return room;}
  async function rawSave(scope,layout,updated,expected){
    const values=[scope,JSON.stringify(layout),String(updated)];
    const leaseValue=leases?",clock_timestamp()+interval '6 seconds'":'';
    const leaseUpdate=leases?",lease_until=clock_timestamp()+interval '6 seconds'":'';
    const leaseGuard=leases?' AND (ytmr_phone_layout_v1.lease_until IS NULL OR ytmr_phone_layout_v1.lease_until<=clock_timestamp())':'';
    const upperGuard=`ytmr_phone_layout_v1.updated>=0 AND ytmr_phone_layout_v1.updated<${LEGACY_LAYOUT_VERSION_MAX}`;
    const returning=' RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated';
    if(typeof expected==='string')return query(`UPDATE ytmr_phone_layout_v1 SET layout=$2::jsonb,updated=GREATEST($3::bigint,ytmr_phone_layout_v1.updated+1)${leaseUpdate}
      WHERE room=$1 AND updated=$4::bigint AND ${upperGuard}${leaseGuard}${returning}`,[...values,expected]);
    const conflict=expected===null?'DO NOTHING':`DO UPDATE SET layout=EXCLUDED.layout,updated=GREATEST(EXCLUDED.updated,ytmr_phone_layout_v1.updated+1)${leaseUpdate}
      WHERE ${upperGuard}${leaseGuard}`;
    return query(`INSERT INTO ytmr_phone_layout_v1(room,layout,updated${leases?',lease_until':''})
      VALUES ($1,$2::jsonb,$3${leaseValue}) ON CONFLICT(room) ${conflict}${returning}`,values);
  }
  const conflict=()=>({outcome:'conflict',error:'Cloud layout changed, is busy, or its version is unavailable. Your local layout is unchanged.'});
  async function save(room,input,expectedVersion){if(layoutJournal)throw Error('Legacy layout save disabled for staged journal service');const scope=key(room),layout=cleanLayout(input);
    if(expectedVersion!==undefined&&!validLayoutExpectedVersion(expectedVersion))throw Error('Invalid expected layout version');
    await init();
    if(leases){
      // The row lock serializes this predicate with lease acquisition. An empty
      // RETURNING result proves no write occurred. Transport failures propagate.
      for(let attempt=0;attempt<2;attempt++){
        const updated=legacyVersion(Date.now(),true).updated;
        const row=operations?confirmNamedLayoutSave(await operations.saveLayout(scope,layout,updated,true,true,expectedVersion),updated,expectedVersion):
          confirmLayoutSave(await rawSave(scope,layout,updated,expectedVersion),scope,layout,updated,expectedVersion);
        if(row!==null)return legacyVersion(row.updated,true);
        if(!attempt)await new Promise(resolve=>setTimeout(resolve,6050));
      }
      if(expectedVersion!==undefined)return conflict();
      throw Error('Layout busy or version unavailable');
    }
    const updated=legacyVersion(Date.now(),true).updated;
    const row=operations?confirmNamedLayoutSave(await operations.saveLayout(scope,layout,updated,false,true,expectedVersion),updated,expectedVersion):
      confirmLayoutSave(await rawSave(scope,layout,updated,expectedVersion),scope,layout,updated,expectedVersion);
    if(!row){if(expectedVersion!==undefined)return conflict();throw Error('Layout version unavailable');}
    return legacyVersion(row.updated,true);}
  async function load(room){
    const scope=key(room);await init();
    const row=operations?confirmNamedLayoutRead(await (leases?operations.readLayoutLease(scope):operations.loadLayout(scope))):
      confirmLayoutRead(await query(leases?
        "UPDATE ytmr_phone_layout_v1 SET lease_until=GREATEST(lease_until,clock_timestamp()+interval '6 seconds') WHERE room=$1 RETURNING room,layout::text AS layout,CAST(updated AS TEXT) AS updated,CAST(CASE WHEN lease_until>=statement_timestamp()+interval '6 seconds' THEN 1 ELSE 0 END AS TEXT) AS lease_valid":
        'SELECT room,layout::text AS layout,CAST(updated AS TEXT) AS updated FROM ytmr_phone_layout_v1 WHERE room=$1',[scope]),scope,leases);
    if(!row)return {layout:null};
    return layoutJournal?{layout:row.layout,updated:row.updated}:{layout:row.layout,...legacyVersion(row.updated)};
  }
  async function saveJournaled(room,input,request,context){
    const outcome=status=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false});
    // This is an internal staged intent, not the existing owner's public
    // phone_layout frame: its request ID is transient and lacks an exact
    // base version, accepted head, and stable operation identity.
    let scope,layout,intent;
    try{
      scope=key(room);layout=cleanLayout(input);
      const raw=JSON.stringify(request);if(typeof raw!=='string'||Buffer.byteLength(raw)>1024*1024)return outcome('invalid_request');
      intent=JSON.parse(raw);
      if(!intent||typeof intent!=='object'||Array.isArray(intent)||Object.keys(intent).length!==4||
       !['type','operation','expectedHead','time'].every(k=>Object.hasOwn(intent,k))||!['layout-create','layout-update'].includes(intent.type)||
       !context||typeof context!=='object')return outcome('invalid_request');
      const op=intent.operation;
      if(!op||op.scope!==scope||JSON.stringify(op.layout)!==JSON.stringify(layout)||
       (intent.type==='layout-create'?op.expectedVersion!==null:typeof op.expectedVersion!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(op.expectedVersion)||BigInt(op.expectedVersion)>9223372036854775807n))return outcome('invalid_request');
    }catch{return outcome('invalid_request');}
    try{await init();}catch{return outcome('unavailable_unqualified');}
    try{
      // Only the configured staged dispatcher can admit the exact intent
      // and opaque authenticated context; do not invent authorization here.
      const result=await layoutJournal.submit(intent,context);
      if(!result||result.applicationAck!==false||result.authorityGranted!==false||result.productionEligible!==false)return outcome('pending_confirmation');
      const safe=['committed_fixture_verified','pending_confirmation','invalid_request','requires_conflict_resolution','unavailable_unqualified','admission_unconfirmed','authority_changed','qualification_changed','busy'];
      // Never return updated/layout or an ordinary success result, even
      // after synthetic native receipt verification. No legacy fallback.
      return outcome(safe.includes(result.status)?result.status:'pending_confirmation');
    }catch{return outcome('pending_confirmation');}
  }
  async function saveIndependentLayout(scope,input,expected,typed,verifyOwner){
    if(!require('./cloud-native-independent-layout-core').isIndependentLayoutBaseVerifier(ownerLayoutWrite)||layoutJournal||!operations||typeof schemaInitializer!=='function'||typeof verifyOwner!=='function'||await verifyOwner()!==true)throw Error('Independent layout unavailable');
    const x=require('./cloud-native-independent-layout-core').checkNamedLayoutEffect(key(scope),input,expected,typed);
    if(ownerLayoutWrite.verifyRetained(scope,typed.intent,typed.base,typed.baseProof)!==true)throw Error('Independent layout base signature unavailable');
    await init();if(await verifyOwner()!==true)throw Error('Independent layout unavailable');
    const result=await operations.saveLayoutIfCurrent(scope,input,expected,typed);
    if(await verifyOwner()!==true||!result||Object.keys(result).length!==1||result.updated!==x.applied)throw Error('Independent layout CAS unconfirmed');
    return Object.freeze({status:'verified',applicationAck:false,productionEligible:false});
  }
  return {init,save,load,...(layoutJournal?{saveJournaled}:{}),...(ownerLayoutWrite?{saveIndependentLayout}:{})};
}
module.exports={cleanLayout,createPhoneLayoutStore,LEGACY_LAYOUT_VERSION_MAX,validLayoutExpectedVersion,confirmLayoutSave,isLayoutMutationUnconfirmed,layoutMutationUnconfirmed,confirmLayoutRead};

