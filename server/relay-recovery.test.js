'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {recoveryState}=require('./relay-recovery');
const {router}=require('./cloud-router');
const fs=require('node:fs');
const vm=require('node:vm');

test('bounded retries distinguish transport liveness from database readiness and never disclose details',()=>{
  let now=1000;
  const r=recoveryState(()=>now);
  assert.equal(r.publicStatus(false).state,'starting');
  r.verifying();assert.equal(r.publicStatus(false).state,'verifying_authority');
  const failure={database:'uncertain',failure:{provider:'Neon',stage:'guard_open',code:'53000',secret:'not public'}};
  assert.equal(r.failed(failure,0),5000);
  assert.deepEqual(r.publicStatus(false,failure),{state:'resource_limited',retryAfterSeconds:5});
  assert.equal(r.publicStatus(false,failure,{provider:'Neon',exhausted:true}).state,'provider_quota');
  assert.equal(r.publicStatus(false,failure,{provider:'Supabase',exhausted:true}).state,'resource_limited');
  assert.equal(r.failed(failure,100),300000);
  now+=150000;assert.equal(r.publicStatus(false,failure).retryAfterSeconds,150);
  const quota={provider:'Neon',used:110.06,referenceLimit:100,resetAt:now+86400000};
  assert.equal(r.failed(failure,1,quota),300000,'verified pressure prevents a burst after restart');
  assert.equal(r.failed(failure,1,{...quota,resetAt:now+12000}),17000,'retry promptly after known reset instead of five minutes');
  assert.equal(r.failed(failure,1,{...quota,provider:'Supabase'}),10000,'unmatched quota cannot delay ordinary recovery');
  assert.equal(r.failed(failure,100,quota),1800000);assert.equal(r.publicStatus(false,failure,quota).state,'quota_pressure');
  r.ready();assert.equal(r.publicStatus(true,failure).state,'ready');
  assert.equal(r.publicStatus(false,failure).state,'resource_limited');
});

test('cold authority failure names actual failing provider, never elects an unverified peer, and recovers after guard access returns',async()=>{
  const state={source:'Supabase',epoch:7,ready:false,cursor:'10',digest:'a'.repeat(64),verifiedAt:123,tables:18,history:[]};
  const row={epoch:'7',revision:'11',phase:'active',digest:''};
  let blocked=true,exhausted=false,cas=0,attempts=0;const logs=[];
  const peer={init:async()=>{attempts++;if(blocked)throw Object.assign(Error('private provider diagnostic'),{code:'53000'});},transaction:async fn=>fn(async()=>[{epoch:'6',revision:'10',phase:'standby',digest:state.digest}])};
  const owner={init:async()=>{},transaction:async fn=>fn(async()=>[row])};
  const r=router({db:{Neon:peer,Supabase:owner},witness:{init:async()=>structuredClone(state),load:async()=>structuredClone(state),cas:async()=>{cas++;throw Error('unexpected election');}},stores:{neon:{providerExhausted:()=>exhausted}},log:(...v)=>logs.push(v.join(' '))});
  await assert.rejects(r.init(),{code:'53000'});
  assert.equal(r.uncertain(),true);assert.deepEqual(r.status().failure,{provider:'Neon',stage:'guard_open',code:'53000'});
  assert.equal(cas,0);assert(!logs.join(' ').includes('private provider diagnostic'));
  exhausted=true;await assert.rejects(r.init(),{code:'PROVIDER_QUOTA_EXHAUSTED'});assert.equal(attempts,1,'confirmed exhaustion avoids an unnecessary repeat connection');assert.equal(cas,0);
  blocked=false;exhausted=false;await r.init();assert.equal(r.uncertain(),false);assert.equal(r.status().failure,null);assert.equal(r.status().primary,'Supabase');assert.equal(cas,0);
});

