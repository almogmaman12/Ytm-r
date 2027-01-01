'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),{PGlite}=require('@electric-sql/pglite');
const {router}=require('./cloud-router'),{endpoint}=require('./cloud-postgres'),{initial}=require('./cloud-ledger'),{budget}=require('./cloud-storage');
test('manual PostgreSQL promotion requires owner confirmation, exact sealed checkpoint, verified quota and cooldown',async t=>{
  const engines={},db={};
  let at=Date.parse('2026-01-01T00:00:00Z'),state=initial(),witnessDown=false,pressure='normal',flipTarget=false;
  const now=()=>at,stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','copy',50000,true,now)};
  stores.neon.providerPressure=()=>pressure;stores.supabase.providerPressure=()=>pressure;
  stores.neon.manualPromotionReady=()=>true;stores.supabase.manualPromotionReady=()=>true;stores.d1={witnessReserveReady:()=>true};
  const witness={async init(){return this.load();},async load(){if(witnessDown)throw Error('witness unavailable');return structuredClone(state);},
    async cas(a,b){if(witnessDown||JSON.stringify(state)!==JSON.stringify(a))throw Error('CAS rejected');state=structuredClone(b);return b;}};
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=endpoint(name,{async connect(){return {release(){},async query(sql,p){
      if(name==='Supabase'&&flipTarget&&typeof sql==='string'&&sql.startsWith('BEGIN')){pressure='watch';flipTarget=false;}
      if(typeof sql==='object')return pg.query(sql.text,sql.values);if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
    }};}},()=>{});
  }
  const clock={setTimeout:()=>({unref(){}}),setInterval:()=>({unref(){}}),clearTimeout(){},clearInterval(){}},notices=[];
  const r=router({db,witness,stores,now,log:()=>{},backgroundClock:clock});await r.init();
  r.start();const unsubscribe=r.observeVerifiedCheckpoint(proof=>{
    notices.push({proof,ready:r.status().replication.ready,current:r.isVerifiedCheckpointCurrent(proof)});
    throw Error('Synthetic optional observer failure must not affect authority');
  });
  assert.equal(typeof unsubscribe,'function');assert.equal(r.observeVerifiedCheckpoint(()=>{}),null);
  // Advisory state uses only cached observations; repeated reports don't
  // need any provider read, update, election or sleep-disrupting probe.
  stores.supabase.providerCapacity=()=>({complete:false,missing:['egress','cached_egress'],limitBasis:'published_reference'});
  const before=structuredClone(state);
  const selection=r.status().selection;
  assert.equal(selection.mode,'automatic');assert.equal(selection.activePolicy,'legacy');
  assert.equal(selection.lastElectiveCheck,null);assert.equal(selection.emergencyPolicy,'guarded_postgres_pair');
  assert.equal(selection.current,'Neon');assert.equal(selection.recommended,'Neon');
  assert.deepEqual(selection.providers.map(p=>[p.name,p.certified]),[['Neon',true],['Supabase',true],['D1',false],['Turso',false]]);
  assert.deepEqual(selection.providers[1].quotaMissing,['egress','cached_egress']);
  assert.deepEqual(r.status().selection,selection);assert.deepEqual(state,before);
  delete stores.supabase.providerCapacity;
  await r.query('CREATE TABLE ytmr_manual_fixture_v1 (id text PRIMARY KEY,data jsonb NOT NULL)');
  await r.query("INSERT INTO ytmr_manual_fixture_v1 VALUES ('fixture','{}')");
  await r.tick(true);assert(state.ready);
  assert.equal(notices.length,1);assert(notices[0].ready);assert(notices[0].current);
  assert(Object.isFrozen(notices[0].proof));assert(r.isVerifiedCheckpointCurrent(notices[0].proof));
  assert.equal(r.isVerifiedCheckpointCurrent({...notices[0].proof}),false,'a copied hint is not a current process notification');
  assert.equal(r.status().manualPromotion.reason,'cooldown');
  at+=310000;await r.tick(true);assert.equal(notices.length,1,'ordinary health check on same seal is not a new event');let report=r.status().manualPromotion;
  assert.equal(report.eligible,true);assert.equal(report.target,'Supabase');
  const request={source:report.source,target:report.target,epoch:report.epoch,cursor:report.cursor,confirmation:true};
  const old=structuredClone(state);
  assert.equal((await r.requestPromotion({...request,confirmation:false})).reason,'owner_confirmation_required');
  assert.equal((await r.requestPromotion({...request,target:'Turso'})).reason,'invalid_target');
  assert.equal((await r.requestPromotion({...request,cursor:'999'})).reason,'stale_checkpoint');
  pressure='unknown';assert.equal((await r.requestPromotion(request)).reason,'quota_unverified');
  pressure='watch';assert.equal((await r.requestPromotion(request)).reason,'quota_reserved');
  pressure='normal';stores.d1.witnessReserveReady=()=>false;assert.equal((await r.requestPromotion(request)).reason,'quota_unverified');
  stores.d1.witnessReserveReady=()=>true;stores.supabase.manualPromotionReady=()=>false;assert.equal((await r.requestPromotion(request)).reason,'quota_unverified');
  stores.supabase.manualPromotionReady=()=>true;assert.deepEqual(state,old);
  flipTarget=true;assert.equal((await r.requestPromotion(request)).reason,'quota_reserved');assert.deepEqual(state,old);pressure='normal';
  assert.deepEqual(await r.requestPromotion(request),{status:'promoted',reason:'checkpoint_pending',target:'Supabase'});
  assert.equal(state.source,'Supabase');assert.equal(state.epoch,old.epoch+1);assert.equal(state.ready,false);
  assert.equal(notices.length,1);assert.equal(r.isVerifiedCheckpointCurrent(notices[0].proof),false);
  assert.equal((await r.requestPromotion(request)).reason,'stale_checkpoint');
  assert.equal((await r.query("SELECT id FROM ytmr_manual_fixture_v1"))[0].id,'fixture');
  await assert.rejects(engines.Neon.query("DELETE FROM ytmr_manual_fixture_v1"),/fenced/);
  at+=60000;await r.tick(true);assert(state.ready);
  assert.equal(notices.length,2);assert(notices[1].ready);assert(notices[1].current);
  assert.equal(r.isVerifiedCheckpointCurrent(notices[0].proof),false);
  r.stopBackground();unsubscribe();assert.equal(r.isVerifiedCheckpointCurrent(notices[1].proof),false);
  report=r.status().manualPromotion;assert.equal(report.eligible,false);assert.equal(report.reason,'cooldown');
});

