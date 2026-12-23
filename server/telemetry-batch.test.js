'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createSystem}=require('./system-center');
const {createOps}=require('./system-ops');

test('Telemetry flushes batch related writes and replay a lost acknowledgement safely',async()=>{
  const db=new PGlite();
  let now=Date.parse('2026-12-23T12:00Z'),calls=0,dropAck=false;
  const query=async(sql,args)=>{
    calls++;
    const result=await db.query(sql,args);
    if(dropAck){
      dropAck=false;
      throw Error('Connection closed after commit');
    }
    return result.rows;
  };
  const options={now:()=>now,warn:()=>{}};
  const system=createSystem(query,options),ops=createOps(query,options);
  try{
    await system.init();
    await ops.init();
    now+=1800000;
    system.transition('room','pc',true);
    system.observe(true);
    await system.query('SELECT 1');
    calls=0;
    dropAck=true;
    assert.equal(await system.flush(),false);
    assert.equal(await system.flush(),true);
    assert.equal(await system.flush(),true);
    assert.equal(calls,2);
    assert.equal((await query("SELECT count(*)::int AS n FROM ytmr_connections_v1 WHERE kind='pc_connected'"))[0].n,1);
    assert.equal(Number((await query('SELECT calls FROM ytmr_usage_v1'))[0].calls),1);
    assert.equal(Number((await query('SELECT observed_ms FROM ytmr_relay_sessions_v1'))[0].observed_ms),now);

    ops.emit('room','document_changed');
    ops.sample('room','pc',43);
    ops.measure('SELECT * FROM ytmr_calendar_v1',12,true);
    calls=0;
    dropAck=true;
    assert.equal(await ops.flush(),false);
    ops.measure('SELECT * FROM ytmr_calendar_v1',15,false);
    assert.equal(await ops.flush(),true);
    assert.equal(await ops.flush(),true);
    assert.equal(calls,2);
    assert.equal((await query("SELECT count(*)::int AS n FROM ytmr_ops_events_v1 WHERE kind='document_changed'"))[0].n,1);
    assert.equal((await query('SELECT ms FROM ytmr_ops_latency_v1'))[0].ms,43);
    const [counts]=await query('SELECT calls,errors,ms FROM ytmr_ops_metrics_v1');
    assert.deepEqual([counts.calls,counts.errors,counts.ms].map(Number),[2,1,27]);

    now+=31*86400000;
    calls=0;
    assert.equal(await system.flush(),true);
    assert.equal(await ops.flush(),true);
    assert.equal(calls,2);
    for(const table of ['ytmr_connections_v1','ytmr_relay_sessions_v1','ytmr_usage_v1','ytmr_ops_events_v1','ytmr_ops_latency_v1','ytmr_ops_metrics_v1']){
      assert.equal((await query('SELECT count(*)::int AS n FROM '+table))[0].n,0);
    }
  }finally{await db.close();}
});
