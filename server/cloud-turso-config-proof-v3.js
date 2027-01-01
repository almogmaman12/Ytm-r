'use strict';
// Isolated one-shot administrative qualification; never application certification.
const {createHash}=require('node:crypto');
const {TABLE,DDL}=require('./cloud-turso-app-proof');
const {TABLE_V2,DDL_V2}=require('./cloud-turso-app-proof-v2');
const TABLE_V3=TABLE+'_third_configuration',DDL_V3=DDL.replace('CREATE TABLE '+TABLE,'CREATE TABLE '+TABLE_V3);
const op=(sql,params=[])=>({sql,params});
const safeConfig=c=>c?.endpointStatus==='available'&&['units','bytes','numeric_bytes'].includes(c.sizeSyntax)&&c.sizeWithinTestLimit==='within'&&['allowAttach','blockReads','blockWrites','deleteProtection'].every(k=>c[k]==='false');
const complete=v=>v.cleanup==='verified'&&v.batches===0&&safeConfig(v.candidateConfiguration)&&v.configurationRepair?.stage==='verified'&&v.configurationRepair?.patchStatus==='available';
const SCHEMA_SQL="SELECT sql FROM sqlite_schema WHERE type='table' AND name=?";
const readSql=table=>'SELECT attempt,state,payload FROM '+table+' WHERE id=1';
const assertionPart=table=>"EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=? AND sql=?) AND EXISTS(SELECT 1 FROM "+table+" WHERE id=1 AND attempt=? AND state=? AND payload=?)";
const PRIOR_ASSERT=assertionPart(TABLE)+" AND "+assertionPart(TABLE_V2);
const ASSERT_SQL="SELECT CASE WHEN "+PRIOR_ASSERT+" THEN 1 ELSE json_extract('prior proof changed','$') END";
// Exact schema and running row must still hold in the same atomic batch
// as settlement. No trigger or explicit index may be attached to this
// marker; never execute its UPDATE against a replacement schema/row.
const FINAL_ASSERT_SQL="SELECT CASE WHEN "+PRIOR_ASSERT+
  " AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=? AND sql=?)"+
  " AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','index') AND lower(tbl_name)=lower(?))"+
  " AND NOT EXISTS(SELECT 1 FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) f WHERE s.type='table' AND lower(f.\"table\")=lower(?))"+
  " AND EXISTS(SELECT 1 FROM "+TABLE_V3+" WHERE id=1 AND attempt=? AND state='running' AND payload='')"+
  " THEN 1 ELSE json_extract('configuration proof changed','$') END";
