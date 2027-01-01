'use strict';
// Explicit integration target: isolated CI Redis 7 service on loopback only.
// Do not run with production credentials or a forwarded live endpoint.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const net=require('node:net');
const {randomUUID}=require('node:crypto');
const {INIT_EXPLICIT_ONLY,SCRIPT}=require('./cloud-outbox-redis');
const {ARCHIVE_PROBE_CLEAN}=require('./cloud-outbox-redis-probe');
const port=Number(process.env.YTM_TEST_REDIS_PORT);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Set YTM_TEST_REDIS_PORT to an isolated local Redis service');
function command(...args){
  return new Promise((resolve,reject)=>{
    const socket=net.connect({host:'127.0.0.1',port});
    let buffer=Buffer.alloc(0);
    function fail(e){socket.destroy();reject(e);}
    socket.setTimeout(5000,()=>fail(Error('Redis test timeout')));
    socket.on('error',fail);
    socket.on('end',()=>fail(Error('Redis test ended before a reply')));
    socket.once('connect',()=>socket.write(Buffer.concat([Buffer.from('*'+args.length+'\r\n'),...args.flatMap(arg=>{
      const value=Buffer.from(String(arg));return [Buffer.from('$'+value.length+'\r\n'),value,Buffer.from('\r\n')];
    })])));
    socket.on('data',chunk=>{
      buffer=Buffer.concat([buffer,chunk]);if(buffer.length>16384)return fail(Error('Unexpected reply size'));
      const end=buffer.indexOf('\r\n');if(end<0)return;
      const type=String.fromCharCode(buffer[0]),value=buffer.subarray(1,end).toString();
      if(type==='-')return fail(Error(value));
      let result;
      if(type===':')result=Number(value);
      else if(type==='+')result=value;
      else if(type==='$'){
        const n=Number(value);
        if(n===-1)result=null;
        else{if(!Number.isSafeInteger(n)||n<0||n>8192)return fail(Error('Invalid bulk reply'));
          if(buffer.length<end+2+n+2)return;
          result=buffer.subarray(end+2,end+2+n).toString();}
      }else return fail(Error('Unexpected Redis response'));
      socket.destroy();resolve(result);
    });
  });
}
const expiresAt=Date.now()+3600000;
const operation=()=>({id:randomUUID(),expiresAt,ciphertext:'synthetic payload',status:'queued'});
async function fixture(t){
  const key='ytmr:test:outbox:'+randomUUID();
  const exec=(action,id,...args)=>command('EVAL',SCRIPT,1,key,action,id,...args);
  t.after(()=>command('DEL',key));
  assert.equal(await command('EVAL',INIT_EXPLICIT_ONLY,1,key),1);
  return {key,exec,put:(op,capacity=128)=>exec('put',op.id,JSON.stringify(op),capacity),
    get:async op=>JSON.parse(await exec('get',op.id)),
    claim:op=>exec('claim',op.id,op.ciphertext,expiresAt-1),
    settle:(op,status)=>exec('settle',op.id,op.ciphertext,status)};
}
test('Lua atomic insert and claim, terminal retention, no reset on missing state',async t=>{
  const f=await fixture(t),op=operation();
  const writes=await Promise.all(Array.from({length:16},()=>f.put(op)));
  assert.equal(writes.filter(v=>v==='inserted').length,1);
  assert.equal(writes.filter(v=>v==='existing').length,15);
  const claims=await Promise.all(Array.from({length:16},()=>f.claim(op)));
  assert.equal(claims.filter(v=>v===1).length,1);
  assert.equal((await f.get(op)).status,'dispatching');
  assert.equal(await f.exec('settle',op.id,'wrong payload','applied'),0);
  assert.equal(await f.settle(op,'uncertain'),1);
  assert.equal(await f.claim(op),0);
  assert.equal(await f.settle(op,'applied'),1);
  assert.equal(await f.settle(op,'applied'),0);
  assert.equal((await f.get(op)).status,'applied');
  assert.equal(await command('HGET',f.key,'active'),'0');
  assert.equal(await command('PTTL',f.key),-1);
  await assert.rejects(command('EVAL',INIT_EXPLICIT_ONLY,1,f.key),/already exists/);
  await command('DEL',f.key);
  await assert.rejects(f.put(op),/queue unavailable/);
  assert.equal(await command('EXISTS',f.key),0);
});
test('Lua bounds unresolved records independently of successful history and safely prunes old successes',async t=>{
  const f=await fixture(t);
  const unresolved=operation();
  assert.equal(await f.put(unresolved,2),'inserted');
  assert.equal(await f.claim(unresolved),1);
  assert.equal(await f.settle(unresolved,'conflict'),1);
  let first,last;
  for(let i=0;i<130;i++){
    const op=operation();first??=op;last=op;
    assert.equal(await f.put(op,2),'inserted');
    assert.equal(await f.claim(op),1);
    assert.equal(await f.settle(op,'applied'),1);
  }
  assert.equal(await f.get(first),null);
  assert.equal((await f.get(last)).status,'applied');
  assert.equal((await f.get(unresolved)).status,'conflict');
  assert.equal(await command('HGET',f.key,'active'),'1');
  assert.equal(await command('HGET',f.key,'completed'),'130');
  assert.equal(await command('HLEN',f.key),3+1+128*2);
  const pending=operation();assert.equal(await f.put(pending,2),'inserted');
  assert.equal(await f.put(operation(),2),'full');
  assert.equal(await f.exec('claim',pending.id,pending.ciphertext,expiresAt),0);
  assert.equal((await f.get(pending)).status,'queued');
  assert.equal(await command('PTTL',f.key),-1);
});
test('Lua checks corruption and rejects unauthorized state transitions',async t=>{
  const f=await fixture(t),op=operation();
  assert.equal(await f.put(op),'inserted');
  assert.equal(await f.settle(op,'applied'),0);
  await command('HSET',f.key,'active','bad');
  await assert.rejects(f.put(operation()),/queue corrupt/);
  assert.equal(await command('HGET',f.key,'active'),'bad');
});