test('phone status probe does not replace pending authenticated connection and renders bilingual resource error',async()=>{
  const code=fs.readFileSync(require('node:path').join(__dirname,'phone/js/connection.js'),'utf8').split('/* ---------- connection ---------- */')[0];
  const elements=new Map();let called=0,reconnects=0,next='resource_limited';
  const ctx=vm.createContext({Date,Number,Object,AbortController,setTimeout,clearTimeout,setInterval:()=>{},
    token:'fixture',needCode:false,phonePaused:false,ws:{readyState:0,phoneAuthed:false},navigator:{onLine:true},document:{hidden:false},phoneLocale:'he',retryTimer:null,retry:1000,
    $:id=>{if(!elements.has(id))elements.set(id,{classList:{add(){},remove(){}},style:{}});return elements.get(id);},
    fetch:async()=>{called++;return {ok:true,headers:{get:()=>'application/json'},json:async()=>({state:next,retryAfterSeconds:60})};},connect:()=>reconnects++});
  vm.runInContext(code,ctx);await vm.runInContext('probeAwake()',ctx);
  vm.runInContext('renderRelayRecovery()',ctx);assert.match(elements.get('wakeTitle').textContent,/מגבלת משאבים/);
  assert.equal(called,1);assert.equal(reconnects,0);
  next='ready';await vm.runInContext('probeAwake()',ctx);assert.equal(reconnects,0,'pending socket never replaced');
  ctx.ws.readyState=3;await vm.runInContext('probeAwake()',ctx);assert.equal(reconnects,1);
  ctx.ws.phoneAuthed=true;await vm.runInContext('probeAwake()',ctx);assert.equal(called,3,'authenticated client does not poll');
});

test('actual cold-start HTTP listener serves public shell while refusing protected requests and WebSocket upgrades',async t=>{
  const os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-recovery-'));
  const preload=path.join(dir,'fixture.cjs');
  const target=path.join(__dirname,'cloud-router.js');
  fs.writeFileSync(preload,`
    const mod=require(${JSON.stringify(target)});
    mod.createRouter=()=>{
      const observed={source:'Supabase',epoch:1530,ready:false,cursor:'3780',digest:'a'.repeat(64),verifiedAt:123,tables:18,history:[]};
      const r=mod.router({stores:{},
        witness:{init:async()=>structuredClone(observed),load:async()=>structuredClone(observed),
          cas:async()=>{console.log('FIXTURE PROTECTED QUERY');throw Error('Unexpected CAS');}},
        db:{Supabase:{init:async()=>{},transaction:async fn=>fn(async()=>[{epoch:'1530',revision:'3782',phase:'active',digest:''}])},
          Neon:{init:async()=>{console.log('FIXTURE DB INIT');await new Promise(r=>setTimeout(r,650));throw Object.assign(Error('synthetic hidden newer guard'),{code:'53000'});},
            transaction:async fn=>fn(async()=>[{epoch:'1531',revision:'3783',phase:'active',digest:''}])}}});
      const deny=async()=>{console.log('FIXTURE PROTECTED QUERY');throw Error('Protected query must not run');};
      return {...r,query:deny,batch:deny,named:()=>new Proxy({},{get:()=>deny})};
    };
    const http=require('node:http'),listen=http.Server.prototype.listen;
    http.Server.prototype.listen=function(...args){this.once('listening',()=>console.log('FIXTURE PORT',this.address().port));return listen.apply(this,args);};
  `);
  const proc=cp.spawn(process.execPath,['--require',preload,path.join(__dirname,'server.js')],{cwd:dir,
    env:{PATH:process.env.PATH||'',PORT:'0',ACCESS_CODE:'synthetic-test-only',PC_CODE:'synthetic-pc-only',DEVICES_FILE:path.join(dir,'devices.json'),CALENDAR_CACHE_FILE:path.join(dir,'calendar.json')},
    stdio:['ignore','pipe','pipe']});
  t.after(()=>{proc.kill();fs.rmSync(dir,{recursive:true,force:true});});
  let output='';
  const port=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('fixture not listening: '+output)),10000);
    proc.stdout.on('data',buf=>{output+=buf;const m=output.match(/FIXTURE PORT (\d+)/);if(m){clearTimeout(timeout);resolve(Number(m[1]));}});
    proc.stderr.on('data',buf=>{output+=buf;});
    proc.once('exit',code=>{clearTimeout(timeout);reject(Error('fixture exited '+code+': '+output));});
  });
  const get=p=>fetch('http://127.0.0.1:'+port+p);
  assert.equal((await get('/livez')).status,200);
  assert.equal((await get('/healthz')).status,503);
  assert.equal((await get('/')).status,200);
  assert.equal((await (await get('/relay-status.json')).json()).state,'idle');
  assert.equal((await get('/ai/v1/synthetic')).status,503);
  assert.equal((await get('/companion-backup/v1')).status,503);
  for(let i=0;i<3;i++)assert.equal((await get('/livez')).status,200);
  await new Promise(r=>setTimeout(r,30));
  assert.equal(output.split('Relay liveness request served; no database operation').length-1,1,'Repeated liveness requests are rate-limited to one coarse log');
  assert(!output.includes('FIXTURE DB INIT'),'liveness and static shell do not initialize database');
  const WebSocket=require('ws');
  await new Promise((resolve,reject)=>{
    const sock=new WebSocket('ws://127.0.0.1:'+port+'/ws?role=phone&token=synthetic-token-01234567890');
    sock.once('open',()=>{sock.close();reject(Error('unexpected authenticated upgrade'));});
    sock.once('error',e=>{try{assert.match(e.message,/503/);resolve();}catch(err){reject(err);}});
  });
  let report;
  for(let i=0;i<20;i++){
    report=await (await get('/relay-status.json')).json();
    if(report.state==='resource_limited')break;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.equal(report.state,'resource_limited');
  assert.deepEqual(Object.keys(report).sort(),['retryAfterSeconds','state']);
  assert.equal((await get('/healthz')).status,503);
  assert.equal((await get('/livez')).status,200);
  // A current direct owner and PC can separately authenticate the isolated
  // live playback capability, while legacy, guest and protected HTTP routes
  // still cannot access the database-dependent relay.
  const crypto=require('node:crypto'),sockets=[];
  t.after(()=>sockets.forEach(s=>s.terminate()));
  const token='synthetic-token-01234567890';
  async function connect(role,code){
    const sock=new WebSocket('ws://127.0.0.1:'+port+'/ws?role='+role+'&token='+token+(role==='phone'?'&recovery=1':''));
    const messages=[];sockets.push(sock);
    sock.on('message',raw=>{const m=JSON.parse(String(raw));messages.push(m);if(m.type==='challenge')sock.send(JSON.stringify({type:'auth',proof:crypto.createHmac('sha256',code).update(token+'|'+role+'|'+m.nonce).digest('hex')}));});
    return {sock,messages};
  }
  const pc=await connect('pc','synthetic-pc-only'),phone=await connect('phone','synthetic-test-only');
  const awaitMessage=async(c,pred)=>{for(let i=0;i<100;i++){const m=c.messages.find(pred);if(m)return m;await new Promise(r=>setTimeout(r,15));}throw Error('No protected playback message');};
  assert.equal((await awaitMessage(pc,m=>m.type==='authed')).degraded,true);
  assert.equal((await awaitMessage(phone,m=>m.type==='authed')).degraded,true);
  await awaitMessage(phone,m=>m.type==='pc_status'&&m.online);
  pc.sock.send(JSON.stringify({type:'state',state:{title:'fixture',playing:true}}));
  await awaitMessage(phone,m=>m.type==='state'&&m.state.title==='fixture');
  phone.sock.send(JSON.stringify({type:'cmd',cmd:'pause'}));await awaitMessage(pc,m=>m.type==='cmd'&&m.cmd==='pause');
  assert.equal((await get('/healthz')).status,503);
  assert.equal((await get('/ai/v1/synthetic')).status,503);
  assert.equal((await get('/companion-backup/v1')).status,503);
  assert(!output.includes('FIXTURE PROTECTED QUERY'),'real router failure cannot reach protected data or write CAS');
});

