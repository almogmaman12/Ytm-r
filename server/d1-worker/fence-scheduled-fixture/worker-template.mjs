// No public endpoint, credentials, external fetch, authority creation or SQL
// input. Fixed one-shot synthetic D1 transport test. Never a live writer.
const stmt=(sql,...params)=>({sql,params}),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validMinute=x=>typeof x==='string'&&/^[1-9][0-9]{12}$/.test(x)&&Number(x)%60000===0;
const validDb=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const invalid=e=>/NOT NULL constraint failed.*(?:epoch|data)|SQLITE_CONSTRAINT_NOTNULL/i.test(String(e?.message||''));
const denied=e=>/portable writer fenced/i.test(String(e?.message||''));
const schema=FIXTURE.schemaGuard,empty=FIXTURE.emptyGuard;
const M='fence_capability_marker',G=FIXTURE.guard,T=FIXTURE.ticket,R=FIXTURE.receipt;
const nonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
const keyScope=FIXTURE.scope;
const fixed404=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex,nofollow'}});
async function run(binding,commands){
  if(typeof binding?.withSession!=='function'||!Array.isArray(commands)||!commands.length||commands.length>100||
    commands.some(op=>typeof op.sql!=='string'||!Array.isArray(op.params)||op.params.length>100||op.params.some(v=>v!==null&&typeof v!=='string'&&!Number.isSafeInteger(v))))throw Error('Invalid fixture batch');
  const session=binding.withSession('first-primary');
  const results=await session.batch(commands.map(({sql,params})=>{
    const op=session.prepare(sql);return params.length?op.bind(...params):op;
  }));
  if(!Array.isArray(results)||results.length!==commands.length||results.some(x=>x?.success!==true||!Array.isArray(x.results)))throw Error('Outcome unknown');
  return results.map(x=>x.results);
}
function assert(ok){if(!ok)throw Error('Synthetic assertion failed');}
const guard=(target,dbId)=>stmt(`SELECT CASE WHEN ${schema} AND EXISTS(
 SELECT 1 FROM ${M} WHERE id=1 AND purpose=?1 AND database_id=?2 AND target_minute=?3 AND state='running' AND completed_at IS NULL)
 THEN 1 ELSE json_extract('wrong fixture','$') END AS safe`,FIXTURE.purpose,dbId,target);
