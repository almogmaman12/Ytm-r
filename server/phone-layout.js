'use strict';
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
function createPhoneLayoutStore(query,{leases=false,operations=null,schemaInitializer=null,layoutJournal=null}={}){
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
    const returning=' RETURNING CAST(updated AS TEXT) AS updated';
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
        const found=operations?await operations.saveLayout(scope,layout,updated,true,true,expectedVersion):null;
        const rows=operations?(found?[found]:[]):await rawSave(scope,layout,updated,expectedVersion);
        if(rows.length)return legacyVersion(rows[0].updated,true);
        if(!attempt)await new Promise(resolve=>setTimeout(resolve,6050));
      }
      if(expectedVersion!==undefined)return conflict();
      throw Error('Layout busy or version unavailable');
    }
    const updated=legacyVersion(Date.now(),true).updated;
    const row=operations?await operations.saveLayout(scope,layout,updated,false,true,expectedVersion):
      (await rawSave(scope,layout,updated,expectedVersion))[0];
    if(!row){if(expectedVersion!==undefined)return conflict();throw Error('Layout version unavailable');}
    return legacyVersion(row.updated,true);}
  async function load(room){const scope=key(room);await init();if(operations){const row=await (leases?operations.readLayoutLease(scope):operations.loadLayout(scope));if(layoutJournal&&row){if(typeof row.updated!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(row.updated)||BigInt(row.updated)>9223372036854775807n)throw Error('Staged layout version unconfirmed');return {layout:row.layout,updated:row.updated};}return row?{layout:row.layout,...legacyVersion(row.updated)}:{layout:null};}const rows=await query(leases?
    "UPDATE ytmr_phone_layout_v1 SET lease_until=clock_timestamp()+interval '6 seconds' WHERE room=$1 RETURNING layout::text AS layout,CAST(updated AS TEXT) AS updated":
    'SELECT layout::text AS layout,CAST(updated AS TEXT) AS updated FROM ytmr_phone_layout_v1 WHERE room=$1',[scope]);return rows.length?{layout:cleanLayout(JSON.parse(rows[0].layout)),...legacyVersion(rows[0].updated)}:{layout:null};}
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
  return {init,save,load,...(layoutJournal?{saveJournaled}:{})};
}
module.exports={cleanLayout,createPhoneLayoutStore,LEGACY_LAYOUT_VERSION_MAX,validLayoutExpectedVersion};

