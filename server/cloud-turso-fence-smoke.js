'use strict';
// Only the isolated v2 rehearsal on the same disposable database immediately
// after the verified application smoke. Never use a live/replica/backup DB.
const {turso}=require('./cloud-atomic');
const {schemas,migration}=require('./cloud-portable');
const {GUARD,TICKET,fenceMigration,guardedBatch}=require('./cloud-sqlite-fence');
const MAX_FENCE_BATCHES=12,MAX_STEPS=32,MAX_BYTES=256*1024;
const op=(sql,params=[])=>({sql,params}),req=ok=>{if(!ok)throw Error('Synthetic fence assertion failed');};
function exactEmptySchema(){
  const expected=migration().filter(x=>x.sql.startsWith('CREATE ')).map(({sql})=>{
    const m=/^CREATE (TABLE|INDEX) IF NOT EXISTS "([a-z0-9_]+)"/.exec(sql);
    req(m);return [m[2],sql.replace(' IF NOT EXISTS','')];
  });
  req(expected.length===24&&Object.keys(schemas).length===18);
  const condition="(SELECT count(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*')=24 AND "+
    expected.map(()=> "EXISTS(SELECT 1 FROM sqlite_schema WHERE name=? AND sql=?)").join(' AND ')+' AND '+
    Object.keys(schemas).map(n=>'NOT EXISTS(SELECT 1 FROM "'+n+'")').join(' AND ');
  return op("SELECT CASE WHEN "+condition+" THEN 1 ELSE json_extract('nonempty fence scope','$') END",expected.flat());
}
async function runTursoFenceSmoke({sendBatch}={}){
  if(typeof sendBatch!=='function')throw Error('Scoped synthetic Hrana transport required');
  let batches=0,steps=0,bytes=0,expect,evidence=false,stage='schema';
  const run=turso(async payload=>{
    const size=Buffer.byteLength(JSON.stringify(payload));if(batches>=MAX_FENCE_BATCHES||payload.steps.length>MAX_STEPS||size>MAX_BYTES)throw Error('Synthetic fence cap');
    batches++;steps+=payload.steps.length;bytes+=size;
    const result=await sendBatch(payload);
    if(expect){
      const n=expect.index,r=result?.step_results,e=result?.step_errors;
      evidence=Array.isArray(r)&&Array.isArray(e)&&r.length===payload.steps.length&&e.length===r.length&&r.slice(0,n).every(Boolean)&&e.slice(0,n).every(x=>x===null)&&r.slice(n,-1).every(x=>x===null)&&expect.message.test(e[n]?.message||'')&&e.slice(n+1).every(x=>x===null)&&!!r.at(-1);
    }
    return result;
  });
  async function rejectAt(call,index,message){
    expect={index,message};evidence=false;let failed=false;try{await call();}catch{failed=true;}finally{expect=null;}req(failed&&evidence);
  }
  const insert=name=>op('INSERT INTO ytmr_migrations_v1(name) VALUES (?1)',[name]);
  const a='9007199254740993',b='9007199254740994';
  const checks={staleRejected:false,unfencedRejected:false,rollbackVerified:false,singleWinner:false,ticketCleared:false};
  try{
    const ddl=fenceMigration();req(ddl.length===57);
    // The exact empty schema assertion is atomic with first fixture DDL.
    await run([exactEmptySchema(),...ddl.slice(0,28)]);await run(ddl.slice(28));
    const [counts]=await run([op("SELECT count(*) AS n FROM sqlite_schema WHERE type='trigger' AND name GLOB 'fence_ytmr_*'")]);req(counts?.[0]?.n===54);
    stage='single_winner';
    const activate=epoch=>run([op('UPDATE '+GUARD+" SET phase='active',epoch=CAST(?1 AS INTEGER) WHERE id=1 AND phase='standby' AND epoch=0 RETURNING CAST(epoch AS TEXT) AS epoch",[epoch])]);
    const winners=await Promise.all([activate(a),activate(b)]);const rows=winners.flatMap(x=>x[0]);req(rows.length===1&&[a,b].includes(rows[0].epoch));
    const epoch=rows[0].epoch,stale=epoch===a?b:a;checks.singleWinner=true;
    const writer=guardedBatch({epoch,runAtomic:run}),staleWriter=guardedBatch({epoch:stale,runAtomic:run});
    stage='unfenced';await rejectAt(()=>run([insert('synthetic-unfenced')]),1,/portable writer fenced/i);checks.unfencedRejected=true;
    stage='stale';await rejectAt(()=>staleWriter([insert('synthetic-stale')]),1,/NOT NULL constraint failed: ytmr_portable_writer_ticket_v1\.epoch/i);checks.staleRejected=true;
    stage='write';await writer([insert('synthetic-fence-success')]);
    stage='rollback';await rejectAt(()=>writer([insert('synthetic-fence-rollback'),insert('synthetic-fence-rollback')]),3,/UNIQUE constraint failed: ytmr_migrations_v1\.name/i);
    stage='freeze';const [frozen]=await run([op('UPDATE '+GUARD+" SET phase='frozen' WHERE id=1 AND epoch=CAST(?1 AS INTEGER) AND revision=1 AND phase='active' RETURNING phase",[epoch])]);req(frozen.length===1&&frozen[0].phase==='frozen');
    await rejectAt(()=>writer([insert('synthetic-after-freeze')]),1,/NOT NULL constraint failed: ytmr_portable_writer_ticket_v1\.epoch/i);
    stage='readback';const [guard,tickets,records]=await run([op('SELECT CAST(epoch AS TEXT) AS epoch,CAST(revision AS TEXT) AS revision,phase FROM '+GUARD+' WHERE id=1'),op('SELECT count(*) AS n FROM '+TICKET),op('SELECT name FROM ytmr_migrations_v1 ORDER BY name')]);
    req(guard.length===1&&guard[0].epoch===epoch&&guard[0].revision==='1'&&guard[0].phase==='frozen'&&tickets?.[0]?.n===0&&records.length===1&&records[0].name==='synthetic-fence-success');checks.ticketCleared=checks.rollbackVerified=true;
    req(Object.values(checks).every(Boolean)&&batches===12);
    return {status:'verified',eligible:false,batches,steps,bytes,checks};
  }catch{throw Object.assign(Error('Synthetic Turso fencing rehearsal unconfirmed'),{code:'TURSO_FENCE_UNCONFIRMED',stage,batches,steps,bytes});}
}
async function runTursoCombinedSmoke({sendBatch}={}){
  if(typeof sendBatch!=='function')throw Error('Scoped synthetic Hrana transport required');
  let batches=0;const scoped=payload=>{if(++batches>36)throw Error('Combined fixture batch cap');return sendBatch(payload);};
  const app=await require('./cloud-turso-app-smoke').runTursoAppSmoke({sendBatch:scoped});
  req(app.status==='verified'&&app.tables===18&&app.batches===24);
  const fence=await runTursoFenceSmoke({sendBatch:scoped});
  req(fence.status==='verified'&&fence.batches===12&&batches===36);
  // Disposal must be independently verified by the surrounding lifecycle; no
  // cleanup:'verified' or production eligibility is granted by these checks.
  return {status:'verified',eligible:false,tables:18,batches,appBatches:app.batches,fenceBatches:fence.batches,
    steps:app.steps+fence.steps,bytes:app.bytes+fence.bytes,checks:app.checks,fencing:fence.checks};
}
module.exports={runTursoFenceSmoke,runTursoCombinedSmoke,MAX_FENCE_BATCHES};
