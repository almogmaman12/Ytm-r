// Local Workerd SQLite storage adapter for WakeFixture. Not imported by the
// deployed Worker; no public route, network transport, or application binding.
const HEX=/^[a-f0-9]{32}$/,KEY=/^[a-f0-9]{64}$/;
const MAX_LEASES=16,MAX_NONCES=64,MAX_RAW_BYTES=16384;
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const safeTime=x=>Number.isSafeInteger(x)&&x>=0;
const scopeOK=x=>typeof x==='string'&&HEX.test(x);
const keyOK=x=>typeof x==='string'&&KEY.test(x);
const roleOK=x=>x==='native'||x==='agent';
const encode=new TextEncoder();
const DDL={
  wake_fixture_marker:'CREATE TABLE wake_fixture_marker(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL,relay_key TEXT NOT NULL,object_id TEXT NOT NULL,last_at INTEGER NOT NULL)',
  wake_fixture_state:'CREATE TABLE wake_fixture_state(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)'
};
function validateState(state){
  if(!exact(state,['leases','seen'])||!state.leases||typeof state.leases!=='object'||Array.isArray(state.leases)||
      !state.seen||typeof state.seen!=='object'||Array.isArray(state.seen))throw Error('fixture state invalid');
  const leases=Object.entries(state.leases),seen=Object.entries(state.seen);
  if(leases.length>MAX_LEASES||seen.length>MAX_NONCES)throw Error('fixture capacity');
  for(const [id,lease] of leases){
    if(!scopeOK(id)||!exact(lease,['role','generation','grantId','publicKey','expiresAt','revoked'])||
      !roleOK(lease.role)||!safeTime(lease.generation)||lease.generation===0||!scopeOK(lease.grantId)||
      !keyOK(lease.publicKey)||!safeTime(lease.expiresAt)||typeof lease.revoked!=='boolean')throw Error('fixture lease invalid');
  }
  for(const [nonce,expiry] of seen)if(!scopeOK(nonce)||!safeTime(expiry))throw Error('fixture nonce invalid');
  const raw=JSON.stringify(state);
  if(encode.encode(raw).length>MAX_RAW_BYTES)throw Error('fixture state limit');
  return raw;
}
function parseState(raw){
  if(typeof raw!=='string'||encode.encode(raw).length>MAX_RAW_BYTES)throw Error('fixture state limit');
  const parsed=JSON.parse(raw);
  if(validateState(parsed)!==raw)throw Error('fixture state noncanonical');
  return parsed;
}

/**
 * Adapter must run inside the same isolated SQLite DO as WakeFixture so the
 * callback is synchronous and the lease/replay mutation commits atomically.
 * Explicit synthetic bootstrap only; missing/wrong/corrupt state fails closed.
 * A marker binds this test object to one scope and one pinned relay public key.
 * This is not a production ownership authority or durable socket transport.
 */
export function createWakeFixtureSqlStore(ctx,{scope,relayPublicKey,clock=Date.now}={}){
  const objectId=ctx?.id?.toString(),storage=ctx?.storage,sql=storage?.sql;
  if(!scopeOK(scope)||!keyOK(relayPublicKey)||!keyOK(objectId)||!sql||typeof storage.transactionSync!=='function'||typeof clock!=='function')throw Error('fixture binding invalid');
  function checkedNow(){const at=clock();if(!safeTime(at))throw Error('fixture clock invalid');return at;}
  function verifySchema(){
    const schema=sql.exec("SELECT name,type,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name LIMIT 3").toArray();
    if(schema.length!==2||schema.some(x=>x.type!=='table'||x.tbl_name!==x.name||!Object.hasOwn(DDL,x.name)||x.sql!==DDL[x.name]))throw Error('fixture schema invalid');
  }
  function initializeFixture(){
    return storage.transactionSync(()=>{
      if(sql.exec("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").toArray().length)return false;
      for(const ddl of Object.values(DDL))sql.exec(ddl);
      sql.exec('INSERT INTO wake_fixture_marker VALUES(1,?,?,?,?)',scope,relayPublicKey,objectId,checkedNow());
      sql.exec('INSERT INTO wake_fixture_state VALUES(1,?)',validateState({leases:{},seen:{}}));
      return true;
    });
  }
  async function transact(requestScope,mutate){
    if(requestScope!==scope||typeof mutate!=='function')throw Error('fixture scope invalid');
    return storage.transactionSync(()=>{
      verifySchema();
      const markers=sql.exec('SELECT * FROM wake_fixture_marker LIMIT 2').toArray(),states=sql.exec('SELECT * FROM wake_fixture_state LIMIT 2').toArray();
      const m=markers[0],row=states[0],at=checkedNow();
      if(markers.length!==1||states.length!==1||m.id!==1||row.id!==1||
        m.scope!==scope||m.relay_key!==relayPublicKey||m.object_id!==objectId||
        !safeTime(m.last_at)||at<m.last_at)throw Error('fixture identity or clock invalid');
      const state=parseState(row.raw);
      const outcome=mutate(state);
      if(outcome&&typeof outcome.then==='function')throw Error('fixture callback must be synchronous');
      const raw=validateState(state);
      if(raw!==row.raw){
        const changed=sql.exec('UPDATE wake_fixture_state SET raw=? WHERE id=1 AND raw=? RETURNING id',raw,row.raw).toArray();
        if(changed.length!==1||changed[0].id!==1)throw Error('fixture compare-and-swap');
      }
      const touched=sql.exec('UPDATE wake_fixture_marker SET last_at=? WHERE id=1 AND last_at=? RETURNING id',at,m.last_at).toArray();
      if(touched.length!==1||touched[0].id!==1)throw Error('fixture marker update');
      return outcome;
    });
  }
  return Object.freeze({initializeFixture,transact});
}
export default {fetch(){return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});}};