test('lost manual ownership CAS acknowledgement recovers without premature automatic failback',async t=>{
  const engines={},db={};let at=Date.parse('2026-02-01T00:00:00Z'),state=initial(),lose=false,casCount=0;
  const now=()=>at,stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','copy',50000,true,now),
    d1:{witnessReserveReady:()=>true}};
  for(const p of ['neon','supabase']){stores[p].providerPressure=()=> 'normal';stores[p].manualPromotionReady=()=>true;}
  const witness={async init(){return this.load();},async load(){return structuredClone(state);},async cas(a,b){
    if(JSON.stringify(state)!==JSON.stringify(a))throw Error('CAS rejected');state=structuredClone(b);casCount++;if(lose){lose=false;throw Error('Lost CAS acknowledgement');}return b;
  }};
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=endpoint(name,{async connect(){return {release(){},async query(sql,p){
      if(typeof sql==='object')return pg.query(sql.text,sql.values);if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
    }};}},()=>{});
  }
  const r=router({db,witness,stores,now,log:()=>{}});await r.init();
  await r.query('CREATE TABLE ytmr_manual_fixture_v1(id text PRIMARY KEY,data jsonb NOT NULL)');
  await r.query("INSERT INTO ytmr_manual_fixture_v1 VALUES ('fixture','{}')");
  assert.equal(r.status().selection.syncPayload,null,'dirty write has no verified payload');
  await r.tick(true);
  const verifiedPayload=r.status().selection.syncPayload;assert(verifiedPayload?.rowPayloadBytes>0);
  at+=2*3600000;assert.equal(r.status().selection.syncPayload,null,'stale measurement is omitted');at-=2*3600000;
  at+=310000;await r.tick(true);const candidate=r.status().manualPromotion;assert.equal(candidate.eligible,true);
  const request={...candidate,confirmation:true},before=casCount;lose=true;
  const result=await r.requestPromotion(request);assert.equal(result.status,'unconfirmed');assert(r.uncertain());
  assert.equal(r.status().selection.syncPayload,null,'lost ownership acknowledgement cannot publish a current measurement');
  assert.equal(casCount,before+1);assert.equal(state.source,'Supabase');assert.equal(state.ready,false);
  await assert.rejects(engines.Neon.query("DELETE FROM ytmr_manual_fixture_v1"),/fenced/);
  at+=60000;await r.tick(true);assert.equal(state.source,'Supabase','durable transfer cooldown prevents immediate failback after lost ACK');
  assert.equal(state.ready,true);assert.equal((await r.query('SELECT id FROM ytmr_manual_fixture_v1'))[0].id,'fixture');
  assert.equal(r.status().manualPromotion.reason,'cooldown');
});