const INSERT_SQL='INSERT INTO '+TABLE_V3+" VALUES (1,?,'running','')";
const UPDATE_SQL='UPDATE '+TABLE_V3+" SET state=?,payload=? WHERE id=1 AND attempt=? AND state='running' AND payload='' RETURNING attempt";
const attemptIdOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
// Separate admin confinement: allow exactly the known proof SQL, never
// application tables, write only the new marker inside its prior assertion.
const cipher=x=>typeof x==='string'&&x.length>0&&x.length<=128*1024;
function allowedProofBatch(batch,reading=false){
  if(!Array.isArray(batch)||batch.length<1||batch.length>4||batch.some(x=>!x||typeof x.sql!=='string'||!Array.isArray(x.params)))return false;
  const schema=(x,table)=>x?.sql===SCHEMA_SQL&&x.params.length===1&&x.params[0]===table;
  const read=(x,table)=>x?.sql===readSql(table)&&x.params.length===0;
  const priorParams=x=>x?.params.length>=10&&
    [0,5].every((i,j)=>x.params[i]===[TABLE,TABLE_V2][j]&&x.params[i+1]===[DDL,DDL_V2][j]&&attemptIdOk(x.params[i+2])&&x.params[i+3]==='blocked'&&cipher(x.params[i+4]));
  const assertion=x=>x?.sql===ASSERT_SQL&&x.params.length===10&&priorParams(x);
  const finalAssertion=x=>x?.sql===FINAL_ASSERT_SQL&&x.params.length===15&&priorParams(x)&&
    x.params[10]===TABLE_V3&&x.params[11]===DDL_V3&&x.params[12]===TABLE_V3&&x.params[13]===TABLE_V3&&attemptIdOk(x.params[14]);
  if(batch.length===2&&finalAssertion(batch[0])){
    return !reading&&batch[1].sql===UPDATE_SQL&&batch[1].params.length===3&&['verified','blocked'].includes(batch[1].params[0])&&cipher(batch[1].params[1])&&batch[1].params[2]===batch[0].params[14];
  }
  if(batch.length===4)return schema(batch[0],TABLE)&&read(batch[1],TABLE)&&schema(batch[2],TABLE_V2)&&read(batch[3],TABLE_V2);
  if(!assertion(batch[0]))return false;
  if(batch.length===2&&(schema(batch[1],TABLE_V3)||read(batch[1],TABLE_V3)))return true;
  if(reading)return false;
  if(batch.length===3)return batch[1].sql===DDL_V3&&batch[1].params.length===0&&batch[2].sql===INSERT_SQL&&batch[2].params.length===1&&attemptIdOk(batch[2].params[0]);
  return false;
}
function createConfigurationProofV3({run,scope,codec,budget,makeLifecycle,allowConfigurationV3=false,now=Date.now}={}){
  if(typeof run!=='function'||typeof budget!=='function'||typeof makeLifecycle!=='function'||!codec?.seal||!codec?.open||typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))throw Error('Invalid configuration proof store');
  const blocked=reason=>({status:'blocked',reason,eligible:false,checkedAt:now()});
  const query=async batch=>{if(!budget(1))throw Error('Probe budget unavailable');return run(batch);};
  const schema=table=>op(SCHEMA_SQL,[table]);
  const read=table=>op(readSql(table));
  const timestamp=r=>Number.isSafeInteger(r.checkedAt)&&r.checkedAt>0&&r.checkedAt<=now();
  let flight;
  async function prior(){
    const [s1,rows1,s2,rows2]=await query([schema(TABLE),read(TABLE),schema(TABLE_V2),read(TABLE_V2)]);
    const r1=rows1?.[0],r2=rows2?.[0];
    const valid=(ss,rr,r,ddl)=>ss?.length===1&&ss[0].sql===ddl&&rr?.length===1&&attemptIdOk(r.attempt)&&r.state==='blocked'&&typeof r.payload==='string';
    if(!valid(s1,rows1,r1,DDL)||!valid(s2,rows2,r2,DDL_V2))return null;
    const bind=r=>createHash('sha256').update(JSON.stringify([r.attempt,r.state,r.payload])).digest('hex');
    const b1=bind(r1),b2=bind(r2);
    const qualifying=p=>timestamp(p)&&p.status==='blocked'&&p.reason==='test_database_configuration_unconfirmed'&&p.cleanup==='verified'&&p.eligible===false&&p.attempted===true&&p.batches===0;
    try{
      const p1=JSON.parse(codec.open(r1.payload,'ytmr-isolated-app-v1:'+scope+':'+r1.attempt).toString());
      const p2=JSON.parse(codec.open(r2.payload,'ytmr-isolated-app-v2:'+scope+':'+b1+':'+r2.attempt).toString());
      if(!qualifying(p1)||!qualifying(p2)||p2.checkedAt<p1.checkedAt)return null;
      const c=p2.candidateConfiguration;
      if(c?.endpointStatus!=='available'||c.sizeWithinTestLimit!=='unconfirmed'||!['invalid','null','absent'].includes(c.sizeSyntax)||!['absent','null'].includes(c.allowAttach)||!['blockReads','blockWrites','deleteProtection'].every(k=>c[k]==='false'))return null;
    }catch{return null;}
    return {aad:'ytmr-isolated-config-v3:'+scope+':'+b1+':'+b2,
      assertion:op(ASSERT_SQL,[TABLE,DDL,r1.attempt,r1.state,r1.payload,TABLE_V2,DDL_V2,r2.attempt,r2.state,r2.payload])};
  }
  function decoded(row,p){
    try{
      if(!attemptIdOk(row?.attempt)||!['blocked','verified'].includes(row.state)||typeof row.payload!=='string')return null;
      const v=JSON.parse(codec.open(row.payload,p.aad+':'+row.attempt).toString());
      return v.status===row.state&&v.eligible===false&&v.attempted===true&&v.applicationCertified===false&&v.kind==='configuration_only'&&timestamp(v)&&(v.status==='blocked'||complete(v))?v:null;
    }catch{return null;}
  }
  async function inspect(p){
    const [,ss]=await query([p.assertion,schema(TABLE_V3)]);
    if(!Array.isArray(ss)||ss.length>1||ss[0]&&ss[0].sql!==DDL_V3)return {status:'invalid'};
    if(!ss.length)return {status:'absent'};
    const [,rr]=await query([p.assertion,read(TABLE_V3)]);
    if(rr?.length!==1)return {status:'invalid'};
    const r=rr[0];if(r?.state==='running')return {status:'running'};
    const value=decoded(r,p);return value?{status:'settled',value}:{status:'invalid'};
  }
  async function stored(){
    if(!budget(3))return {status:'deferred',reason:'quota_reserved',eligible:false};
    try{
      const p=await prior();if(!p)return blocked('v2_configuration_retry_not_qualified');
      const state=await inspect(p);
      return state.status==='settled'?state.value:state.status==='absent'?{status:'not_run',eligible:false}:blocked(state.status==='running'?'previous_probe_unconfirmed':'proof_unconfirmed');
    }catch{return blocked('v2_configuration_retry_not_qualified');}
  }
  async function check(){
    if(flight)return flight;
    flight=(async()=>{
      if(!budget(8))return {status:'deferred',reason:'quota_reserved',eligible:false};
      try{
        let p;
        try{p=await prior();}catch{return blocked('v2_configuration_retry_not_qualified');}
        if(!p)return blocked('v2_configuration_retry_not_qualified');
        const existing=await inspect(p);
        if(existing.status==='settled')return existing.value;
        if(existing.status!=='absent')return blocked(existing.status==='running'?'previous_probe_unconfirmed':'proof_unconfirmed');
        if(allowConfigurationV3!==true)return {status:'deferred',reason:'explicit_configuration_v3_opt_in_required',eligible:false};
        let attempt;
        const claim=async({operation,attemptId}={})=>{
          if(operation!=='turso-isolated-v3-configuration'||!attemptIdOk(attemptId)||attempt)return false;
          try{
            await query([p.assertion,op(DDL_V3),op(INSERT_SQL,[attemptId])]);
            const [,rows]=await query([p.assertion,read(TABLE_V3)]);
            if(rows.length!==1||rows[0].attempt!==attemptId||rows[0].state!=='running'||rows[0].payload!=='')return false;
            attempt=attemptId;return true;
          }catch{return false;}
        };
        const result=await makeLifecycle(claim).validate();
        if(!attempt)return result?.status==='verified'?blocked('proof_unconfirmed'):{...result,attempted:false,eligible:false};
        let value={...result,eligible:false,attempted:true,kind:'configuration_only',applicationCertified:false,checkedAt:now()};
        if(!['verified','blocked'].includes(value.status))return blocked('proof_unconfirmed');
        if(value.status==='verified'&&!complete(value))value={...value,status:'blocked',reason:'configuration_proof_unconfirmed'};
        const sealed=codec.seal(JSON.stringify(value),p.aad+':'+attempt);
        const [,changed]=await query([op(FINAL_ASSERT_SQL,[...p.assertion.params,TABLE_V3,DDL_V3,TABLE_V3,TABLE_V3,attempt]),op(UPDATE_SQL,[value.status,sealed,attempt])]);
        if(changed.length!==1||changed[0].attempt!==attempt)return blocked('proof_unconfirmed');
        const saved=await inspect(p);return saved.status==='settled'?saved.value:blocked('proof_unconfirmed');
      }catch{return blocked('proof_unconfirmed');}
    })();
    try{return await flight;}finally{flight=null;}
  }
  return {check,stored};
}
module.exports={createConfigurationProofV3,TABLE_V3,DDL_V3,allowedProofBatch};
