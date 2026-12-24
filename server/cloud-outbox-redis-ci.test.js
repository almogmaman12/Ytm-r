'use strict';
// This integration suite is part of the existing Linux phone/relay CI job.
// It needs no live Redis credentials, paid service, or change to the signed
// workflow. A disposable official Redis container is loopback-only and
// removed afterwards. Never launch it on an ordinary user's PC.
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const integration=join(__dirname,'cloud-outbox-redis.integration.test.js');
function runTests(port){
  const r=spawnSync(process.execPath,['--test',integration],{
    stdio:'inherit',env:{...process.env,YTM_TEST_REDIS_PORT:String(port)},timeout:120000
  });
  if(r.error)throw r.error;
  assert.equal(r.status,0,'Redis Lua integration failed');
}
if(process.env.YTM_TEST_REDIS_PORT){
  runTests(process.env.YTM_TEST_REDIS_PORT);
}else if(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_WORKFLOW==='Phone and relay tests'&&process.platform==='linux'){
  const name='ytmr-redis-fixture-'+randomUUID();
  const docker=(args,timeout=15000)=>spawnSync('docker',args,{encoding:'utf8',timeout,maxBuffer:1024*1024});
  let started=false;
  try{
    const launch=docker(['run','--rm','-d','--name',name,'-p','127.0.0.1::6379','redis:7-alpine','redis-server','--save','','--appendonly','no'],120000);
    if(launch.error||launch.status!==0)throw Error('Required isolated Redis CI container could not start');
    started=true;
    const binding=docker(['port',name,'6379/tcp']);
    const port=/^127\.0\.0\.1:(\d+)\s*$/.exec(binding.stdout||'')?.[1];
    assert(port,'Redis fixture must bind only to a loopback port');
    let ready=false;
    for(let i=0;i<20&&!ready;i++){
      const probe=docker(['exec',name,'redis-cli','ping'],2000);
      ready=probe.status===0&&probe.stdout.trim()==='PONG';
      if(!ready)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);
    }
    assert(ready,'Redis CI fixture did not become ready');
    runTests(port);
  }finally{
    if(started){
      const removed=docker(['rm','-f',name]);
      assert.equal(removed.status,0,'Failed to remove the isolated Redis CI container');
    }
  }
}else{
  console.log('Redis Lua integration runs in the existing isolated Linux Phone and relay tests workflow (or an explicitly supplied local fixture port).');
}