test('staged symmetric elective selection uses the existing fenced transition and continuous advantage dwell',async t=>{
  const engines={},db={};
  let at=Date.parse('2026-01-01T00:00:00Z'),state=initial(),casTransfers=0,reverse=false,forecastAvailable=true,neonDown=false;
  const now=()=>at,stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','copy',50000,true,now)};
  for(const name of ['Neon','Supabase']){
    const store=stores[name.toLowerCase()];
    store.providerPressure=()=> 'normal';store.manualPromotionReady=()=>true;
    store.providerCapacity=()=>({complete:true,electionReady:true,limitBasis:'provider',observedAt:at,remainingFraction:
      (name==='Neon')===reverse?.94:.55,forecastRemainingFraction:forecastAvailable?((name==='Neon')===reverse?.93:.54):null,forecastObservedAt:forecastAvailable?at:null});
  }
  stores.d1={witnessReserveReady:()=>true};
  const witness={async init(){return this.load();},async load(){return structuredClone(state);},async cas(a,b){
    assert.deepEqual(a,state);if(a.source!==b.source)casTransfers++;state=structuredClone(b);return b;}};
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=endpoint(name,{async connect(){
      if(name==='Neon'&&neonDown)throw Object.assign(Error('Synthetic unavailable'),{code:'ECONNREFUSED'});
      return {release(){},async query(sql,p){
      if(typeof sql==='object')return pg.query(sql.text,sql.values);
      if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
    }};}},()=>{});
  }
  let costAvailable=false;
  const r=router({db,witness,stores,now,log:()=>{},requireCapacityRanking:true,intelligentSelection:true,
    selectionEvidence:()=>costAvailable?{transferCost:{fraction:.02,observedAt:at}}:null});
  await r.init();
  await r.query('CREATE TABLE ytmr_smart_fixture_v1 (id text PRIMARY KEY,data jsonb NOT NULL)');
  await r.query("INSERT INTO ytmr_smart_fixture_v1 VALUES ('fixture','{}')");
  await r.tick(true);assert(state.ready);
  const payload=r.status().selection.syncPayload;
  assert(payload.rowPayloadBytes>0);assert.equal(payload.source,'Neon');assert.equal(payload.target,'Supabase');
  assert.equal(payload.cursor,state.cursor);assert.equal(payload.epoch,state.epoch);assert.equal(payload.quality,'logical_payload_only');assert.equal(payload.observedAt,state.verifiedAt);
  at+=31*60000;await r.tick(true);assert.equal(state.source,'Neon');
  at+=14*60000;await r.tick(true);assert.equal(state.source,'Neon');
  // One missing observation resets the dwell.
  costAvailable=false;at+=2*60000;await r.tick(true);assert.equal(state.source,'Neon');
  const passive=r.status().selection.providers.find(x=>x.name==='Neon').probeEvidence;
  assert.equal(passive.samples,3);assert.equal(passive.successFraction,1);assert(passive.latencyMs>=0);
  assert.deepEqual(r.status().selection.providers.find(x=>x.name==='Neon').probeEvidence,passive,'status is read-only, not a new probe');
  costAvailable=true;forecastAvailable=false;at+=60000;await r.tick(true);assert.equal(state.source,'Neon');
  at+=16*60000;await r.tick(true);assert.equal(state.source,'Neon','verified transfer cost alone cannot elect without complete forecast');
  assert.equal(r.status().selection.providers.find(x=>x.name==='Supabase').reason,'selection_evidence_incomplete');
  assert.deepEqual(r.status().selection.lastElectiveCheck,{at,target:'Supabase',stage:'scheduled_evaluation',reason:'comparison_blocked'});
  forecastAvailable=true;at+=60000;await r.tick(true);assert.equal(state.source,'Neon');
  assert.equal(r.status().selection.lastElectiveCheck.reason,'advantage_dwell');
  let checks=0;stores.d1.witnessReserveReady=()=>++checks===1;
  at+=16*60000;await r.tick(true);assert.equal(checks,2);assert.equal(state.source,'Neon','lost reserve at fenced CAS blocks and resets dwell');
  const countsBeforeStatus=checks;assert.deepEqual(r.status().selection.lastElectiveCheck,{at,target:'Supabase',stage:'fenced_recheck',reason:'witness_reserve_unverified'});
  // status() already reads manual-promotion reserve callbacks; the new
  // selection observation never invokes the actual elective check again.
  assert.equal(state.source,'Neon');assert(checks<=countsBeforeStatus+1);
  stores.d1.witnessReserveReady=()=>true;at+=60000;await r.tick(true);assert.equal(state.source,'Neon','recheck failure resets sustained advantage');
  at+=16*60000;await r.tick(true);assert.equal(state.source,'Supabase');
  assert.equal(state.history[0].reason,'intelligent_selection');
  assert.equal(casTransfers,1);assert.equal(r.status().selection.syncPayload,null,'old direction is not valid after ownership changes');
  assert.equal(r.status().selection.providers.find(x=>x.name==='Neon').probeEvidence,undefined,'old ownership role observations are not used');
  assert.equal(r.status().selection.lastElectiveCheck,null,'old generation observation is withheld');
  await assert.rejects(engines.Neon.query("DELETE FROM ytmr_smart_fixture_v1"),/fenced/);
  reverse=true;costAvailable=false;at+=60000;await r.tick(true);assert(state.ready);
  at+=15*60000;await r.tick(true);assert.equal(state.source,'Supabase','durable cooldown blocks immediate reverse');
  at+=31*60000;await r.tick(true);assert.equal(state.source,'Supabase','healthy incumbent retained with no actual transfer cost, even when Neon has better quota');
  at+=16*60000;await r.tick(true);assert.equal(state.source,'Supabase');assert.equal(casTransfers,1);
  costAvailable=true;at+=60000;await r.tick(true);assert.equal(state.source,'Supabase','new advantage must dwell');
  at+=16*60000;await r.tick(true);assert.equal(state.source,'Neon');assert.equal(casTransfers,2);
  assert.equal((await r.query("SELECT id FROM ytmr_smart_fixture_v1"))[0].id,'fixture');
  await assert.rejects(engines.Supabase.query("DELETE FROM ytmr_live.ytmr_smart_fixture_v1"),/fenced/);
  at+=60000;await r.tick(true);assert(state.ready);
  costAvailable=false;stores.d1.witnessReserveReady=()=>false;stores.supabase.manualPromotionReady=()=>false;neonDown=true;
  at+=60000;await r.tick(true);assert.equal(state.source,'Supabase');assert.equal(state.history[0].reason,'source_unavailable');assert.equal(casTransfers,3);
  assert.equal(r.status().selection.lastElectiveCheck,null,'emergency transfer does not publish an elective gate outcome');
  assert.equal((await r.query("SELECT id FROM ytmr_smart_fixture_v1"))[0].id,'fixture');
});

