'use strict';
// Test-only real local SQLite engine behind synthetic D1/Hrana transport
// envelopes. The actual production serializer/decoder is exercised; no hosted
// provider, quota, live fencing or authorization is implied.
const assert=require('node:assert/strict');
const atomic=require('./cloud-atomic');
function localWireTransport(provider,db,{failAt=()=>undefined}={}){
  assert(['d1','turso'].includes(provider)&&typeof failAt==='function');
  if(provider==='d1')return {withSession(mode){
    assert.equal(mode,'first-primary');
    return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(commands){
      db.exec('BEGIN IMMEDIATE');
      try{
        const result=commands.map(({sql,params},i)=>{if(i===failAt())throw Error('synthetic transaction loss');return {success:true,results:db.prepare(sql).all(...params)};});
        db.exec('COMMIT');return result;
      }catch{db.exec('ROLLBACK');throw Error('D1 transaction rolled back');}
    }};
  }};
  return async ({steps})=>{
    const step_results=[],step_errors=[];
    function passed(condition){
      if(!condition)return true;
      if(condition.type==='not')return !passed(condition.cond);
      assert.equal(condition.type,'ok');return !!step_results[condition.step]&&!step_errors[condition.step];
    }
    const value=v=>{if(v===null)return {type:'null'};if(typeof v==='bigint')return {type:'integer',value:String(v)};if(typeof v==='string')return {type:'text',value:v};if(typeof v==='number'&&Number.isFinite(v))return {type:'float',value:v};throw Error('Unsupported local fixture scalar');};
    for(const [i,{condition,stmt}] of steps.entries()){
      if(!passed(condition)){step_results.push(null);step_errors.push(null);continue;}
      try{
        // Actual atomic.turso prepends BEGIN and appends conditional COMMIT/ROLLBACK.
        if(i>0&&i<steps.length-2&&i-1===failAt())throw Error('synthetic transaction loss');
        const args=(stmt.args||[]).map(a=>{if(a.type==='integer')return BigInt(a.value);if(a.type==='null')return null;if(a.type==='text'&&typeof a.value==='string')return a.value;throw Error('Invalid test argument');});
        const query=db.prepare(stmt.sql);query.setReadBigInts(true);const rows=query.all(...args),cols=query.columns().map(({name})=>({name}));
        step_results.push({cols,rows:rows.map(row=>cols.map(({name})=>value(row[name])))});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    return {step_results,step_errors};
  };
}
function localWireAtomic(provider,db,options){
  return atomic[provider](localWireTransport(provider,db,options));
}
module.exports={localWireAtomic,localWireTransport};
