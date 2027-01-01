// Isolated trusted Turso lifecycle data-plane adapter. No URL/token input,
// remote route, SQL export, production imports or activation eligibility.
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import atomic from './cloud-atomic.js';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
const HEX=/^[a-f0-9]{64}$/,hex=x=>typeof x==='string'&&HEX.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const exact=(o,k)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(a=>Object.hasOwn(o,a));
const op=(sql,params=[])=>({sql,params}),failure=()=>Error('Turso v3 fixture outcome unconfirmed');
const MAX_STEPS=32,MAX_REQUEST=262144,MAX_RESULT=1048576,MAX_ROWS=2048,MAX_TOTAL=128,MAX_OPERATION=32,MAX_MS=10000;
const fields=['version','kind','provider','attemptId','databaseDigest','groupDigest','inventoryDigest','principalScopeDigest','namespace','generation','issuedAt','expiresAt','maxBatches'];
function scopeValid(v,at){
  return exact(v,fields)&&v.version===1&&v.kind==='turso-v3-isolated-disposable'&&v.provider==='Turso'&&
    ['attemptId','databaseDigest','groupDigest','inventoryDigest','principalScopeDigest','namespace','generation'].every(k=>hex(v[k]))&&
    v.namespace!==v.generation&&positive(v.issuedAt)&&positive(v.expiresAt)&&positive(at)&&v.issuedAt<=at&&v.expiresAt>at&&v.expiresAt-v.issuedAt<=330000&&
    positive(v.maxBatches)&&v.maxBatches<=MAX_TOTAL;
}
// Exact Turso-specific schema, no D1-internal-object exceptions.
const literal=x=>"'"+String(x).replace(/'/g,"''")+"'";
const objects=sqliteV3FixtureSchema('turso',{generationBound:true}).filter(x=>x.sql.startsWith('CREATE ')).map(({sql})=>{
  const m=/^CREATE (TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)? (?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
  if(!m)throw failure();const type=m[1].toLowerCase(),name=m[2]||m[3],on=type==='table'?name:/\sON\s(?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
  if(!on)throw failure();return {type,name,table:type==='table'?on:on[1]||on[2],sql:sql.replace(' IF NOT EXISTS','')};
});
// Preserve exact type/name/table/SQL identity in the same native batch,
// with a single scan of sqlite_schema rather than N+1 scans. The count
// and distinct matched ordinal together reject duplicate, missing, altered
// and unexpected rows. Unlike D1, Turso has no provider table exceptions.
if(objects.length<1||new Set(objects.map(r=>JSON.stringify([r.type,r.name,r.table,r.sql]))).size!==objects.length||
  objects.some(r=>r.name.startsWith('sqlite_')))throw failure();
const cases=objects.map((r,i)=>`WHEN type=${literal(r.type)} AND name=${literal(r.name)} AND tbl_name=${literal(r.table)} AND sql=${literal(r.sql)} THEN ${i+1}`).join(' ');
const shape=`(SELECT COUNT(*)=${objects.length} AND COUNT(DISTINCT CASE ${cases} ELSE NULL END)=${objects.length} FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*')`;
const identity="EXISTS(SELECT 1 FROM ytmr_v3_fixture_identity WHERE id=1 AND namespace=?1 AND provider='Turso') AND EXISTS(SELECT 1 FROM ytmr_v3_fixture_generation WHERE id=1 AND namespace=?1 AND generation=?2 AND database_digest=?3)";
const assertion=s=>op(`SELECT CASE WHEN (${shape}) AND ${identity} THEN 1 ELSE json_extract('isolated Turso scope mismatch','$') END AS valid`,[s.namespace,s.generation,s.databaseDigest]);

export function createTursoV3FixtureTransport({scope,sendBatch,readAuthority,reserve,quarantine,isQuarantined,now=Date.now,monotonic=()=>performance.now(),maxOperationMs=MAX_MS}={}){
  // Scope, batch closure and reserve callback come from trusted server-side
  // lifecycle runner, not caller-supplied UI or any network route.
  if(!scopeValid(scope,now())||typeof sendBatch!=='function'||typeof readAuthority!=='function'||typeof reserve!=='function'||typeof quarantine!=='function'||typeof isQuarantined!=='function'||typeof monotonic!=='function'||!Number.isSafeInteger(maxOperationMs)||maxOperationMs<10||maxOperationMs>MAX_MS)throw failure();
  const pinned=Object.freeze({...scope});let closed=false,uncertain=false,total=0,pending=0,tail=Promise.resolve(),ctx=null;
  function time(){
    const at=now(),elapsed=monotonic()-ctx?.mono;
    if(!ctx||isQuarantined()||!positive(at)||at<ctx.started||at>=pinned.expiresAt||at>=ctx.deadlineAt||!Number.isFinite(elapsed)||elapsed<0||elapsed>=maxOperationMs)throw failure();
    return Math.max(1,Math.floor(Math.min(ctx.deadlineAt-at,maxOperationMs-elapsed)));
  }
  // Trusted read/reservation hooks may be asynchronous. Bound their wait
  // and signal cancellation; even if they ignore it, late completion cannot
  // dispatch a native batch. External hook side effects are not rolled back.
  async function boundedHook(fn){
    const wait=time(),ctl=new AbortController();let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(failure());},wait);});
    try{const result=await Promise.race([Promise.resolve().then(()=>fn({signal:ctl.signal,deadlineAt:ctx.deadlineAt})),timeout]);time();return result;}
    finally{clearTimeout(timer);ctl.abort();}
  }
  const driver=atomic.turso(async payload=>{
    const remaining=time();
    if(!Array.isArray(payload?.steps)||payload.steps.length>MAX_STEPS||Buffer.byteLength(JSON.stringify(payload))>MAX_REQUEST||
      ctx.batches>=MAX_OPERATION||total>=pinned.maxBatches)throw failure();
    // Existing lifecycle owns actual account/quota safety. This reserve is
    // a gate per native batch only, not a provider row usage estimate.
    if(await boundedHook(context=>reserve({nativeBatches:1},context))!==true)throw failure();time();
    ctx.batches++;total++;ctx.dispatched=true;
    try{
      const result=await sendBatch(payload,{timeoutMs:Math.min(remaining,time()),deadlineAt:ctx.deadlineAt});
      // This limits processing after allocation; existing HTTP lifecycle
      // separately bounds body streaming. Unknown in-flight outcomes cannot
      // be cancelled or assumed rolled back.
      time();if(Buffer.byteLength(JSON.stringify(result))>MAX_RESULT)throw failure();
      return result;
    }catch{ctx.unknown=true;throw failure();}
  });
  const runAtomic=async batch=>{
    time();if(!Array.isArray(batch)||batch.length<1||batch.length>28)throw failure();
    // 28 statements + this assertion + three Hrana transaction steps = 32.
    // Native generation/receipt/fence checks remain in the SAME batch.
    const before=ctx.batches;
    try{
      const rows=await driver([assertion(pinned),...batch]);time();
      if(!atomic.resultRows(rows[0])||rows[0].length!==1||!exact(rows[0][0],['valid'])||rows[0][0].valid!==1||rows.slice(1).reduce((n,x)=>n+x.length,0)>MAX_ROWS||Buffer.byteLength(JSON.stringify(rows))>MAX_RESULT)throw failure();
      return rows.slice(1);
    }catch(e){if(ctx.batches!==before)ctx.unknown=true;throw failure();}
  };
  const authority=async()=>{time();const raw=await boundedHook(context=>readAuthority(context));time();const s=validateAuthorityRecord(raw,pinned.namespace);if(s.phase==='migration_read_only')throw failure();return s;};
  const adapter=sqliteV3Fixture({namespace:pinned.namespace,provider:'Turso',fixtureGeneration:pinned.generation,fixtureDatabaseDigest:pinned.databaseDigest,runAtomic,readAuthority:authority,
    captureLimits:{pageSize:64,maxPages:16,maxRows:1024,maxBytes:1048576,maxMs:5000}});
  function serial(fn,readOnly=false){
    if(closed||uncertain||isQuarantined()||pending>=16)return Promise.reject(failure());pending++;
    const task=tail.then(async()=>{
      if(closed||uncertain||isQuarantined())throw failure();
      const started=now(),mono=monotonic();if(!scopeValid(pinned,started)||!Number.isFinite(mono))throw failure();
      ctx={started,mono,deadlineAt:Math.min(started+maxOperationMs,pinned.expiresAt),batches:0,unknown:false,dispatched:false};
      try{const value=await fn();time();return value;}
      catch{if(ctx.unknown||ctx.dispatched&&!readOnly){uncertain=true;try{quarantine();}catch{}}throw failure();}
      finally{ctx=null;}
    });tail=task.catch(()=>{});return task.finally(()=>{pending--;});
  }
  return Object.freeze({transport:isolatedTransportContract,productionEligible:false,
    inspect:()=>serial(adapter.inspect,true),verifySeal:(epoch,p)=>serial(()=>adapter.verifySeal(epoch,p),true),
    activate:c=>serial(()=>adapter.activate(c)),freeze:c=>serial(()=>adapter.freeze(c)),
    invoke:(c,name,args)=>serial(()=>adapter.invoke(c,name,args)),verifyActiveSchema:c=>serial(()=>adapter.verifyActiveSchema(c),true),
    // Unknown acknowledgement closes every new send for this lifecycle,
    // including reconstructed adapters and reads. No automatic replay.
    status:()=>Object.freeze({state:closed?'closed':uncertain||isQuarantined()?'uncertain':'ready_fixture',batches:total,productionEligible:false}),
    close:async()=>{closed=true;await tail;}
  });
}

