'use strict';
// Isolated one-shot qualification only, intentionally not wired to production.
const {createHash}=require('node:crypto');
const {TABLE,DDL}=require('./cloud-turso-app-proof');
const TABLE_V2=TABLE+'_second',DDL_V2=DDL.replace('CREATE TABLE '+TABLE,'CREATE TABLE '+TABLE_V2),MAX_V2_BATCHES=36;
const appChecks=['schema','roundTrip','rollback','paired','calendar','layout','aiShare','backup','listening','cleanup'];
const fenceChecks=['staleRejected','unfencedRejected','rollbackVerified','singleWinner','ticketCleared'];
const op=(sql,params=[])=>({sql,params});
const complete=v=>v.cleanup==='verified'&&v.tables===18&&v.appBatches===24&&v.fenceBatches===12&&v.batches===MAX_V2_BATCHES&&
  appChecks.every(k=>v.checks?.[k]===true)&&fenceChecks.every(k=>v.fencing?.[k]===true);
function createAppProofV2({run,scope,codec,budget,makeLifecycle,allowV2=false,now=Date.now}={}){
  if(typeof run!=='function'||typeof budget!=='function'||typeof makeLifecycle!=='function'||!codec?.seal||!codec?.open||typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))throw Error('Invalid v2 proof store');
  const blocked=reason=>({status:'blocked',reason,eligible:false,checkedAt:now()});
  const query=async batch=>{if(!budget(1))throw Error('Probe budget unavailable');return run(batch);};
  const schema=table=>op("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?",[table]);
  const read=table=>op('SELECT attempt,state,payload FROM '+table+' WHERE id=1');
  const attemptIdOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
  const timestamp=r=>Number.isSafeInteger(r.checkedAt)&&r.checkedAt>0&&r.checkedAt<=now();
  let flight;
  async function prior(){
    const [ss,rr]=await query([schema(TABLE),read(TABLE)]);const r=rr?.[0];
    if(ss?.length!==1||ss[0].sql!==DDL||rr?.length!==1||!attemptIdOk(r.attempt)||r.state!=='blocked'||typeof r.payload!=='string')return null;
    try{
      const p=JSON.parse(codec.open(r.payload,'ytmr-isolated-app-v1:'+scope+':'+r.attempt).toString());
      if(!timestamp(p)||p.status!=='blocked'||p.reason!=='test_database_configuration_unconfirmed'||p.cleanup!=='verified'||p.eligible!==false||p.attempted!==true||p.batches!==0)return null;
    }catch{return null;}
    const binding=createHash('sha256').update(JSON.stringify([r.attempt,r.state,r.payload])).digest('hex');
    return {aad:'ytmr-isolated-app-v2:'+scope+':'+binding,assertion:op("SELECT CASE WHEN EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=? AND sql=?) AND EXISTS(SELECT 1 FROM "+TABLE+" WHERE id=1 AND attempt=? AND state=? AND payload=?) THEN 1 ELSE json_extract('prior proof changed','$') END",[TABLE,DDL,r.attempt,r.state,r.payload])};
  }
  function decoded(row,p){
    try{
      if(!attemptIdOk(row?.attempt)||!['blocked','verified'].includes(row.state)||typeof row.payload!=='string')return null;
      const v=JSON.parse(codec.open(row.payload,p.aad+':'+row.attempt).toString());
      return v.status===row.state&&v.eligible===false&&v.attempted===true&&timestamp(v)&&(v.status==='blocked'||complete(v))?v:null;
    }catch{return null;}
  }
  async function inspect(p){
    const [,ss]=await query([p.assertion,schema(TABLE_V2)]);
    if(!Array.isArray(ss)||ss.length>1||ss[0]&&ss[0].sql!==DDL_V2)return {status:'invalid'};
    if(!ss.length)return {status:'absent'};
    const [,rr]=await query([p.assertion,read(TABLE_V2)]);
    if(rr?.length!==1)return {status:'invalid'};
    const r=rr[0];if(r?.state==='running')return {status:'running'};
    const value=decoded(r,p);return value?{status:'settled',value}:{status:'invalid'};
  }
  async function stored(){
    if(!budget(3))return {status:'deferred',reason:'quota_reserved',eligible:false};
    try{
      const p=await prior();if(!p)return blocked('v1_retry_not_qualified');
      const state=await inspect(p);
      return state.status==='settled'?state.value:state.status==='absent'?{status:'not_run',eligible:false}:blocked(state.status==='running'?'previous_probe_unconfirmed':'proof_unconfirmed');
    }catch{return blocked('v1_retry_not_qualified');}
  }
  async function check(){
    if(flight)return flight;
    flight=(async()=>{
      if(!budget(40))return {status:'deferred',reason:'quota_reserved',eligible:false};
      try{
        let p;
        try{p=await prior();}catch{return blocked('v1_retry_not_qualified');}
        if(!p)return blocked('v1_retry_not_qualified');
        const existing=await inspect(p);
        if(existing.status==='settled')return existing.value;
        if(existing.status!=='absent')return blocked(existing.status==='running'?'previous_probe_unconfirmed':'proof_unconfirmed');
        if(allowV2!==true)return {status:'deferred',reason:'explicit_v2_opt_in_required',eligible:false};
        let attempt;
        const claim=async({operation,attemptId}={})=>{
          if(operation!=='turso-isolated-validation'||!attemptIdOk(attemptId)||attempt)return false;
          try{
            await query([p.assertion,op(DDL_V2),op('INSERT INTO '+TABLE_V2+" VALUES (1,?,'running','')",[attemptId])]);
            const [,rows]=await query([p.assertion,read(TABLE_V2)]);
            if(rows.length!==1||rows[0].attempt!==attemptId||rows[0].state!=='running'||rows[0].payload!=='')return false;
            attempt=attemptId;return true;
          }catch{return false;}
        };
        const result=await makeLifecycle(claim).validate();
        if(!attempt)return result?.status==='verified'?blocked('proof_unconfirmed'):{...result,attempted:false,eligible:false};
        let value={...result,eligible:false,attempted:true,checkedAt:now()};
        if(!['verified','blocked'].includes(value.status))return blocked('proof_unconfirmed');
        if(value.status==='verified'&&!complete(value))value={...value,status:'blocked',reason:'fencing_proof_unconfirmed'};
        const sealed=codec.seal(JSON.stringify(value),p.aad+':'+attempt);
        const [,changed]=await query([p.assertion,op('UPDATE '+TABLE_V2+" SET state=?,payload=? WHERE id=1 AND attempt=? AND state='running' RETURNING attempt",[value.status,sealed,attempt])]);
        if(changed.length!==1||changed[0].attempt!==attempt)return blocked('proof_unconfirmed');
        const saved=await inspect(p);return saved.status==='settled'?saved.value:blocked('proof_unconfirmed');
      }catch{return blocked('proof_unconfirmed');}
    })();
    try{return await flight;}finally{flight=null;}
  }
  return {check,stored};
}
module.exports={createAppProofV2,TABLE_V2,DDL_V2,MAX_V2_BATCHES,fenceChecks};
