import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import worker,{WakeFixture,memoryFixtureStore,grantPayload,possessionPayload,controlPayload} from './wake-channel-fixture.mjs';
const key=()=>{const k=generateKeyPairSync('ed25519');return {...k,raw:k.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')};};
const signed=(k,p)=>sign(null,p,k.privateKey).toString('hex');
const id=n=>n.toString(16).padStart(32,'0');
function scenario(){
  let now=Date.parse('2027-01-01T00:00:00Z'),n=99;
  const relay=key(),device=key(),foreign=key(),store=memoryFixtureStore(),scope=id(1),otherScope=id(2),instance=id(3);
  const fresh=(s=scope)=>new WakeFixture({scope:s,relayPublicKey:relay.raw,store,clock:()=>now,nonce:()=>id(++n)});
  const grant=(extra={})=>({scope,instance,role:'native',publicKey:device.raw,issuedAt:now,expiresAt:now+3600_000,grantId:id(10),generation:1,...extra});
  const notice=(extra={})=>({scope,action:'wake',instance,role:'native',nonce:id(++n),issuedAt:now,expiresAt:now+60_000,generation:1,...extra});
  const issue=(f,g)=>f.challenge(g,signed(relay,grantPayload(g)));
  const send=(f,c)=>f.control(c,signed(relay,controlPayload(c)));
  async function join(f,g,sink){
    const c=await issue(f,g);assert.equal(c.status,'challenge');
    return f.attach(c.challenge,signed(device,possessionPayload(g,c.challenge)),sink);
  }
  return {relay,device,foreign,scope,otherScope,instance,store,fresh,grant,notice,issue,send,join,advance:ms=>{now+=ms;}};
}
test('fixture default route fails closed for every method/path',async()=>{
  for(const path of ['/','/wake','/internal/schedule','/ws'])for(const method of ['GET','POST']){
    assert.equal((await worker.fetch(new Request('https://fixture.invalid'+path,{method}))).status,404);
  }
});
test('no commands, scoped signed grant plus independent proof required and challenge single-use',async()=>{
  const s=scenario(),f=s.fresh(),g=s.grant(),seen=[];
  assert.equal((await f.challenge(g,signed(s.foreign,grantPayload(g)))).status,'denied');
  for(const invalid of [{...g,role:'guest'},{...g,roomToken:'synthetic'},{...g,scope:s.otherScope}]){
    assert.equal((await s.issue(f,invalid)).status,'denied');
  }
  const c=await s.issue(f,g);
  assert.equal((await f.attach(c.challenge,signed(s.foreign,possessionPayload(g,c.challenge)),n=>seen.push(n))).status,'denied');
  assert.equal((await f.attach(c.challenge,signed(s.device,possessionPayload(g,c.challenge)),n=>seen.push(n))).status,'denied');
  assert.equal((await s.join(f,g,n=>seen.push(n))).status,'attached');
  const w=s.notice();
  assert.equal((await f.control({...w,command:'play'},signed(s.relay,controlPayload(w)))).status,'denied');
  assert.equal((await f.control(w,signed(s.foreign,controlPayload(w)))).status,'denied');
  assert.equal((await s.send(f,w)).status,'notice_sent');
  assert.deepEqual(seen,[{kind:'reconnect',nonce:w.nonce,generation:1,expiresAt:w.expiresAt}]);
  assert.equal((await s.send(f,w)).status,'replay');
});
test('tenant and namespace isolated despite same store and instance ID',async()=>{
  const s=scenario(),a=s.fresh(),b=s.fresh(s.otherScope),seen=[];
  assert.equal((await s.join(a,s.grant(),()=>seen.push('a'))).status,'attached');
  assert.equal((await s.join(b,s.grant({scope:s.otherScope}),()=>seen.push('b'))).status,'attached');
  assert.equal((await s.send(b,s.notice())).status,'denied');
  assert.equal((await s.send(a,s.notice({scope:s.otherScope}))).status,'denied');
  assert.equal((await s.send(b,s.notice({scope:s.otherScope}))).status,'notice_sent');
  assert.deepEqual(seen,['b']);
  assert.equal((await s.send(a,s.notice({role:'agent'}))).status,'denied');
  assert.equal((await s.send(a,s.notice({generation:2}))).status,'denied');
  assert.deepEqual(seen,['b']);
});
test('durable replay, revocation, replacement and expiration survive synthetic restart',async()=>{
  const s=scenario(),f=s.fresh(),g=s.grant(),seen=[];
  await s.join(f,g,()=>seen.push('old'));
  const w=s.notice();assert.equal((await s.send(f,w)).status,'notice_sent');
  const f2=s.fresh();assert.equal((await s.send(f2,w)).status,'replay');
  const offline=s.notice();assert.equal((await s.send(f2,offline)).status,'offline');
  await s.join(f2,g,()=>seen.push('rejoined'));assert.equal((await s.send(f2,offline)).status,'replay');
  const revoke=s.notice({action:'revoke'});assert.equal((await s.send(f2,revoke)).status,'revoked');
  const f3=s.fresh();assert.equal((await s.join(f3,g,()=>seen.push('bad'))).status,'denied');
  assert.equal((await s.send(f3,s.notice())).status,'denied');
  const g2=s.grant({grantId:id(11),generation:2});assert.equal((await s.join(f3,g2,()=>seen.push('new'))).status,'attached');
  assert.equal((await s.send(f3,s.notice({generation:1}))).status,'denied');
  assert.equal((await s.send(f3,s.notice({generation:2}))).status,'notice_sent');
  s.advance(3600_001);
  assert.equal((await s.send(f3,s.notice({generation:2}))).status,'expired');
  assert.deepEqual(seen,['old','new']);
});
test('expired challenge, future/oversized grants, stale notices and bounded no replay on unavailable store',async()=>{
  const s=scenario(),f=s.fresh(),g=s.grant();
  const c=await s.issue(f,g);s.advance(30_001);
  assert.equal((await f.attach(c.challenge,signed(s.device,possessionPayload(g,c.challenge)),()=>{})).status,'denied');
  assert.equal((await s.issue(f,s.grant({expiresAt:g.issuedAt+48*3600_000}))).status,'denied');
  assert.equal((await s.issue(f,s.grant({issuedAt:g.issuedAt+99_999}))).status,'denied');
  const notices=[];await s.join(f,s.grant(),v=>notices.push(v));
  const w=s.notice();s.store.fail();
  assert.equal((await s.send(f,w)).status,'unavailable');assert.deepEqual(notices,[]);
  s.store.recover();s.advance(60_001);
  assert.equal((await s.send(f,w)).status,'denied');assert.deepEqual(notices,[]);
  const next=s.notice();assert.equal((await s.send(f,next)).status,'notice_sent');
  assert.equal(notices.length,1);
});
test('delivery ambiguity and concurrent duplicate accepted notice never queues or retries',async()=>{
  const s=scenario(),f=s.fresh();let attempts=0;
  await s.join(f,s.grant(),()=>{attempts++;throw Error('simulated lost acknowledgement');});
  const w=s.notice();
  const statuses=(await Promise.all([s.send(f,w),s.send(f,w)])).map(x=>x.status).sort();
  assert.deepEqual(statuses,['delivery_unknown','replay']);assert.equal(attempts,1);
  const f2=s.fresh();await s.join(f2,s.grant(),()=>{attempts++;});
  assert.equal((await s.send(f2,w)).status,'replay');assert.equal(attempts,1);
});
test('real isolated SQLite transaction adapter retains revocation and dedup across database close/reopen',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {tmpdir}=await import('node:os');
  const dir=await mkdtemp(join(tmpdir(),'wake-fixture-'));let db;
  const s=scenario();
  const open=()=>{
    db=new DatabaseSync(join(dir,'fixture.sqlite'));
    db.exec('CREATE TABLE IF NOT EXISTS fixture(scope TEXT PRIMARY KEY, state TEXT NOT NULL)');
    return {async transact(scope,fn){
      db.exec('BEGIN IMMEDIATE');
      try{
        const row=db.prepare('SELECT state FROM fixture WHERE scope=?').get(scope);
        const state=row?JSON.parse(row.state):{leases:{},seen:{}};
        const r=fn(state);
        db.prepare('INSERT INTO fixture(scope,state) VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET state=excluded.state').run(scope,JSON.stringify(state));
        db.exec('COMMIT');return r;
      }catch(e){db.exec('ROLLBACK');throw e;}
    }};
  };
  let n=1000;const make=store=>new WakeFixture({scope:s.scope,relayPublicKey:s.relay.raw,store,clock:()=>s.grant().issuedAt,nonce:()=>id(++n)});
  try{
    let w=make(open());const grant=s.grant(),notice=s.notice();let calls=0;
    assert.equal((await s.join(w,grant,()=>calls++)).status,'attached');
    assert.equal((await s.send(w,notice)).status,'notice_sent');
    db.close();w=make(open());
    assert.equal((await s.send(w,notice)).status,'replay');
    assert.equal((await s.send(w,s.notice({action:'revoke'}))).status,'revoked');
    db.close();w=make(open());
    assert.equal((await s.join(w,grant,()=>calls++)).status,'denied');
    assert.equal((await s.send(w,s.notice())).status,'denied');
    assert.equal(calls,1);
  }finally{try{db?.close();}catch{}await rm(dir,{recursive:true,force:true});}
});
