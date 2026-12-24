'use strict';
// Runtime coordinator for a *non-electable* portable shadow. It never receives
// the router's SQL writer or ownership CAS function. A portable checkpoint is
// evidence of copied rows, not a production promotion authorization.
const {migration,schemaVersion,schemas}=require('./cloud-portable');
const {inventory,mirror,inspect,provision}=require('./cloud-checkpoints');
const SIX_HOURS=6*60*60*1000,THIRTY_MINUTES=30*60*1000;
const MAX_BATCHES_PER_RUN=120;
const expectedNames=new Set(Object.keys(schemas).concat(Object.values(schemas).flatMap(t=>Object.keys(t.indexes||{}))));
const marker='ytmr_shadow_checkpoint';
const query=(sql,params=[])=>({sql,params});
const schemaSQL="SELECT type,name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger','view') ORDER BY name";
const normalizeDefinition=s=>typeof s==='string'?s.replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /,'CREATE $1 '):s;
const expectedDefinitions=new Map(migration().map(op=>{
  const name=/^CREATE (?:TABLE|INDEX) IF NOT EXISTS "([a-z0-9_]+)"/.exec(op.sql)?.[1];
  if(!name)throw Error('Invalid portable migration');
  return [name,normalizeDefinition(op.sql)];
}));

async function schemaState(target){
  const [rows]=await target.run([query(schemaSQL)]);
  if(!Array.isArray(rows))throw Error('Invalid shadow schema');
  const own=rows.filter(r=>expectedNames.has(r.name));
  const markerRow=rows.find(r=>r.type==='table'&&r.name===marker);
  const marked=!!markerRow;
  if(!marked&&!own.length)return 'empty';
  // Never repair or overwrite unknown schemas on a live provider. Unrelated
  // tables (e.g. existing Turso backup storage) are left entirely untouched.
  if(!marked||normalizeDefinition(markerRow.sql)!==normalizeDefinition(provision()[0].sql)||own.length!==expectedNames.size||own.some(r=>normalizeDefinition(r.sql)!==expectedDefinitions.get(r.name)))throw Error('Shadow schema mismatch');
  // Unexpected triggers on the portable tables can change copied data.
  const [triggers]=await target.run([query("SELECT name,tbl_name FROM sqlite_schema WHERE type='trigger'")]);
  if(!Array.isArray(triggers)||triggers.some(r=>expectedNames.has(r.tbl_name)||r.tbl_name===marker))throw Error('Shadow trigger mismatch');
  await inspect(target);
  return 'ready';
}

async function provisionEmpty(target){
  if(await schemaState(target)!=='empty')throw Error('Shadow already exists');
  const [create]=provision();
  // Recheck every table/index name inside the same transaction, so racing
  // initialization or unrelated schema changes fail without overwriting.
  const names=[...expectedNames];
  const gate=query(`INSERT INTO ${marker}(id,token,manifest) VALUES (1,
    CASE WHEN EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN (${names.map((_,i)=>'?'+(i+1)).join(',')}))
      THEN NULL ELSE 'new' END,'{}')`,names);
  await target.run([create,gate,...migration()]);
  if(await schemaState(target)!=='ready')throw Error('Shadow provisioning unverified');
}

function createShadowRuntime({enabled=false,target,router,budget=()=>false,now=Date.now,log=()=>{},mirrorCaptured=opts=>mirror({...opts,sourceInventory:opts.from})}={}){
  let phase=enabled?'pending':'disabled',reason='',lastAttempt=null,lastVerified=null,flight=null,progress={},checkpoint;
  const ready=enabled&&target&&router&&typeof router.portableSnapshot==='function'&&typeof router.confirmSeal==='function'&&typeof mirrorCaptured==='function';
  if(enabled&&!ready){phase='blocked';reason='adapter_unavailable';}
  function available(){return !!ready&&budget();}
  async function run(provisionRequested=false){
    if(flight)return flight;
    if(!available()){phase=ready?'deferred':phase;reason=ready?'quota_reserved':reason;return;}
    const at=now();if(lastAttempt!==null&&at-lastAttempt<THIRTY_MINUTES&&!(provisionRequested&&phase==='unprovisioned'))return;
    lastAttempt=at;
    let calls=0;
    const permit=()=>available()&&calls<MAX_BATCHES_PER_RUN;
    const bounded={...target,run:async ops=>{
      if(!permit())throw Error('Replica budget reserved');
      calls++;return target.run(ops);
    }};
    flight=(async()=>{
      try{
        const existing=await schemaState(bounded);
        if(existing==='empty'){
          if(!provisionRequested){phase='unprovisioned';reason='owner_initialization_required';return;}
          await provisionEmpty(bounded);
        }else if(provisionRequested){phase='blocked';reason='already_provisioned';return;}
        if(!permit()){phase='deferred';reason='quota_reserved';return;}
        phase='capture';reason='';progress={};
        // Source inventory is captured under a verified sealed guard, and the
        // PostgreSQL transaction ends before any remote SQLite batch runs.
        const capture=await router.portableSnapshot(async q=>inventory({provider:'postgres',run:async ops=>{
          if(!permit())throw Error('Replica budget reserved');
          calls++;
          const results=[];for(const op of ops)results.push(await q(op.sql,op.params));
          return results;
        }},permit));
        if(!capture?.proof||!capture.data){phase='deferred';reason='source_not_sealed';return;}
        const proof={...capture.proof,ready:true,epoch:String(capture.proof.epoch),cursor:String(capture.proof.cursor),
          schema:schemaVersion,digest:capture.data.digest};
        phase='copying';
        const result=await mirrorCaptured({from:capture.data,target:bounded,proof,
          confirm:()=>router.confirmSeal(capture.proof),budget:permit,progress:v=>{progress={...v};}});
        if(result.eligible!==false||result.digest!==proof.digest)throw Error('Unexpected shadow result');
        checkpoint={epoch:proof.epoch,cursor:proof.cursor,tables:result.tables,rows:capture.data.count};
        lastVerified=now();phase='verified';reason='';
        log('Portable shadow checkpoint verified:',target.provider,result.tables);
      }catch(e){phase='blocked';reason=e.message==='Replica budget reserved'?'quota_reserved':
        e.message==='Seal changed'?'seal_changed':e.message==='Shadow schema mismatch'?'schema_mismatch':'verification_required';
        log('Portable shadow blocked:',reason);
      }finally{flight=null;}
    })();
    return flight;
  }
  function tick(){if(!enabled||flight||lastAttempt!==null&&now()-lastAttempt<SIX_HOURS)return;return run();}
  return {tick,sync:()=>run(),initialize:()=>run(true),status:()=>({provider:target?.provider||'Turso',enabled:!!enabled,eligible:false,
    phase,reason,lastAttempt,lastVerified,nextCheck:lastAttempt===null?null:lastAttempt+SIX_HOURS,
    ...(checkpoint?{checkpoint:{...checkpoint}}:{}),progress:{...progress}})};
}
module.exports={schemaState,provisionEmpty,createShadowRuntime};
