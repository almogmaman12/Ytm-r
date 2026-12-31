'use strict';
const CARDS=['music','pc','chrome','calendar','health'];
const NAV=['dashboard','playing','search','library','queue','pc'];
const ACTIONS=['toggle','next','previous','site','calendar','sync','pc','health','settings'];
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
  async function save(room,input){if(layoutJournal)throw Error('Legacy layout save disabled for staged journal service');const scope=key(room),layout=cleanLayout(input);await init();
    if(leases){
      // The row lock serializes this predicate with lease acquisition. An empty
      // RETURNING result proves no write occurred. Transport failures propagate.
      for(let attempt=0;attempt<2;attempt++){
        const updated=Date.now();
        const rows=operations?(await operations.saveLayout(scope,layout,updated,true)?[{updated}]:[]):await query(`INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until)
          VALUES ($1,$2::jsonb,$3,clock_timestamp()+interval '6 seconds')
          ON CONFLICT(room) DO UPDATE SET layout=EXCLUDED.layout,updated=EXCLUDED.updated,
            lease_until=clock_timestamp()+interval '6 seconds'
          WHERE ytmr_phone_layout_v1.lease_until IS NULL OR ytmr_phone_layout_v1.lease_until<=clock_timestamp()
          RETURNING updated`,[scope,JSON.stringify(layout),String(updated)]);
        if(rows.length)return {updated};
        if(!attempt)await new Promise(resolve=>setTimeout(resolve,6050));
      }
      throw Error('Layout busy');
    }
    const updated=Date.now();if(operations){if(!await operations.saveLayout(scope,layout,updated,false))throw Error('Layout write not confirmed');return {updated};}await query('INSERT INTO ytmr_phone_layout_v1(room,layout,updated) VALUES ($1,$2::jsonb,$3) ON CONFLICT(room) DO UPDATE SET layout=EXCLUDED.layout,updated=EXCLUDED.updated',[scope,JSON.stringify(layout),String(updated)]);return {updated};}
  async function load(room){const scope=key(room);await init();if(operations){const row=await (leases?operations.readLayoutLease(scope):operations.loadLayout(scope));if(layoutJournal&&row){if(typeof row.updated!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(row.updated)||BigInt(row.updated)>9223372036854775807n)throw Error('Staged layout version unconfirmed');return {layout:row.layout,updated:row.updated};}return row?{layout:row.layout,updated:Number(row.updated)}:{layout:null};}const rows=await query(leases?
    "UPDATE ytmr_phone_layout_v1 SET lease_until=clock_timestamp()+interval '6 seconds' WHERE room=$1 RETURNING layout::text AS layout,updated":
    'SELECT layout::text AS layout,updated FROM ytmr_phone_layout_v1 WHERE room=$1',[scope]);return rows.length?{layout:cleanLayout(JSON.parse(rows[0].layout)),updated:Number(rows[0].updated)}:{layout:null};}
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
module.exports={cleanLayout,createPhoneLayoutStore};