test('explicit administrative Turso v2 flag is independent of readiness and ordinary liveness',async t=>{
  const os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-v2-admin-http-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const preload=path.join(dir,'fixture.cjs');
  fs.writeFileSync(preload,`
    require(${JSON.stringify(path.join(__dirname,'cloud-router.js'))}).createRouter=()=>({
      init:async()=>{console.log('FIXTURE DB INIT');throw Error('must not run');},status:()=>({database:'uncertain'}),uncertain:()=>true,
      query:async()=>{throw Error('protected query');},named:()=>new Proxy({},{get:()=>async()=>{throw Error('protected operation');}})
    });
    require(${JSON.stringify(path.join(__dirname,'cloud-turso-v2-admin.js'))}).createTursoV2Admin=()=>({
      run:async()=>{console.log('FIXTURE V2 ADMIN');return {status:'blocked',eligible:false};},active:()=>false
    });
    const http=require('node:http'),listen=http.Server.prototype.listen;
    http.Server.prototype.listen=function(...args){this.once('listening',()=>console.log('FIXTURE PORT',this.address().port));return listen.apply(this,args);};
  `);
  for(const flag of ['0','1']){
    const proc=cp.spawn(process.execPath,['--require',preload,path.join(__dirname,'server.js')],{cwd:dir,
      env:{PATH:process.env.PATH||'',PORT:'0',ACCESS_CODE:'synthetic-test-only',PC_CODE:'synthetic-pc-only',CLOUD_TURSO_SYNTHETIC_V2_TEST:flag,DEVICES_FILE:path.join(dir,'devices.json'),CALENDAR_CACHE_FILE:path.join(dir,'calendar.json')},stdio:['ignore','pipe','pipe']});
    t.after(()=>proc.kill());
    let output='';
    const port=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('fixture not listening: '+output)),10000);
      proc.stdout.on('data',buf=>{output+=buf;const m=output.match(/FIXTURE PORT (\d+)/);if(m){clearTimeout(timeout);resolve(Number(m[1]));}});
      proc.stderr.on('data',buf=>{output+=buf;});
      proc.once('exit',code=>{clearTimeout(timeout);reject(Error('fixture exited '+code));});
    });
    for(let i=0;i<3;i++)assert.equal((await fetch('http://127.0.0.1:'+port+'/livez')).status,200);
    assert.equal((await fetch('http://127.0.0.1:'+port+'/healthz')).status,503);
    await new Promise(r=>setTimeout(r,30));
    assert.equal(output.split('FIXTURE V2 ADMIN').length-1,flag==='1'?1:0);
    assert(!output.includes('FIXTURE DB INIT'),'opt-in admin and liveness do not run production database initialization');
    proc.kill();
  }
});

