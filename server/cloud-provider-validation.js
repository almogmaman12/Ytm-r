'use strict';
// Explicitly opt-in, bounded synthetic capability check. A successful test is
// not a promotion proof or evidence of application-level compatibility.
const {randomBytes}=require('node:crypto');
const MAX_BATCHES=11;
const MAX='9223372036854775807',MIN='-9223372036854775808';
const statement=(sql,params=[])=>({sql,params});
const has=(rows,part)=>Array.isArray(rows)&&rows.length===1&&Object.entries(part).every(([k,v])=>rows[0]?.[k]===v);
function createTursoValidation({run,reserve=()=>false,now=Date.now,nonce=()=>randomBytes(16).toString('hex')}={}){
  if(typeof run!=='function')throw Error('Turso transaction adapter required');
  let report={status:'not_run',checks:{},eligible:false},flight=null;
  function status(){return structuredClone(report);}
  async function validate(){
    if(flight)return flight;
    // Do not produce a succession of possible orphan tables after an
    // uncertain cleanup. The caller must persist this status across boots.
    if(report.reason==='cleanup_unconfirmed')return status();
    flight=(async()=>{
    let permitted=false;
    try{permitted=await reserve(MAX_BATCHES)===true;}catch{}
    if(!permitted){report={...report,status:'deferred',reason:'quota_reserved'};return status();}
    const suffix=nonce(),owner=nonce();
    if(!/^[0-9a-f]{32}$/.test(suffix)||!/^[0-9a-f]{32}$/.test(owner))throw Error('Invalid probe nonce');
    const name='ytmr_capability_probe_'+suffix,table='"'+name+'"';
    const started=now(),checks={i64:false,rollback:false,cas:false,freshReadback:false};
    let batches=0,reason='unconfirmed',cleanup='unconfirmed';
    const query=async ops=>{
      if(++batches>MAX_BATCHES)throw Error('Probe limit');
      return run(ops);
    };
    const read=()=>query([statement('SELECT owner, CAST(high AS TEXT) AS high, CAST(low AS TEXT) AS low, version, winner FROM '+table+' WHERE id=1')]);
      try{
        // No IF NOT EXISTS: a naming collision must fail without changing
        // any existing object. Name and owner marker have independent entropy.
        await query([
          statement('CREATE TABLE '+table+' (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, high INTEGER NOT NULL CHECK(typeof(high)=\'integer\'), low INTEGER NOT NULL CHECK(typeof(low)=\'integer\'), version INTEGER NOT NULL, winner TEXT)'),
          statement('INSERT INTO '+table+' (id,owner,high,low,version,winner) VALUES (1,?,CAST(? AS INTEGER),CAST(? AS INTEGER),0,NULL)',[owner,MAX,MIN])
        ]);
        const [first]=await read();
        if(!has(first,{owner,high:MAX,low:MIN,version:0,winner:null}))throw Error('I64 readback mismatch');
        checks.i64=true;
        let rolledBack=false;
        try{
          await query([
            statement('UPDATE '+table+' SET version=99 WHERE id=1 AND owner=?',[owner]),
            statement('INSERT INTO '+table+' (id,owner,high,low,version) VALUES (1,?,0,0,0)',[owner])
          ]);
        }catch(e){if(e.message==='Turso batch not confirmed')rolledBack=true;else throw e;}
        if(!rolledBack)throw Error('Failed transaction accepted');
        const [after]=await read();
        if(!has(after,{owner,high:MAX,low:MIN,version:0,winner:null}))throw Error('Atomic rollback mismatch');
        checks.rollback=true;
        const attempt=winner=>query([statement('UPDATE '+table+' SET version=version+1,winner=? WHERE id=1 AND owner=? AND version=0 RETURNING version,winner',[winner,owner])]);
        // Both requests must settle before cleanup, including uncertain or
        // rejected outcomes. Never re-run a possibly committed contender.
        const outcomes=await Promise.allSettled([attempt('a'),attempt('b')]);
        if(outcomes.some(o=>o.status!=='fulfilled'))throw Error('CAS outcome unknown');
        const a=outcomes[0].value[0],b=outcomes[1].value[0];
        if(!Array.isArray(a)||!Array.isArray(b)||(!has(a,{version:1,winner:'a'})||b.length!==0)&&(!has(b,{version:1,winner:'b'})||a.length!==0))throw Error('CAS mismatch');
        checks.cas=true;
        const [final]=await read();
        if(!has(final,{owner,high:MAX,low:MIN,version:1,winner:a.length?'a':'b'}))throw Error('Fresh readback mismatch');
        checks.freshReadback=true;
        reason='';
      }catch{reason='capability_unconfirmed';}
      finally{
        // Confirm marker before touching a table, especially after an
        // unknown CREATE acknowledgement. Never scan or drop other tables.
        try{
          const [objects]=await query([statement("SELECT name FROM sqlite_schema WHERE type='table' AND name=?",[name])]);
          if(Array.isArray(objects)&&objects.length===0)cleanup='absent';
          else if(has(objects,{name})){
            const [rows]=await read();
            if(has(rows,{owner})){
              await query([statement('DROP TABLE '+table)]);
              const [after]=await query([statement("SELECT name FROM sqlite_schema WHERE type='table' AND name=?",[name])]);
              cleanup=Array.isArray(after)&&after.length===0?'verified':'unconfirmed';
            }else cleanup='ownership_unconfirmed';
          }
        }catch{/* Uncertain cleanup is never reported as success. */}
        if(cleanup!=='verified'&&cleanup!=='absent')reason='cleanup_unconfirmed';
        report={status:reason?'blocked':'verified',reason:reason||undefined,checkedAt:now(),durationMs:Math.max(0,now()-started),batches,checks,cleanup,eligible:false};
      }
      return status();
    })();
    try{return await flight;}finally{flight=null;}
  }
  return {validate,status};
}
module.exports={createTursoValidation,MAX_BATCHES};
