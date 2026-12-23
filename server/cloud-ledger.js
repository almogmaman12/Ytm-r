'use strict';
// D1 is the single CAS witness. A ready epoch is immutable on both Postgres
// servers. Exactly one contender may consume it and advance the writer epoch.
const {createD1}=require('./cloudflare-d1');
const NEXT={Neon:'Supabase',Supabase:'Neon'};
const initial=()=>({source:'Neon',epoch:1,ready:false,cursor:'0',digest:'',verifiedAt:0,tables:0,history:[]});
function transition(current,source,reason,now=Date.now()){
  if(!current.ready||!NEXT[source]||!current.digest)throw Error('No verified checkpoint');
  const next={...current,epoch:current.epoch+1,source,ready:false};
  if(source!==current.source){
    const event={at:now,kind:source==='Neon'?'failback':'failover',from:current.source,to:source,reason};
    next.history=[event,...current.history].slice(0,24);
  }
  return next;
}
function ledger(env,observe,onUsage){
  const d1=createD1(env,globalThis.fetch,onUsage);
  if(!d1)throw Error('Missing witness');
  async function run(sql,params,requirePrimary=false){
    const start=Date.now();
    try{return await d1(sql,params,requirePrimary);}
    finally{observe('d1',Date.now()-start);}
  }
  async function load(){
    // Accept only primary-confirmed reads. Older D1 responses may omit
    // that metadata, in which case RETURNING forces a primary round trip.
    const rows=await run('SELECT body FROM ytmr_writer_v1 WHERE id=1',[],true);
    const [r]=rows??await run('UPDATE ytmr_writer_v1 SET id=id WHERE id=1 RETURNING body');
    if(!r)throw Error('Missing witness');
    const state=JSON.parse(r.body);
    if(!NEXT[state.source]||!Number.isSafeInteger(state.epoch)||typeof state.ready!=='boolean')throw Error('Invalid witness');
    return state;
  }
  async function init(){
    await run('CREATE TABLE IF NOT EXISTS ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
    await run('INSERT OR IGNORE INTO ytmr_writer_v1 VALUES (1,?)',[JSON.stringify(initial())]);
    return load();
  }
  async function cas(old,next){
    const rows=await run('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=? RETURNING id',[JSON.stringify(next),JSON.stringify(old)]);
    if(rows.length!==1)throw Error('Lost ownership race');
    return next;
  }
  return {init,load,cas};
}
module.exports={ledger,transition,initial,NEXT};