test('identical reachable witness/owner observations cannot exclude a newer hidden peer after correlated restoration',async()=>{
  const observed={source:'Supabase',epoch:1530,ready:false,cursor:'3780',digest:'a'.repeat(64),verifiedAt:123,tables:18,history:[]};
  const owner={epoch:'1530',revision:'3782',phase:'active',digest:''};
  function world(newer){
    let hidden=true,cas=0,sourceReads=0,peerReads=0;const logs=[];
    const peer={init:async()=>{if(hidden)throw Object.assign(Error('resource unavailable'),{code:'53000'});},transaction:async fn=>fn(async sql=>{
      assert.match(sql,/SELECT epoch::text/);peerReads++;
      return [newer?{epoch:'1531',revision:'3783',phase:'active',digest:''}:{epoch:'1529',revision:'3780',phase:'frozen',digest:observed.digest}];
    })};
    const supabase={init:async()=>{},transaction:async fn=>fn(async sql=>{assert.match(sql,/SELECT epoch::text/);sourceReads++;return [structuredClone(owner)];})};
    const r=router({db:{Neon:peer,Supabase:supabase},witness:{init:async()=>structuredClone(observed),load:async()=>structuredClone(observed),cas:async()=>{cas++;throw Error('unexpected ownership mutation');}},stores:{},now:()=>1000,log:(...v)=>logs.push(v.join(' '))});
    return {r,reveal:()=>{hidden=false;},counts:()=>({cas,sourceReads,peerReads}),logs};
  }
  const h1=world(false),h2=world(true);
  for(const w of [h1,h2]){
    await assert.rejects(w.r.init(),{code:'53000'});
    assert.deepEqual(w.r.status().failure,{provider:'Neon',stage:'guard_open',code:'53000'});
    assert(w.r.uncertain());
    // A direct internal helper must also refuse before the cold proof, even
    // if a future caller accidentally bypasses the HTTP readiness gate.
    await assert.rejects(w.r.query('SELECT 1'),/Cold authority proof required/);
    await assert.rejects(w.r.batch([{sql:'SELECT 1',params:[]}]),/Cold authority proof required/);
    await w.r.tick(true);
    assert.deepEqual(w.counts(),{cas:0,sourceReads:0,peerReads:0});
  }
  assert.deepEqual(h1.r.status(),h2.r.status());assert.deepEqual(h1.logs,h2.logs);
  h1.reveal();await h1.r.init();assert.equal(h1.r.uncertain(),false);assert.equal(h1.r.status().primary,'Supabase');assert.equal(h1.counts().cas,0);
  h2.reveal();await assert.rejects(h2.r.init(),/Conflicting database fence/);assert(h2.r.uncertain());assert.equal(h2.counts().cas,0);assert.equal(h2.counts().sourceReads,0);
  await assert.rejects(h2.r.query('SELECT 1'),/Cold authority proof required/);
});

