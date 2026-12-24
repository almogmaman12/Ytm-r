'use strict';
// One-shot persisted claim for a separately authorized isolated application
// probe. Unknown create, dispatch or cleanup outcomes cannot be repeated
// automatically on restart. The active Turso application/shadow is never
// passed to the synthetic runner.
const TABLE='ytmr_portable_application_attempt';
const DDL='CREATE TABLE '+TABLE+" (id INTEGER PRIMARY KEY CHECK(id=1),attempt TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('running','verified','blocked')),payload TEXT NOT NULL)";
const op=(sql,params=[])=>({sql,params});
function createAppProof({run,scope,codec,budget,makeLifecycle,now=Date.now}={}){
  if(typeof run!=='function'||typeof budget!=='function'||typeof makeLifecycle!=='function'||!codec?.seal||!codec?.open||
    typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))throw Error('Invalid application proof store');
  const aad='ytmr-isolated-app-v1:'+scope;
  let flight,attempt;
  const blocked=reason=>({status:'blocked',reason,eligible:false,checkedAt:now()});
  const query=async batch=>{if(!budget(1))throw Error('Application probe budget unavailable');return run(batch);};
  const schema=async()=>(await query([op("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?",[TABLE])]))[0];
  const read=async()=>(await query([op('SELECT attempt,state,payload FROM '+TABLE+' WHERE id=1')]))[0];
  function decode(row){
    try{
      if(!/^[a-f0-9]{32}$/.test(row?.attempt||'')||!['verified','blocked'].includes(row.state)||typeof row.payload!=='string')return null;
      const result=JSON.parse(codec.open(row.payload,aad+':'+row.attempt).toString());
      return result.status===row.state&&result.eligible===false&&Number.isSafeInteger(result.checkedAt)&&result.checkedAt<=now()&&result.checkedAt>0&&
        (result.status!=='verified'||result.cleanup==='verified'&&result.tables===18&&Number.isSafeInteger(result.batches)&&result.batches>0&&result.batches<=24)?result:null;
    }catch{return null;}
  }
  async function inspect(){
    const rows=await schema();
    if(!Array.isArray(rows)||rows.length>1||rows[0]&&rows[0].sql!==DDL)return {status:'invalid'};
    if(!rows.length)return {status:'absent'};
    const records=await read();
    if(!Array.isArray(records)||records.length!==1)return {status:'invalid'};
    const row=records[0];
    if(row?.state==='running')return {status:'running'};
    const decoded=decode(row);
    return decoded?{status:'settled',result:decoded}:{status:'invalid'};
  }
  async function claimAttempt({operation,attemptId}={}){
    if(operation!=='turso-isolated-validation'||!/^[a-f0-9]{32}$/.test(attemptId||'')||attempt)return false;
    try{
      // No IF NOT EXISTS, no adoption of an existing marker. A competing
      // process must lose this atomic CREATE+INSERT and never create a DB.
      const initial=await schema();if(initial.length!==0)return false;
      await query([op(DDL),op('INSERT INTO '+TABLE+" VALUES (1,?,'running','')",[attemptId])]);
      const row=await read();if(row.length!==1||row[0].attempt!==attemptId||row[0].state!=='running'||row[0].payload!=='')return false;
      attempt=attemptId;return true;
    }catch{return false;}
  }
  async function check(){
    if(flight)return flight;
    flight=(async()=>{
      if(!budget(32))return {status:'deferred',reason:'quota_reserved',eligible:false};
      try{
        const state=await inspect();
        if(state.status==='invalid')return blocked('proof_unconfirmed');
        if(state.status==='running')return blocked('previous_probe_unconfirmed');
        if(state.status==='settled')return state.result;
        // Only this lifecycle receives the durable one-shot capability.
        const result=await makeLifecycle(claimAttempt).validate();
        if(!attempt)return {...result,attempted:false};
        const value={...result,eligible:false,attempted:true,checkedAt:now()};
        if(!['verified','blocked'].includes(value.status))return blocked('proof_unconfirmed');
        const payload=codec.seal(JSON.stringify(value),aad+':'+attempt);
        const [updated]=await query([op('UPDATE '+TABLE+" SET state=?,payload=? WHERE id=1 AND attempt=? AND state='running' RETURNING attempt",[value.status,payload,attempt])]);
        if(updated.length!==1||updated[0].attempt!==attempt)return blocked('proof_unconfirmed');
        const saved=await inspect();return saved.status==='settled'?saved.result:blocked('proof_unconfirmed');
      }catch{return blocked('proof_unconfirmed');}
    })();
    try{return await flight;}finally{flight=null;}
  }
  async function stored(){
    if(!budget(2))return {status:'deferred',reason:'quota_reserved',eligible:false};
    try{
      const state=await inspect();
      if(state.status==='settled')return state.result;
      if(state.status==='running')return blocked('previous_probe_unconfirmed');
      return state.status==='absent'?{status:'not_run',eligible:false}:blocked('proof_unconfirmed');
    }catch{return blocked('proof_unconfirmed');}
  }
  return {check,stored};
}
module.exports={createAppProof,TABLE,DDL};