const inspectOps=[
  stmt(`SELECT CAST(epoch AS TEXT) epoch, phase, CAST(revision AS TEXT) revision, digest FROM ${G} WHERE id=1`),
  stmt(`SELECT COUNT(*) n FROM ${T}`),
  stmt(`SELECT CAST(epoch AS TEXT) epoch,transfer_id,from_provider,checkpoint_digest,CAST(revision AS TEXT) revision FROM ${R} WHERE id=1`),
  stmt('SELECT scope,data FROM ytmr_ops_prefs_v1 ORDER BY scope'),
];
export function createFixture(clock=Date.now){
  async function scheduled(controller,env){
    const raw=env?.CAPABILITY_TARGET_MINUTE,dbId=env?.CAPABILITY_DB_ID,at=clock();
    if(!validMinute(raw)||!validDb(dbId)||controller?.scheduledTime!==Number(raw)||!Number.isSafeInteger(at)||at<Number(raw)||at-Number(raw)>=60000)return;
    const target=Number(raw),binding=env.CAPABILITY_DB;
    // This marker preclaim is not an election or a fallback witness.
    try{
      const [rows]=await run(binding,[stmt(`UPDATE ${M} SET state='running' WHERE id=1 AND purpose=?1 AND database_id=?2 AND target_minute=?3
       AND state='pending' AND completed_at IS NULL AND ${schema} AND ${empty}
       AND EXISTS(SELECT 1 FROM ${G} WHERE id=1 AND phase='standby' AND epoch=CAST(?4 AS INTEGER) AND revision=0 AND digest=?5)
       AND NOT EXISTS(SELECT 1 FROM ${T}) AND NOT EXISTS(SELECT 1 FROM ${R}) RETURNING state`,FIXTURE.purpose,dbId,target,FIXTURE.prior,FIXTURE.proof.digest)]);
      if(rows.length!==1||rows[0].state!=='running')return;
    }catch{return;}
    let winner=null,digest=null;
    const flags={activation:false,write:false,direct:false,rollback:false,stale:false,freeze:false,cleanup:false};
    const guarded=async commands=>{
      const [test,...results]=await run(binding,[guard(target,dbId),...commands]);
      assert(test.length===1&&test[0].safe===1);return results;
    };
    const inspect=async()=>{
      const [g,t,r,rows]=await guarded(inspectOps);
      assert(g.length===1&&t.length===1&&t[0].n===0&&r.length===1);
      return {guard:g[0],receipt:r[0],rows};
    };
    // Exact open/finish/close SQL compiled from the repository's guardedBatch.
    // Only immutable app statements are accepted in this source. A new random
    // nonce is created for each attempted batch. Failed/ambiguous outcomes are
    // never automatically replayed here.
    const fenced=async (epoch,commands)=>{
      const n=nonce();
      const [open,finish,close]=FIXTURE.writeEnvelope.map(({sql,params})=>({sql,params:params.map(p=>p==='$NONCE'?n:p==='$EPOCH'?epoch:p)}));
      const result=await guarded([open,...commands,finish,close]);
      const [acq]=result[0],[done]=result.at(-2),[released]=result.at(-1);
      assert(result[0].length===1&&acq.epoch===epoch&&acq.nonce===n&&result.at(-2).length===1&&done.epoch===epoch&&done.phase==='active'&&/^\d+$/.test(done.revision)&&result.at(-1).length===1&&released.nonce===n);
      return result.slice(1,-2);
    };
    const mustReject=async (fn,reason)=>{
      let confirmed=false;try{await fn();}catch(e){confirmed=reason(e);}
      assert(confirmed);
    };
    try{
      // Two independently initiated primary-session CAS attempts from the
      // same exact, sealed, synthetic standby point. Both must settle.
      const [a,b]=await Promise.allSettled(FIXTURE.activation.map(commands=>guarded(commands)));
      assert((a.status==='fulfilled'&&b.status==='rejected'&&invalid(b.reason))||(b.status==='fulfilled'&&a.status==='rejected'&&invalid(a.reason)));
      winner=a.status==='fulfilled'?'a':'b';
      const active=await inspect();
      assert(active.guard.epoch===FIXTURE.epoch&&active.guard.phase==='active'&&active.guard.revision==='0'&&active.guard.digest===FIXTURE.proof.digest&&active.rows.length===0);
      assert(active.receipt.epoch===FIXTURE.epoch&&active.receipt.transfer_id===winner.repeat(64)&&active.receipt.from_provider==='Supabase'&&active.receipt.checkpoint_digest===FIXTURE.proof.digest&&active.receipt.revision==='0');
      flags.activation=true;

      // Unfenced direct insert must be rejected by real provider trigger.
      await mustReject(()=>guarded([FIXTURE.upsert]),denied);
      assert(same(await inspect(),active));
      await fenced(FIXTURE.epoch,[FIXTURE.upsert]);
      const written=await inspect();
      assert(written.guard.epoch===FIXTURE.epoch&&written.guard.revision==='1'&&written.guard.phase==='active'&&written.guard.digest===''&&
        same(written.rows,[{scope:keyScope,data:FIXTURE.data}])&&same(written.receipt,active.receipt));
      flags.write=true;
      await mustReject(()=>guarded([stmt("UPDATE ytmr_ops_prefs_v1 SET data='{}' WHERE scope=?1",keyScope)]),denied);
      await mustReject(()=>guarded([stmt('DELETE FROM ytmr_ops_prefs_v1 WHERE scope=?1',keyScope)]),denied);
      assert(same(await inspect(),written));flags.direct=true;

      // Wide but stale predecessor is not a current ticket. No app changes.
      await mustReject(()=>fenced(FIXTURE.prior,[FIXTURE.remove]),invalid);
      assert(same(await inspect(),written));flags.stale=true;
      // A valid mutation followed by a failing statement must leave row,
      // revision, ticket and receipt unchanged in the same transaction.
      await mustReject(()=>fenced(FIXTURE.epoch,[FIXTURE.remove,FIXTURE.badNull]),invalid);
      assert(same(await inspect(),written));flags.rollback=true;

      // Clean synthetic row using an authorized local ticket before freeze.
      await fenced(FIXTURE.epoch,[FIXTURE.remove]);
      const cleaned=await inspect(),[emptyRows]=await guarded([stmt(`SELECT CASE WHEN ${empty} THEN 1 ELSE 0 END AS empty`)]);
      assert(cleaned.guard.revision==='2'&&cleaned.rows.length===0&&emptyRows[0]?.empty===1&&same(cleaned.receipt,active.receipt));
      flags.cleanup=true;
      // Exact repository freeze CAS derived from canonical empty-table proof.
      const [freezeAck]=await guarded(FIXTURE.freeze);
      assert(freezeAck.length===1&&freezeAck[0].phase==='frozen');
      const frozen=await inspect();
      assert(frozen.guard.phase==='frozen'&&frozen.guard.epoch===FIXTURE.epoch&&frozen.guard.revision===FIXTURE.finalSeal.revision&&frozen.guard.digest===FIXTURE.finalSeal.digest&&frozen.rows.length===0&&same(frozen.receipt,active.receipt));
      await mustReject(()=>fenced(FIXTURE.epoch,[FIXTURE.upsert]),invalid);
      assert(same(await inspect(),frozen));flags.freeze=true;digest=frozen.guard.digest;
    }catch{/* Uncertain outcome: retain synthetic state for diagnosis, never retry. */}
    try{
      const completed=clock(),success=Object.values(flags).every(Boolean)&&digest===FIXTURE.finalSeal.digest&&winner!==null;
      if(!Number.isSafeInteger(completed)||completed<target||completed-target>120000)return;
      const [updated]=await run(binding,[stmt(`UPDATE ${M} SET state=?1,completed_at=?2,winner=?3,digest=?4,
       activation_verified=?5,write_verified=?6,direct_verified=?7,rollback_verified=?8,stale_verified=?9,freeze_verified=?10,cleanup_verified=?11
       WHERE id=1 AND purpose=?12 AND database_id=?13 AND target_minute=?14 AND state='running' AND completed_at IS NULL AND ${schema} RETURNING state`,
       success?'verified':'blocked',completed,winner,digest,...Object.values(flags).map(x=>x?1:0),FIXTURE.purpose,dbId,target)]);
      if(updated.length!==1||updated[0].state!==(success?'verified':'blocked'))return;
      await run(binding,[stmt(`SELECT state,completed_at FROM ${M} WHERE id=1 AND target_minute=?1 AND database_id=?2`,target,dbId)]);
    }catch{/* No retry of uncertain completion. */}
  }
  return {fetch:fixed404,scheduled};
}
export default createFixture();