test('cold guard rejects malformed legacy epochs, revisions, phases or digest before trusting a fenced peer',async()=>{
  const {guard}=require('./cloud-postgres');
  const valid={epoch:'7',revision:'11',phase:'standby',digest:'a'.repeat(64)};
  assert.deepEqual(await guard(async()=>[valid]),{...valid,epoch:7});
  for(const patch of [{epoch:'NaN'},{epoch:'9007199254740993'},{revision:'1e3'},{revision:'-1'},{revision:'9223372036854775808'},{phase:'retired_unknown'},{digest:'broken'},{digest:''}]){
    await assert.rejects(guard(async()=>[{...valid,...patch}]),/Conflicting database fence/);
  }
  await assert.rejects(guard(async()=>[valid,valid]),/Conflicting database fence/);
  assert.equal((await guard(async()=>[{epoch:'0',revision:'0',phase:'standby',digest:''}])).epoch,0);
  const seen={source:'Supabase',epoch:8,ready:false,cursor:'11',digest:valid.digest,verifiedAt:123,tables:18,history:[]};
  for(const peerRow of [{...valid,phase:'copying'},{...valid,epoch:'8',phase:'frozen'}]){
    let sourceCalls=0;
    const r=router({db:{Neon:{init:async()=>{},transaction:async fn=>fn(async()=>[peerRow])},
      Supabase:{init:async()=>{},transaction:async()=>{sourceCalls++;throw Error('unexpected source query');}}},
      witness:{init:async()=>seen,load:async()=>seen,cas:async()=>assert.fail('unexpected CAS')},stores:{},log:()=>{}});
    await assert.rejects(r.init(),/Conflicting database fence/);assert.equal(sourceCalls,0);
    await assert.rejects(r.query('SELECT 1'),/Cold authority proof required/);
  }
});

test('warm checkpoint never overwrites an unexpectedly copying or same-generation frozen standby',async()=>{
  const prior={source:'Supabase',epoch:8,ready:false,cursor:'11',digest:'a'.repeat(64),verifiedAt:123,tables:18,history:[]};
  for(const corrupted of [{epoch:'7',revision:'11',phase:'copying',digest:prior.digest},{epoch:'8',revision:'11',phase:'frozen',digest:prior.digest}]){
    let target={epoch:'7',revision:'11',phase:'standby',digest:prior.digest},writes=0,cas=0;
    const endpoint=row=>({init:async()=>{},transaction:async fn=>fn(async sql=>{
      if(!/^SELECT epoch::text/.test(sql)){writes++;throw Error('unexpected mutation');}
      return [row()];
    })});
    const r=router({db:{Neon:endpoint(()=>target),Supabase:endpoint(()=>({epoch:'8',revision:'12',phase:'active',digest:''}))},
      witness:{init:async()=>structuredClone(prior),load:async()=>structuredClone(prior),cas:async()=>{cas++;throw Error('unexpected CAS');}},
      stores:{},now:()=>100000,log:()=>{}});
    await r.init();target=corrupted;
    await r.tick(true);assert(r.uncertain());assert.equal(writes,0);assert.equal(cas,0);
  }
});

test('SIGTERM during cold initialization cannot publish readiness or start background work',async t=>{
  const os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-stopping-'));
  const preload=path.join(dir,'fixture.cjs');
  const target=path.join(__dirname,'cloud-router.js');
  fs.writeFileSync(preload,`
    require(${JSON.stringify(target)}).createRouter=()=>{
      const denied=async()=>{console.log('FIXTURE UNEXPECTED STARTUP WORK');throw Error('must not enter');};
      return {init:async()=>{console.log('FIXTURE INIT START');await new Promise(r=>setTimeout(r,200));console.log('FIXTURE INIT COMPLETED');},
        uncertain:()=>true,status:()=>({database:'uncertain',health:{},replication:{ready:false,reason:'verification_failed'}}),
        query:denied,named:()=>new Proxy({},{get:()=>denied}),start:()=>console.log('FIXTURE UNEXPECTED BACKGROUND'),stopBackground:()=>console.log('FIXTURE BACKGROUND STOPPED')};
    };
    const http=require('node:http'),listen=http.Server.prototype.listen,close=http.Server.prototype.close;
    http.Server.prototype.listen=function(...args){this.once('listening',()=>console.log('FIXTURE PORT',this.address().port));return listen.apply(this,args);};
    // Hold the local close acknowledgement long enough for admitted init to
    // finish, rather than depending on process.exit winning a scheduling race.
    http.Server.prototype.close=function(callback){return close.call(this,(...args)=>setTimeout(()=>callback?.(...args),400));};
  `);
  const proc=cp.spawn(process.execPath,['--require',preload,path.join(__dirname,'server.js')],{cwd:dir,
    env:{PATH:process.env.PATH||'',PORT:'0',ACCESS_CODE:'synthetic-test-only',PC_CODE:'synthetic-pc-only',
      DEVICES_FILE:path.join(dir,'devices.json'),CALENDAR_CACHE_FILE:path.join(dir,'calendar.json')},stdio:['ignore','pipe','pipe']});
  t.after(()=>{proc.kill();fs.rmSync(dir,{recursive:true,force:true});});
  let output='';proc.stdout.on('data',v=>output+=v);proc.stderr.on('data',v=>output+=v);
  const awaitOutput=async regex=>{for(let i=0;i<200;i++){const m=output.match(regex);if(m)return m;await new Promise(r=>setTimeout(r,10));}throw Error('fixture log missing: '+output);};
  const port=Number((await awaitOutput(/FIXTURE PORT (\d+)/))[1]);
  assert.equal((await fetch('http://127.0.0.1:'+port+'/ai/v1/'+'a'.repeat(43))).status,503);
  await awaitOutput(/FIXTURE INIT START/);
  const exited=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('fixture shutdown timed out: '+output)),10000);
    proc.once('exit',(code,signal)=>{clearTimeout(timeout);resolve({code,signal});});});
  proc.kill('SIGTERM');
  assert.deepEqual(await exited,{code:0,signal:null});
  assert.match(output,/FIXTURE BACKGROUND STOPPED/);
  assert.match(output,/FIXTURE INIT COMPLETED/);
  assert.doesNotMatch(output,/FIXTURE UNEXPECTED|System Center 2\.0 ready/);
});