test('legacy elective failback preserves strict target and witness reserves, while emergency recovery remains independent',async t=>{
  const engines={},db={};let at=Date.parse('2026-03-01T00:00:00Z'),state=initial(),transfers=0,neonDown=false;
  const now=()=>at,stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','copy',50000,true,now),d1:{witnessReserveReady:()=>true}};
  for(const name of ['Neon','Supabase']){
    const store=stores[name.toLowerCase()];
    store.providerPressure=()=> 'normal';store.manualPromotionReady=()=>true;
    store.providerCapacity=()=>({complete:true,electionReady:true,limitBasis:'provider',observedAt:at,remainingFraction:name==='Neon'?.95:.55});
  }
  const witness={async init(){return this.load();},async load(){return structuredClone(state);},async cas(a,b){
    assert.deepEqual(a,state);if(a.source!==b.source)transfers++;state=structuredClone(b);return b;
  }};
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=endpoint(name,{async connect(){
      if(name==='Neon'&&neonDown)throw Object.assign(Error('Synthetic unavailable'),{code:'ECONNREFUSED'});
      return {release(){},async query(sql,p){
        if(typeof sql==='object')return pg.query(sql.text,sql.values);if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
      }};
    }},()=>{});
  }
  const r=router({db,witness,stores,now,log:()=>{},requireCapacityRanking:true});await r.init();
  await r.query('CREATE TABLE ytmr_legacy_reserve_v1(id text PRIMARY KEY,data jsonb NOT NULL)');
  await r.query("INSERT INTO ytmr_legacy_reserve_v1 VALUES ('fixture','{}')");
  await r.tick(true);at+=310000;await r.tick(true);
  assert.equal((await r.requestPromotion({...r.status().manualPromotion,confirmation:true})).status,'promoted');
  at+=60000;await r.tick(true);assert(state.ready);assert.equal(state.source,'Supabase');assert.equal(transfers,1);
  const sealed=structuredClone(state);
  // Healthy Supabase must not elect Neon just because its capacity ranking
  // is attractive when discretionary reserve evidence is absent.
  stores.d1.witnessReserveReady=()=>false;
  at+=310000;await r.tick(true);assert.deepEqual(state,sealed);assert.equal(transfers,1);
  stores.d1.witnessReserveReady=()=>true;delete stores.neon.manualPromotionReady;
  at+=60000;await r.tick(true);assert.deepEqual(state,sealed);assert.equal(transfers,1);
  stores.neon.manualPromotionReady=()=>true;
  let checks=0;stores.d1.witnessReserveReady=()=>++checks===1;
  at+=60000;await r.tick(true);assert.equal(checks,2,'reserve must also be rechecked inside guarded election');assert.deepEqual(state,sealed);assert.equal(transfers,1);
  stores.d1.witnessReserveReady=()=>true;
  at+=60000;await r.tick(true);assert.equal(state.source,'Neon');assert.equal(state.history[0].reason,'recovered');assert.equal(transfers,2);
  at+=60000;await r.tick(true);assert(state.ready);
  // Separate emergency path must remain available when discretionary
  // headroom is unknown or low, subject to original authority/fencing.
  stores.d1.witnessReserveReady=()=>false;stores.supabase.manualPromotionReady=()=>false;neonDown=true;
  at+=60000;await r.tick(true);assert.equal(state.source,'Supabase');assert.equal(state.history[0].reason,'source_unavailable');assert.equal(transfers,3);
  assert.equal((await r.query('SELECT id FROM ytmr_legacy_reserve_v1'))[0].id,'fixture');
  await assert.rejects(engines.Neon.query('DELETE FROM ytmr_legacy_reserve_v1'),/fenced/);
});

