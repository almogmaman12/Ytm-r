'use strict';
// Private transport boundary. Only server-side named operations construct
// statements. No transport credentials or SQL are accepted from clients.
function denseArray(value,predicate=()=>true){
  if(!Array.isArray(value))return false;
  for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i)||!predicate(value[i]))return false;
  return true;
}
const rowRecord=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const resultRows=rows=>denseArray(rows,rowRecord);
const batchResults=(rows,count)=>Array.isArray(rows)&&rows.length===count&&denseArray(rows,resultRows);
function checked(batch){
  if(!Array.isArray(batch)||batch.length<1||batch.length>100||!denseArray(batch))throw Error('Invalid batch size');
  for(const op of batch){
    if(!op||typeof op.sql!=='string'||!Array.isArray(op.params)||op.params.length>100||
      !denseArray(op.params,v=>v===null||typeof v==='string'||Number.isSafeInteger(v)))throw Error('Invalid batch');
  }
  if(Buffer.byteLength(JSON.stringify(batch))>1800000)throw Error('Batch too large');
  return batch;
}
function postgres(transaction){
  return batch=>transaction(async q=>{
    const rows=[];
    for(const {sql,params} of checked(batch))rows.push(await q(sql,params));
    return rows;
  });
}
// SQLite providers may return rounded JavaScript numbers for wide INTEGER
// columns. A transport cannot reconstruct the original exact value. The
// portable SQL must project such values as text; reject uncertain results.
const safeNumeric=v=>typeof v==='number'&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v));
const scalar=v=>v===null||typeof v==='string'||safeNumeric(v);
const validRow=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
  (Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)&&Object.values(v).every(scalar);
function d1(binding){
  // Only a real D1 binding offers the transactional batch guarantee here.
  // A REST query client or KV namespace cannot substitute for a binding.
  if(typeof binding?.withSession!=='function')throw Error('D1 binding required');
  return async batch=>{
    const session=binding.withSession('first-primary');
    const response=await session.batch(checked(batch).map(({sql,params})=>{
      const stmt=session.prepare(sql);
      return params.length?stmt.bind(...params):stmt;
    }));
    if(!Array.isArray(response)||response.length!==batch.length||
      !denseArray(response,item=>item?.success===true&&denseArray(item.results,validRow)))throw Error('D1 outcome unknown; project wide integers as text');
    return response.map(r=>r.results);
  };
}
const arg=v=>v===null?{type:'null'}:{type:typeof v==='string'?'text':'integer',value:String(v)};
function decode(value){
  if(value.type==='null')return null;
  if(value.type==='text'&&typeof value.value==='string')return value.value;
  if(value.type==='integer'&&typeof value.value==='string'&&/^(?:0|-?[1-9]\d*)$/.test(value.value)&&Number.isSafeInteger(Number(value.value)))return Number(value.value);
  if(value.type==='float'&&safeNumeric(value.value))return value.value;
  throw Error('Unsupported result; project wide integers as text');
}
function turso(sendBatch){
  // Hrana batch. No step runs after a failed prerequisite, including
  // COMMIT. Server-side close is a final safeguard against a stranded tx.
  if(typeof sendBatch!=='function')throw Error('Turso batch transport required');
  return async batch=>{
    const steps=[{stmt:{sql:'BEGIN IMMEDIATE'}}];
    const ok=step=>({type:'ok',step});
    for(const {sql,params} of checked(batch)){
      steps.push({condition:ok(steps.length-1),stmt:{sql,args:params.map(arg),want_rows:true}});
    }
    steps.push({condition:ok(steps.length-1),stmt:{sql:'COMMIT'}});
    steps.push({condition:{type:'not',cond:ok(steps.length-1)},stmt:{sql:'ROLLBACK'}});
    const {step_results:results,step_errors:errors}=await sendBatch({steps});
    if(!Array.isArray(results)||!Array.isArray(errors)||results.length!==steps.length||
      errors.length!==steps.length||!denseArray(errors,e=>!e)||results.at(-1)!==null||
      !denseArray(results)||!denseArray(results.slice(0,-1),Boolean))throw Error('Turso batch not confirmed');
    return results.slice(1,-2).map(r=>{
      if(!denseArray(r.rows)||!denseArray(r.cols,c=>typeof c?.name==='string')||
        new Set(r.cols.map(c=>c.name)).size!==r.cols.length)throw Error('Invalid Turso result');
      return r.rows.map(row=>{
        if(!denseArray(row)||row.length!==r.cols.length)throw Error('Invalid Turso result');
        return Object.fromEntries(row.map((v,i)=>[r.cols[i].name,decode(v)]));
      });
    });
  };
}
async function boundedJSON(response,max){
  if(!max)return response.json();
  const length=Number(response.headers?.get?.('content-length')||0);
  if(length>max||!response.body?.getReader)throw Error('Turso response unconfirmed');
  const reader=response.body.getReader();let size=0;const pieces=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('Turso response limit');}pieces.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(pieces).toString('utf8'));
}
function tursoHTTP(env,fetchImpl=globalThis.fetch,{maxResponseBytes=0}={}){
  const origin=require('./cloud-probes').endpoint(env.TURSO_DATABASE_URL,'.turso.io',true);
  if(!env.TURSO_AUTH_TOKEN)throw Error('Missing database authorization');
  return turso(async batch=>{
    try{
      const response=await fetchImpl(origin+'/v2/pipeline',{method:'POST',redirect:'error',
        signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+env.TURSO_AUTH_TOKEN,'Content-Type':'application/json'},
        body:JSON.stringify({requests:[{type:'batch',batch},{type:'close'}]})});
      if(!response.ok)throw Error();
      const {results}=await boundedJSON(response,maxResponseBytes);
      if(results?.length!==2||results[0].type!=='ok'||results[0].response.type!=='batch'||results[1].type!=='ok')throw Error();
      return results[0].response.result;
    }catch{throw Error('Turso outcome unknown');}
  });
}
module.exports={checked,postgres,d1,turso,tursoHTTP,denseArray,resultRows,batchResults};