test('actual startup retries lost authority before readiness and skips uncertain shutdown writes',async t=>{
  const os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-retry-ready-'));
  const preload=path.join(dir,'fixture.cjs');
  fs.writeFileSync(preload,`
    let uncertain=true,attempt=0;
    require(${JSON.stringify(path.join(__dirname,'cloud-router.js'))}).createRouter=()=>({
      init:async()=>{attempt++;uncertain=false;console.log('FIXTURE BOOT',attempt);},
      uncertain:()=>uncertain,status:()=>({database:uncertain?'uncertain':'verified'}),
      query:async()=>{throw Error('unexpected SQL');},named:()=>new Proxy({},{get:()=>async()=>{throw Error('unexpected operation');}}),
      start:()=>{console.log('FIXTURE ROUTER START',attempt);setTimeout(()=>{uncertain=true;console.log('FIXTURE WARM AUTHORITY LOST');},1500);},stopBackground:()=>{}
    });
    require(${JSON.stringify(path.join(__dirname,'cloud-manager.js'))}).createManager=()=>({
      layout:{},prepare:async()=>{},start:()=>console.log('FIXTURE MANAGER START',attempt),
      stopBackground:()=>{},recoveryQuota:()=>null,refreshRecovery:async()=>{},recoveryMeasurements:()=>({})
    });
    const binding=require(${JSON.stringify(path.join(__dirname,'cloud-service-binding.js'))});
    const app=binding.createApplicationServices,telemetry=binding.createTelemetryServices;
    binding.createApplicationServices=(...args)=>{
      const result=app(...args);
      for(const kind of ['activity','listening'])result[kind].flush=async()=>{console.log('FIXTURE SHUTDOWN FLUSH',kind);return true;};
      return result;
    };
    binding.createTelemetryServices=(...args)=>{
      const result=telemetry(...args);
      result.system.stop=async()=>{console.log('FIXTURE SHUTDOWN FLUSH system');};
      result.ops.flush=async()=>{console.log('FIXTURE SHUTDOWN FLUSH ops');return true;};
      return result;
    };
    require(${JSON.stringify(path.join(__dirname,'relay-service-startup.js'))}).initializeLegacyRelayServices=async()=>{
      if(attempt===1){uncertain=true;console.log('FIXTURE AUTHORITY LOST');}
    };
    const http=require('node:http'),listen=http.Server.prototype.listen;
    http.Server.prototype.listen=function(...args){this.once('listening',()=>console.log('FIXTURE PORT',this.address().port));return listen.apply(this,args);};
  `);
  const proc=cp.spawn(process.execPath,['--require',preload,path.join(__dirname,'server.js')],{cwd:dir,
    env:{PATH:process.env.PATH||'',PORT:'0',ACCESS_CODE:'synthetic-test-only',PC_CODE:'synthetic-pc-only',DEVICES_FILE:path.join(dir,'devices.json'),CALENDAR_CACHE_FILE:path.join(dir,'calendar.json')},
    stdio:['ignore','pipe','pipe']});
  t.after(()=>{proc.kill();fs.rmSync(dir,{recursive:true,force:true});});
  let output='';proc.stdout.on('data',v=>output+=v);proc.stderr.on('data',v=>output+=v);
  const waitFor=async re=>{for(let i=0;i<900;i++){const m=output.match(re);if(m)return m;await new Promise(r=>setTimeout(r,10));}throw Error('fixture log missing: '+output);};
  const port=Number((await waitFor(/FIXTURE PORT (\d+)/))[1]),get=p=>fetch('http://127.0.0.1:'+port+p);
  assert.equal((await get('/ai/v1/'+'a'.repeat(43))).status,503);
  await waitFor(/Cloud startup blocked/);
  assert.equal((await get('/healthz')).status,503);
  assert.doesNotMatch(output,/FIXTURE (ROUTER|MANAGER) START 1|System Center 2\.0 ready/);
  await waitFor(/FIXTURE ROUTER START 2/);
  assert.equal((await get('/healthz')).status,200);
  assert.match(output,/FIXTURE MANAGER START 2/);
  assert.equal(output.match(/FIXTURE BOOT /g).length,2);
  await waitFor(/FIXTURE WARM AUTHORITY LOST/);
  assert.equal((await get('/healthz')).status,503);
  const exited=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture shutdown timed out')),10000);
    proc.once('exit',(code,signal)=>{clearTimeout(timer);resolve({code,signal});});});
  proc.kill('SIGTERM');
  assert.deepEqual(await exited,{code:0,signal:null});
  assert.doesNotMatch(output,/FIXTURE SHUTDOWN FLUSH/);
});