test('strict actual selection cannot use missing or stale forecast, paired latency, stability or transfer evidence as neutral gain',()=>{
  const {evaluateSelection}=require('./cloud-selection-policy');
  const at=Date.parse('2026-01-01T12:00:00Z');
  function sample(remaining){return {certified:true,connected:true,synchronized:true,checkpointAt:at,observedAt:at,healthySince:at-3600000,
    quota:{complete:true,observedAt:at,remainingFraction:remaining,pressure:'normal'},
    forecast:{remainingFraction:remaining,observedAt:at},latency:{ms:10,observedAt:at},
    stability:{successFraction:1,observedAt:at},transferCost:{fraction:.02,observedAt:at}};}
  function decision(change){
    const providers={Neon:sample(.45),Supabase:sample(.95)};
    change?.(providers);
    return evaluateSelection({now:at,current:'Neon',providers,authorityVerified:true,checkpointVerified:true,lastTransferAt:at-7200000,requireAllFactors:true});
  }
  assert.equal(decision().recommended,'Supabase');
  for(const name of ['Neon','Supabase'])for(const field of ['forecast','latency','stability'])for(const stale of [false,true]){
    const result=decision(p=>{if(stale)p[name][field].observedAt=at-7200001;else delete p[name][field];});
    assert.equal(result.recommended,'Neon');
    const row=result.providers.find(p=>p.name==='Supabase');assert.equal(row.reason,'selection_evidence_incomplete');assert.equal(row.eligible,false);assert.equal(row.score,null);assert(row.missing.includes(field));
  }
  for(const stale of [false,true]){
    const result=decision(p=>{if(stale)p.Supabase.transferCost.observedAt=at-7200001;else delete p.Supabase.transferCost;});
    assert.equal(result.recommended,'Neon');assert.equal(result.providers.find(p=>p.name==='Supabase').reason,'transfer_cost_unverified');
  }
});


