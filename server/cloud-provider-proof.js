'use strict';
// Durable capability-test coordination. This marker is not a writer witness.
// Unknown prior probe outcomes block automatic retries across Render restarts.
const {randomBytes}=require('node:crypto');
const {createTursoValidation,MAX_BATCHES}=require('./cloud-provider-validation');
const TABLE='ytmr_portable_capability';
const DDL='CREATE TABLE '+TABLE+' (id INTEGER PRIMARY KEY CHECK(id=1), attempt TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL)';
const MAX_AGE=7*86400000;
const op=(sql,params=[])=>({sql,params});
function createTursoProof({run,budget,charge=()=>{},codec,scope,now=Date.now,version='1'}){
  if(typeof run!=='function'||typeof budget!=='function'||!codec||typeof scope!=='string'||!scope||!/^[0-9]+$/.test(version))throw Error('Invalid capability verifier');
  let flight;
  const aad='ytmr-portable-capability:'+scope+':'+version;
  const blocked=reason=>({status:'blocked',reason,eligible:false,checkedAt:now()});
  const deferred=()=>({status:'deferred',reason:'quota_reserved',eligible:false});
  async function check(force=false){
    if(flight)return flight;
    flight=(async()=>{
      if(!budget(MAX_BATCHES+8))return deferred();
      const query=async ops=>{charge();return run(ops);};
      const stateRows=async()=>(await query([op('SELECT attempt,state,payload FROM '+TABLE+' WHERE id=1')]))[0];
      const decoded=row=>{
        if(!row||!['verified','blocked'].includes(row.state)||typeof row.payload!=='string')return null;
        try{
          const data=JSON.parse(codec.open(row.payload,aad+':'+row.attempt).toString());
          return data?.status===row.state&&data.eligible===false&&Number.isSafeInteger(data.checkedAt)&&data.checkedAt<=now()&&data.checkedAt>0&&
            (data.status!=='verified'||(data.cleanup==='verified'&&['i64','rollback','cas','freshReadback'].every(k=>data.checks?.[k]===true)))?data:null;
        }catch{return null;}
      };
      let attempt=randomBytes(16).toString('hex');
      try{
        const [objects]=await query([op("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name=?",[TABLE])]);
        const [orphans]=await query([op("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'ytmr_capability_probe_*' LIMIT 1")]);
        if(!Array.isArray(objects)||!Array.isArray(orphans))return blocked('proof_unconfirmed');
        if(orphans.length)return blocked('cleanup_unconfirmed');
        if(objects.length===0){
          // No automatic re-provision if a marker exists with a missing row.
          // A competing start must lose this CREATE and not run a probe.
          await query([op(DDL),op('INSERT INTO '+TABLE+" VALUES (1,?,'running','')",[attempt])]);
        }else{
          if(objects.length!==1||objects[0].sql!==DDL)return blocked('proof_schema_mismatch');
          const rows=await stateRows();
          if(rows.length!==1)return blocked('proof_missing');
          const row=rows[0];
          if(row.state==='running')return blocked('previous_probe_unconfirmed');
          const prior=decoded(row);
          if(!prior)return blocked('proof_unconfirmed');
          if(prior.cleanup!=='verified'&&prior.cleanup!=='absent')return prior;
          if(!force&&now()-prior.checkedAt<MAX_AGE)return prior;
          if(prior.status==='blocked'&&!force)return prior;
          if(now()-prior.checkedAt<3600000)return prior;
          const [claimed]=await query([op('UPDATE '+TABLE+" SET attempt=?,state='running',payload='' WHERE id=1 AND attempt=? AND state=? RETURNING attempt",[attempt,row.attempt,row.state])]);
          if(!Array.isArray(claimed)||claimed.length!==1||claimed[0].attempt!==attempt)return blocked('probe_race');
        }
        // Re-read the exact claimed marker before dispatch. No blind repeat.
        const claimed=await stateRows();
        if(claimed.length!==1||claimed[0].attempt!==attempt||claimed[0].state!=='running')return blocked('probe_unconfirmed');
        const validator=createTursoValidation({run:query,now,reserve:()=>true});
        const result=await validator.validate();
        if(!['verified','blocked'].includes(result.status)||result.eligible!==false)return blocked('probe_unconfirmed');
        const payload=codec.seal(JSON.stringify(result),aad+':'+attempt);
        const [settled]=await query([op('UPDATE '+TABLE+" SET state=?,payload=? WHERE id=1 AND attempt=? AND state='running' RETURNING attempt",[result.status,payload,attempt])]);
        if(!Array.isArray(settled)||settled.length!==1||settled[0].attempt!==attempt)return blocked('proof_unconfirmed');
        const final=await stateRows();
        const verified=final.length===1&&final[0].attempt===attempt?decoded(final[0]):null;
        if(!verified||verified.status!==result.status)return blocked('proof_unconfirmed');
        return verified;
      }catch{return blocked('proof_unconfirmed');}
    })();
    try{return await flight;}finally{flight=null;}
  }
  return {check};
}
module.exports={createTursoProof,DDL,TABLE};