// In-process fake provider callbacks only. A response/close handshake is
// not equivalent to settlement of a previously admitted asynchronous write.
for(const releaseDuringDrain of [true,false])test('actual SIGTERM '+(releaseDuringDrain?'drains detached data and socket callbacks before flush':'bounds unsettled callbacks without claiming settlement'),async t=>{
  const os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-shutdown-drain-'));
  const preload=path.join(dir,'fixture.cjs'),gate=path.join(dir,'release-fixture'),code='synthetic-test-only',token='synthetic-token-01234567890';
  fs.writeFileSync(preload,`
    const fs=require('node:fs'),gate=${JSON.stringify(gate)};
    const hold=async kind=>{console.log('FIXTURE '+kind+' STARTED');while(!fs.existsSync(gate))await new Promise(r=>setTimeout(r,10));console.log('FIXTURE '+kind+' FINISHED');};
    const deny=async()=>{throw Error('Unexpected fixture SQL');};
    require(${JSON.stringify(path.join(__dirname,'cloud-router.js'))}).createRouter=()=>({
      init:async()=>{},uncertain:()=>false,status:()=>({database:'verified'}),query:deny,named:()=>new Proxy({},{get:()=>deny}),start:()=>{},stopBackground:()=>{}
    });
    require(${JSON.stringify(path.join(__dirname,'cloud-manager.js'))}).createManager=()=>({
      layout:{load:async()=>{await hold('MESSAGE');return {layout:null};}},prepare:async()=>{},start:()=>{},stopBackground:()=>{},recoveryQuota:()=>null
    });
    const binding=require(${JSON.stringify(path.join(__dirname,'cloud-service-binding.js'))});
    const app=binding.createApplicationServices,telemetry=binding.createTelemetryServices;
    binding.createApplicationServices=(...args)=>{
      const result=app(...args);
      result.aiShares.handle=async(req,res)=>{res.writeHead(200,{'Content-Type':'text/plain'});res.end('synthetic');await hold('DATA');};
      result.activity.flush=async()=>{console.log('FIXTURE FINAL FLUSH');return true;};
      result.listening.flush=async()=>true;return result;
    };
    binding.createTelemetryServices=(...args)=>{
      const result=telemetry(...args);result.system.stop=async()=>{};result.ops.flush=async()=>true;return result;
    };
    require(${JSON.stringify(path.join(__dirname,'relay-service-startup.js'))}).initializeLegacyRelayServices=async()=>{};
    const http=require('node:http'),listen=http.Server.prototype.listen;
    http.Server.prototype.listen=function(...args){this.once('listening',()=>console.log('FIXTURE PORT',this.address().port));return listen.apply(this,args);};
  `);
  const proc=cp.spawn(process.execPath,['--require',preload,path.join(__dirname,'server.js')],{cwd:dir,
    env:{PATH:process.env.PATH||'',PORT:'0',ACCESS_CODE:code,PC_CODE:'synthetic-pc-only',DEVICES_FILE:path.join(dir,'devices.json'),CALENDAR_CACHE_FILE:path.join(dir,'calendar.json')},
    stdio:['ignore','pipe','pipe']});
  t.after(()=>{proc.kill();fs.rmSync(dir,{recursive:true,force:true});});
  let output='';proc.stdout.on('data',v=>output+=v);proc.stderr.on('data',v=>output+=v);
  const waitFor=async re=>{for(let i=0;i<500;i++){const m=output.match(re);if(m)return m;await new Promise(r=>setTimeout(r,10));}throw Error('fixture log missing: '+output);};
  const port=Number((await waitFor(/FIXTURE PORT (\d+)/))[1]),url='http://127.0.0.1:'+port+'/ai/v1/'+'a'.repeat(43);
  assert.equal((await fetch(url,{headers:{Connection:'close'}})).status,503);
  await waitFor(/System Center 2\.0 ready/);
  const response=await fetch(url,{headers:{Connection:'close'}});assert.equal(await response.text(),'synthetic');
  await waitFor(/FIXTURE DATA STARTED/);
  const ws=new (require('ws'))('ws://127.0.0.1:'+port+'/ws?role=phone&token='+token);
  t.after(()=>ws.terminate());
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('fixture auth timed out')),5000);
    ws.once('error',e=>{clearTimeout(timer);reject(e);});
    ws.on('message',data=>{
      const msg=JSON.parse(data);if(msg.type==='challenge')ws.send(JSON.stringify({type:'auth',proof:crypto.createHmac('sha256',code).update(token+'|phone|'+msg.nonce).digest('hex')}));
      if(msg.type==='authed'){clearTimeout(timer);resolve();}
    });
  });
  ws.send(JSON.stringify({type:'cmd',cmd:'phone_layout',value:{request:'fixture',action:'load'}}));
  await waitFor(/FIXTURE MESSAGE STARTED/);
  const exited=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture shutdown timed out: '+output)),10000);
    proc.once('exit',(code,signal)=>{clearTimeout(timer);resolve({code,signal});});});
  proc.kill('SIGTERM');
  const observed=JSON.parse((await waitFor(/Relay shutdown observed: (\{[^\n]+\})/))[1]);
  assert.equal(observed.pending.dataHttp,1);assert.equal(observed.pending.socketMessage,1);
  if(releaseDuringDrain)fs.writeFileSync(gate,'release');
  assert.deepEqual(await exited,{code:0,signal:null});
  const drained=JSON.parse((await waitFor(/Relay shutdown handler drain: (\{[^\n]+\})/))[1]);
  assert.equal(drained.settled,releaseDuringDrain);
  assert.match(output,/FIXTURE FINAL FLUSH/);
  if(releaseDuringDrain){
    assert.deepEqual(drained.pending,{connection:0,socketMessage:0,dataHttp:0});
    for(const kind of ['DATA','MESSAGE'])assert(output.indexOf('FIXTURE '+kind+' FINISHED')<output.indexOf('FIXTURE FINAL FLUSH')&&output.indexOf('FIXTURE '+kind+' FINISHED')>=0);
  }else{
    assert.equal(drained.pending.dataHttp,1);assert.equal(drained.pending.socketMessage,1);
    assert.doesNotMatch(output,/FIXTURE (DATA|MESSAGE) FINISHED/);
  }
  assert.doesNotMatch(JSON.stringify({observed,drained}),/synthetic|fixture|token|request/);
});