test('paired selection observations cannot carry comparison evidence across owner lineage contexts',()=>{
  const {createSelectionObservations}=require('./cloud-selection-observations');
  const observations=createSelectionObservations(),t=Date.parse('2026-01-01T12:00:00Z');
  const pair={Neon:{ok:true,ms:10},Supabase:{ok:true,ms:100}};
  for(let i=0;i<3;i++)assert(observations.record(t+i*60000,pair,'Neon-lineage-1'));
  assert.equal(observations.read('Neon',t+3*60000,'Neon-lineage-1').sampleCount,3);
  assert.deepEqual(observations.read('Neon',t+3*60000,'Neon-lineage-2'),{});
  assert.equal(observations.read('Neon',t+3*60000,'Neon-lineage-1').sampleCount,3,'status read does not clear old observations');
  for(let i=0;i<2;i++)assert(observations.record(t+(3+i)*60000,pair,'Neon-lineage-2'));
  assert.deepEqual(observations.read('Neon',t+5*60000,'Neon-lineage-2'),{});
  assert(observations.record(t+5*60000,pair,'Neon-lineage-2'));
  assert.equal(observations.read('Neon',t+6*60000,'Neon-lineage-2').sampleCount,3);
  assert.deepEqual(observations.read('Neon',t+6*60000,'Neon-lineage-1'),{});
  observations.clear();assert.deepEqual(observations.read('Neon',t+6*60000,'Neon-lineage-2'),{});
});