test('Lua invariant validation and terminal acknowledgment free only resolved capacity',async t=>{
  const f=await fixture(t),a=operation(),b=operation();
  assert.equal(await f.put(a,1),'inserted');
  assert.equal(await f.exec('ack',a.id,a.ciphertext,'conflict'),0);
  assert.equal(await f.put(b,1),'full');
  assert.equal(await f.claim(a),1);
  assert.equal(await f.settle(a,'uncertain'),1);
  assert.equal(await f.exec('ack',a.id,a.ciphertext,'uncertain'),0);
  assert.equal(await f.settle(a,'conflict'),1);
  assert.equal(await f.exec('ack',a.id,'wrong','conflict'),0);
  assert.equal(await f.exec('ack',a.id,a.ciphertext,'conflict'),1);
  assert.equal(await f.get(a),null);
  assert.equal(await f.put(b,1),'inserted');
  await command('HSET',f.key,'active','0.5');
  await assert.rejects(f.put(operation()),/queue corrupt/);
  await command('HSET',f.key,'active','1','completed','1');
  await assert.rejects(f.put(operation()),/queue corrupt/);
});

test('actual Lua archive probe cleanup compares exact value and bounded positive TTL',async t=>{
  // Only the disposable loopback Redis fixture. No provider persistence claim.
  const key='ytmr:test:archive-probe:'+randomUUID(),value='synthetic-only:'+randomUUID();
  t.after(()=>command('DEL',key));
  const clean=()=>command('EVAL',ARCHIVE_PROBE_CLEAN,1,key,value);
  assert.equal(await clean(),0);
  assert.equal(await command('SET',key,'different','PX',300000), 'OK');
  assert.equal(await clean(),0);assert.equal(await command('GET',key),'different');
  assert.equal(await command('SET',key,value),'OK');
  assert.equal(await clean(),0);assert.equal(await command('PTTL',key),-1);
  assert.equal(await command('SET',key,value,'PX',600000),'OK');
  assert.equal(await clean(),0);assert.equal(await command('GET',key),value);
  assert.equal(await command('SET',key,value,'PX',300000),'OK');
  assert.equal(await clean(),1);assert.equal(await command('EXISTS',key),0);
  assert.equal(await clean(),0);
});