test('startup demand expiry is monotonic, requires demand, and does not renew from liveness',()=>{
 const {createRecoveryDemand}=require('./relay-recovery');let elapsed=0;const demand=createRecoveryDemand(()=>elapsed);
 assert.equal(demand.active(),false,'cold liveness cannot authorize startup');demand.note();assert.equal(demand.active(),true);elapsed=900000;assert.equal(demand.active(),true,'same existing 15-minute boundary');elapsed=900001;assert.equal(demand.active(),false,'no requests renewed genuine demand');demand.note();assert.equal(demand.active(),true,'genuine activity resumes recovery');elapsed=899999;assert.equal(demand.active(),false,'invalid monotonic rollback fails closed');elapsed=NaN;assert.equal(demand.active(),false,'invalid clock fails closed');demand.note();elapsed=1000000;assert.equal(demand.active(),false,'invalid note cannot grant future demand');
 const source=fs.readFileSync(__dirname+'/server.js','utf8');assert.equal((source.match(/recoveryDemand\.note\(\)/g)||[]).length,1);assert.match(source,/requestInitialization=\(\)=>\{\s*if\(shuttingDown\|\|databaseReady\)return;\s*recoveryDemand\.note\(\);/);assert.match(source,/if\(!recoveryDemand\.active\(\)\)\{startup\.idle\(\);return;\}/);const publicLiveness=source.slice(source.indexOf("if (pathname === '/livez')"),source.indexOf("if (pathname === '/relay-status.json')"));assert(!/requestInitialization|recoveryDemand/.test(publicLiveness));
});
