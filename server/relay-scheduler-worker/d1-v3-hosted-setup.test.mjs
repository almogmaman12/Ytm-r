import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';
import {buildHostedSetup,setupPath} from './d1-v3-hosted-setup.mjs';
test('fixed setup Worker rejects unsigned/extra/nonempty/replayed operations and builds all three exact synthetic schemas',async()=>{
  const plan=await prepareD1HostedRehearsal({namespace:'1'.repeat(64),generation:'2'.repeat(64)});
  const built=await buildHostedSetup(plan);
  const worker=(await import('data:text/javascript;base64,'+Buffer.from(built.source).toString('base64'))).default;
  const databases=Array.from({length:3},()=>new DatabaseSync(':memory:'));
  const meta={rows_read:1,rows_written:1,size_after:4096},key='3'.repeat(64),start=Date.now()-1000,end=start+300000;
  const bind=db=>({
    prepare(sql){const mk=(params=[])=>({sql,params,bind:(...p)=>mk(p),all:async()=>({success:true,results:db.prepare(sql).all(...params),meta})});return mk();},
    async batch(ops){db.exec('BEGIN');try{const result=ops.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params),meta}));db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
  });
  const env={D1_V3_HMAC_KEY:key,D1_V3_START_MS:String(start),D1_V3_END_MS:String(end),D1_V3_ENABLED:'1',D1_V3_AUDIENCE:plan.descriptor.worker,D1_V3_APP_DB:bind(databases[0]),D1_V3_CONTROL_DB:bind(databases[1]),D1_V3_AUTHORITY_DB:bind(databases[2])};
  const auth='Setup '+createHmac('sha256',Buffer.from(key,'hex')).update([plan.planDigest,plan.descriptor.setupDigest,setupPath,start,end].join('|')).digest('hex');
  const req=(headers={},body=null)=>new Request('https://test.invalid'+setupPath,{method:'POST',headers,body});
  try{
    assert.equal((await worker.fetch(req(),env)).status,404);
    assert.equal((await worker.fetch(req({authorization:auth},'x'),env)).status,404);
    databases[1].exec('CREATE TABLE unrelated(x)');
    assert.equal((await worker.fetch(req({authorization:auth}),env)).status,409);
    assert.equal(databases[0].prepare('SELECT count(*) c FROM sqlite_schema').get().c,0);
    databases[1].exec('DROP TABLE unrelated');
    const response=await worker.fetch(req({authorization:auth}),env);
    assert.equal(response.status,200);assert.equal((await response.json()).setupDigest,plan.descriptor.setupDigest);
    for(let i=0;i<3;i++)assert.ok(databases[i].prepare('SELECT count(*) c FROM sqlite_schema').get().c>0);
    assert.equal((await worker.fetch(req({authorization:auth}),env)).status,409);
  } finally { for(const db of databases)db.close(); }
});
