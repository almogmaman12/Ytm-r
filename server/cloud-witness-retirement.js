'use strict';
// ISOLATED continuation of the read-only v2 witness experiment. No provider
// clients, credentials, production routing, writer/election or rollback API.
const {parseMigrationWitness}=require('./cloud-witness-migration');
const {guardedShape}=require('./cloud-pg-bridge-capture');
const {verify}=require('./cloud-postgres');
const {inventory}=require('./cloud-checkpoints');
const {schemas}=require('./cloud-portable');
const names=['Neon','Supabase'],tables=Object.keys(schemas).sort();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(obj,keys)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const guardSql='SELECT epoch::text AS epoch,revision::text AS revision,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE';
function parse(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>32768)throw Error('Migration witness unavailable');
  const value=JSON.parse(raw);
  if(JSON.stringify(value)!==raw||value?.version!==2||!['migration_read_only','retired_read_only'].includes(value.mode))
    throw Error('Read-only migration authority required');
  const initial=JSON.stringify({...value,mode:'migration_read_only'});
  const {state,prior,proof}=parseMigrationWitness(initial);
  const final=JSON.stringify({...state,mode:'retired_read_only'});
  if(raw!==initial&&raw!==final)throw Error('Migration encoding mismatch');
  return {raw,initial,final,state:value,prior,proof};
}
function tuple(s){
  return {source:s.state.source,epoch:s.state.epoch,migrationId:s.state.migrationId,portableDigest:s.proof.digest,cursor:s.prior.cursor};
}
function classify(row,name,s){
  if(!row||row.revision!==s.prior.cursor||row.digest!==s.prior.digest)throw Error('Native seal changed');
  if(row.epoch===String(s.prior.epoch)&&row.phase===(name===s.prior.source?'frozen':'standby'))return 'prior';
  if(row.epoch===s.state.epoch&&row.phase==='retired_v2:'+s.state.migrationId)return 'retired';
  throw Error('Retirement guard changed');
}
function createWitnessRetirement({witness,db,budget=()=>true}={}){
  if(typeof witness?.loadRaw!=='function'||typeof witness?.casRaw!=='function'||
     !names.every(name=>typeof db?.[name]?.transaction==='function')||typeof budget!=='function')
    throw Error('Isolated retirement dependencies required');
  let known=null,tail=Promise.resolve();
  function serial(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p;}
  async function load(){
    const s=parse(await witness.loadRaw());
    if(known&&s.raw!==known.raw&&!(known.raw===known.initial&&s.raw===known.final))throw Error('Migration authority changed');
    known=s;return s;
  }
  async function confirm(s){if((await load()).raw!==s.raw)throw Error('Migration authority changed');}
  async function local(q,name,s){
    const [row,...extra]=await q(guardSql);
    if(extra.length)throw Error('Retirement guard ambiguous');
    const status=classify(row,name,s);
    await q('LOCK TABLE '+tables.map(name=>'"'+name+'"').join(', ')+' IN SHARE MODE');
    await guardedShape(q);
    await verify(q,s.prior);
    const evidence=await inventory({provider:'postgres',run:async ops=>{
      if(!ops.every(op=>/^SELECT\b/i.test(op.sql)))throw Error('Non-read snapshot operation');
      const rows=[];for(const op of ops)rows.push(await q(op.sql,op.params));return rows;
    }},budget);
    if(evidence.digest!==s.proof.digest)throw Error('Canonical seal changed');
    const after=await q(guardSql);
    if(after.length!==1||!same(after[0],row))throw Error('Retirement guard changed');
    return {status,row};
  }
  async function pair(s,fn){
    await confirm(s);
    return db.Neon.transaction(async n=>db.Supabase.transaction(async p=>{
      const a=await local(n,'Neon',s),b=await local(p,'Supabase',s);
      await confirm(s);
      return fn({Neon:a,Supabase:b});
    }));
  }
  async function observed(s){
    return pair(s,async local=>({
      Neon:local.Neon.status,Supabase:local.Supabase.status
    }));
  }
  function report(s,phases){
    const all=names.every(name=>phases[name]==='retired');
    if(s.state.mode==='retired_read_only'&&!all)throw Error('Retirement proof incomplete');
    return {status:s.state.mode==='retired_read_only'?'retired_read_only':all?'retirement_pending_confirmation':
      names.some(name=>phases[name]==='retired')?'partial_retirement_read_only':'migration_read_only',
      ...tuple(s),floors:phases,eligible:false};
  }
  async function inspect(){const s=await load();return report(s,await observed(s));}
  async function retireOne(name,s,markAttempt){
    await confirm(s);
    try{
      await db[name].transaction(async q=>{
        const current=await local(q,name,s);
        await confirm(s);
        if(current.status==='retired')return;
        markAttempt();
        const row=current.row;
        const result=await q("UPDATE ytmr_writer_guard SET epoch=$1::bigint,phase=$2 WHERE id=1 AND epoch=$3::bigint AND phase=$4 AND revision=$5::bigint AND digest=$6 RETURNING id",
          [s.state.epoch,'retired_v2:'+s.state.migrationId,row.epoch,row.phase,row.revision,row.digest]);
        if(result.length!==1)throw Error('Retirement acknowledgement unknown');
      });
    }catch{
      // A lost transaction acknowledgement is not a reason to resend a
      // write. Independently inspect the exact floor after reconnecting.
    }
    await confirm(s);
    const verified=await db[name].transaction(q=>local(q,name,s));
    await confirm(s);
    if(verified.status!=='retired')throw Error('Retirement not confirmed');
  }
  async function advance(input){
    if(!exact(input,['confirmation','source','epoch','migrationId','portableDigest','cursor'])||input.confirmation!==true)
      return {status:'blocked',reason:'explicit_confirmation_required',eligible:false};
    let attempted=false;
    try{
      let s=await load();
      const expected=tuple(s);
      if(!Object.keys(expected).every(k=>input[k]===expected[k]))
        return {status:'blocked',reason:'stale_confirmation',eligible:false};
      let phases=await observed(s);
      if(s.state.mode==='retired_read_only')return report(s,phases);
      for(const name of names){
        // Observe both local floors/data before advancing the next stage.
        // If a stale v1 process operated after a witness rollback, native
        // phase/revision/epoch/digest or portable proof no longer matches.
        phases=await observed(s);
        if(phases[name]!=='retired')await retireOne(name,s,()=>{attempted=true;});
      }
      // With both local guards locked, exact compare-and-swap the SAME
      // authority to a final receipt. The receipt itself is never enough:
      // every cold verification re-reads both floors and both data digests.
      await pair(s,async local=>{
        if(names.some(name=>local[name].status!=='retired'))throw Error('Retirement proof incomplete');
        attempted=true;
        try{await witness.casRaw(s.initial,s.final);}catch{}
        const actual=await load();
        if(actual.raw!==s.final)throw Error('Retirement receipt unconfirmed');
      });
      s=await load();
      if(s.state.mode!=='retired_read_only')throw Error('Retirement receipt unconfirmed');
      return report(s,await observed(s));
    }catch{return {status:attempted?'unconfirmed':'blocked',reason:attempted?'retirement_unconfirmed':'verification_required',eligible:false};}
  }
  // No writer activation, election, automatic reconcile or restoration API.
  return Object.freeze({inspect:()=>serial(inspect),advance:i=>serial(()=>advance(i)),eligible:false});
}
module.exports={createWitnessRetirement};
