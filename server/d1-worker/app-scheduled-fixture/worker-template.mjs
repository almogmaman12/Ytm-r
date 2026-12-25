// Never expose a public SQL or capability API. This scheduled fixture is not
// a production data provider, migration tool, or authority witness.
const enc=new TextEncoder();
const validMinute=x=>typeof x==='string'&&/^[1-9][0-9]{12}$/.test(x)&&Number(x)%60000===0;
const statement=(sql,...params)=>({sql,params});
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX_BATCH=100;
const guardSQL=FIXTURE.schemaGuard;
const claim=statement(`UPDATE app_capability_marker SET state='running'
 WHERE id=1 AND purpose=?1 AND target_minute=?2 AND state='pending' AND completed_at IS NULL
 AND ${guardSQL} AND ${FIXTURE.emptyGuard} RETURNING state`,FIXTURE.purpose);
const runningGuard=target=>statement(`SELECT CASE WHEN ${guardSQL} AND EXISTS(
 SELECT 1 FROM app_capability_marker WHERE id=1 AND purpose=?1 AND target_minute=?2 AND state='running' AND completed_at IS NULL)
 THEN 1 ELSE json_extract('wrong fixture','$') END AS safe`,FIXTURE.purpose,target);
// Only immutable offline-generated statements reach this function. Use the
// same primary-bound prepare/bind/batch and response validation contract as
// cloud-atomic.d1, without a Node Buffer dependency or runtime SQL input.
async function run(binding,commands){
  if(typeof binding?.withSession!=='function'||!Array.isArray(commands)||commands.length<1||commands.length>MAX_BATCH)
    throw Error('Invalid binding/batch');
  if(commands.some(op=>typeof op.sql!=='string'||!Array.isArray(op.params)||op.params.length>100||
    op.params.some(v=>v!==null&&typeof v!=='string'&&!Number.isSafeInteger(v))))throw Error('Invalid statement');
  const session=binding.withSession('first-primary');
  const result=await session.batch(commands.map(({sql,params})=>{
    const prepared=session.prepare(sql);
    return params.length?prepared.bind(...params):prepared;
  }));
  if(!Array.isArray(result)||result.length!==commands.length||result.some(r=>r?.success!==true||!Array.isArray(r.results)))
    throw Error('Unknown batch outcome');
  return result.map(r=>r.results);
}
async function guarded(binding,target,ops){
  const [check,...rows]=await run(binding,[runningGuard(target),...ops]);
  if(check.length!==1||check[0].safe!==1)throw Error('Fixture guard unconfirmed');
  return rows;
}
function validNamed(results){
  const [device,layout,lease]=results;
  if(device.length!==1||layout.length!==1||lease.length!==1)return false;
  const actual=JSON.parse(device[0].data);
  return same(actual,FIXTURE.namedExpected.device)&&same(JSON.parse(layout[0].layout),FIXTURE.namedExpected.layout)&&
    layout[0].updated==='1234'&&typeof lease[0].lease_until==='string'&&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(lease[0].lease_until);
}
const fixed404=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex,nofollow'}});
export function createFixture(clock=Date.now){
  async function scheduled(controller,env){
    const targetRaw=env?.CAPABILITY_TARGET_MINUTE,at=clock();
    if(!validMinute(targetRaw)||controller?.scheduledTime!==Number(targetRaw)||!Number.isSafeInteger(at)||
       at<Number(targetRaw)||at-Number(targetRaw)>=60000)return;
    const target=Number(targetRaw),binding=env.CAPABILITY_DB;
    try{
      const [claimed]=await run(binding,[{...claim,params:[...claim.params,target]}]);
      if(claimed.length!==1||claimed[0].state!=='running')return;
    }catch{return;} // uncertain claim never replayed
    let rowsVerified=0,digest=null,rollback=false,named=false,cleanup=false;
    try{
      await guarded(binding,target,FIXTURE.commands);
      const rows=await guarded(binding,target,FIXTURE.reads);
      if(!same(rows,FIXTURE.expected))throw Error('Canonical rows differ');
      const actual=hex(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(rows))));
      if(actual!==FIXTURE.expectedDigest||rows.length!==18)throw Error('Canonical digest differs');
      rowsVerified=18;digest=actual;
      // Constraint failure must roll back the preceding good statement too.
      let rejected=false;
      try{await guarded(binding,target,[
        statement("UPDATE ytmr_devices_v1 SET data=?1 WHERE id=?2",'{"mutated":true}','fixture-20261225'),
        statement('UPDATE ytmr_phone_layout_v1 SET lease_until=?1 WHERE room=?2','2026-12-24T24:01:02.123456Z','fixture-20261225')
      ]);}catch(e){rejected=/CHECK constraint failed.*lease_until|SQLITE_CONSTRAINT_CHECK/i.test(String(e?.message||''));}
      if(!rejected||!same(await guarded(binding,target,FIXTURE.reads),FIXTURE.expected))throw Error('Rollback not verified');
      rollback=true;
      await guarded(binding,target,FIXTURE.namedWrite);
      if(!validNamed(await guarded(binding,target,FIXTURE.namedRead)))throw Error('Named readback differs');
      await guarded(binding,target,FIXTURE.namedRevoke);
      const [revoked,removed]=await guarded(binding,target,[
        statement('SELECT COUNT(*) AS n FROM ytmr_devices_v1 WHERE id=?1',FIXTURE.namedExpected.id),
        statement('SELECT COUNT(*) AS n FROM ytmr_phone_layout_v1 WHERE room=?1',FIXTURE.namedExpected.room)
      ]);
      if(revoked[0]?.n!==0||removed[0]?.n!==0)throw Error('Named revoke failed');
      named=true;
      await guarded(binding,target,FIXTURE.deleteRows);
      const [empty]=await guarded(binding,target,[statement(`SELECT CASE WHEN ${FIXTURE.emptyGuard} THEN 1 ELSE 0 END AS empty`)]);
      if(empty[0]?.empty!==1)throw Error('Cleanup not verified');
      cleanup=true;
    }catch{/* Retain failing synthetic rows for diagnosis. Never continue/retry. */}
    try{
      const completed=clock(),success=rowsVerified===18&&digest===FIXTURE.expectedDigest&&rollback&&named&&cleanup;
      if(!Number.isSafeInteger(completed)||completed<target||completed-target>120000)return;
      const [updated]=await run(binding,[statement(`UPDATE app_capability_marker SET
        state=?1,completed_at=?2,rows_verified=?3,digest=?4,rollback_verified=?5,named_verified=?6,cleanup_verified=?7
        WHERE id=1 AND purpose=?8 AND target_minute=?9 AND state='running' AND completed_at IS NULL AND ${guardSQL}
        RETURNING state`,success?'verified':'blocked',completed,rowsVerified,digest,rollback?1:0,named?1:0,cleanup?1:0,FIXTURE.purpose,target)]);
      if(updated.length!==1||updated[0].state!==(success?'verified':'blocked'))return;
      // Independent primary readback, no retry or extra side effect.
      await run(binding,[statement('SELECT state,completed_at FROM app_capability_marker WHERE id=1 AND target_minute=?1',target)]);
    }catch{/* unconfirmed state stays durable, never replays */}
  }
  return {fetch:fixed404,scheduled};
}
export default createFixture();
