// Runs the real Workerd SQLite DO storage against the signed wake protocol.
// The internal test harness has no public route or hosted resource.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import defaultWorker from './wake-channel-do-fixture.mjs';
import {grantPayload,possessionPayload,controlPayload} from './wake-channel-fixture.mjs';

const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const BASE=1800000000000,hex=n=>n.toString(16).padStart(32,'0');
const key=()=>{const k=generateKeyPairSync('ed25519');return {...k,raw:k.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')};};
const signature=(k,p)=>sign(null,p,k.privateKey).toString('hex');
const entry=`import {createWakeFixtureSqlStore} from './wake-channel-do-fixture.mjs';
import {WakeFixture} from './wake-channel-fixture.mjs';
export class LocalWakeHarness {
  constructor(ctx,env){
    this.ctx=ctx;this.now=${BASE};this.notices=[];
    this.store=createWakeFixtureSqlStore(ctx,{scope:env.WAKE_SCOPE,relayPublicKey:env.WAKE_RELAY_PUBLIC,clock:()=>this.now});
    this.fixture=new WakeFixture({scope:env.WAKE_SCOPE,relayPublicKey:env.WAKE_RELAY_PUBLIC,store:this.store,clock:()=>this.now});
  }
  async fetch(req){
    const u=new URL(req.url);
    if(req.method!=='POST'||u.search)return new Response(null,{status:404});
    const p=u.pathname;const b=await req.json();
    // These test-only controls live in this ephemeral harness string, not in
    // the adapter or any deployed Worker. No network or actual socket.
    if(p==='/fixture-init')return new Response(null,{status:this.store.initializeFixture()?201:409});
    if(p==='/fixture-clock'){this.now=b.at;return new Response(null,{status:204});}
    if(p==='/fixture-challenge')return Response.json(await this.fixture.challenge(b.grant,b.signature));
    if(p==='/fixture-attach')return Response.json(await this.fixture.attach(b.challenge,b.proof,n=>{this.notices.push(n);if(b.lostNotice===true)throw Error('synthetic delivery ambiguity');}));
    if(p==='/fixture-control')return Response.json(await this.fixture.control(b.control,b.signature));
    if(p==='/fixture-notices')return Response.json(this.notices);
    if(p==='/fixture-corrupt'){
      this.ctx.storage.sql.exec("UPDATE wake_fixture_state SET raw='invalid' WHERE id=1");
      return new Response(null,{status:204});
    }
    if(p==='/fixture-drop-state'){
      this.ctx.storage.sql.exec("DELETE FROM wake_fixture_state");
      return new Response(null,{status:204});
    }
    if(p==='/fixture-trigger'){
      this.ctx.storage.sql.exec("CREATE TRIGGER wake_unexpected AFTER UPDATE ON wake_fixture_state BEGIN DELETE FROM wake_fixture_marker; END");
      return new Response(null,{status:204});
    }
    return new Response(null,{status:404});
  }
}
export default {fetch(){return new Response(null,{status:404});}};`;

test('actual local Workerd SQLite DO persists wake lease, replay and revocation, fails closed on invalid state',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ytmr-wake-do-')),relay=key(),device=key(),foreign=key();
  const scope=hex(1),instance=hex(2);let now=BASE,n=100,mf,stub;
  const start=(relayPublic=relay.raw)=>new Miniflare(convertV4MiniflareOptions({
    name:'ytmr-wake-store-local-fixture',modulesRoot:server,
    modules:[{type:'ESModule',path:join(here,'wake-local-entry.mjs'),contents:entry},
      {type:'ESModule',path:join(here,'wake-channel-do-fixture.mjs')},
      {type:'ESModule',path:join(here,'wake-channel-fixture.mjs')}],
    compatibilityDate:'2026-12-25',durableObjects:{WAKE:{className:'LocalWakeHarness',useSQLite:true}},
    resourcePersistencePath:dir,bindings:{WAKE_SCOPE:scope,WAKE_RELAY_PUBLIC:relayPublic},telemetry:{enabled:false}
  }));
  async function bind(){const ns=await mf.getDurableObjectNamespace('WAKE');stub=ns.get(ns.idFromName('fixed-local-wake-object'));return ns;}
  const call=(path,b={},target=stub)=>target.fetch('https://fixture.invalid'+path,{method:'POST',body:JSON.stringify(b),headers:{'Content-Type':'application/json'}});
  const json=async(path,b={},target=stub)=>{const r=await call(path,b,target);assert.equal(r.status,200);return r.json();};
  const grant=(extra={})=>({scope,instance,role:'native',publicKey:device.raw,issuedAt:now,expiresAt:now+3600000,grantId:hex(10),generation:1,...extra});
  const control=(extra={})=>({scope,instance,action:'wake',role:'native',nonce:hex(++n),issuedAt:now,expiresAt:now+60000,generation:1,...extra});
  const challenge=async(g,signer=relay,target=stub)=>json('/fixture-challenge',{grant:g,signature:signature(signer,grantPayload(g))},target);
  const attach=async(g,{signer=device,challengeId,lostNotice=false,target=stub}={})=>{
    const c=challengeId|| (await challenge(g,relay,target)).challenge;assert(c);
    return json('/fixture-attach',{challenge:c,proof:signature(signer,possessionPayload(g,c)),lostNotice},target);
  };
  const send=(c,signer=relay,target=stub)=>json('/fixture-control',{control:c,signature:signature(signer,controlPayload(c))},target);
  async function setClock(at,target=stub){now=at;assert.equal((await call('/fixture-clock',{at},target)).status,204);}
  async function restart(relayPublic=relay.raw){await mf.dispose();mf=start(relayPublic);await bind();await setClock(now);}
  try{
    mf=start();await bind();
    // Even fixture routes are inaccessible via the default Worker, regardless of method.
    for(const path of ['/','/fixture-init','/fixture-challenge','/fixture-control','/ws']){
      assert.equal((await defaultWorker.fetch(new Request('https://fixture.invalid'+path))).status,404);
      assert.equal((await mf.dispatchFetch('https://fixture.invalid'+path,{method:'POST',body:'{}'})).status,404);
    }
    const g=grant();
    assert.equal((await attach(g)).status,'unavailable','missing schema must not self-initialize');
    assert.equal((await call('/fixture-init')).status,201);
    assert.equal((await call('/fixture-init')).status,409,'bootstrap cannot overwrite existing records');
    assert.equal((await challenge(g,foreign)).status,'denied');
    assert.equal((await challenge({...g,scope:hex(99)})).status,'denied');
    const wrong=await challenge(g);
    assert.equal((await attach(g,{challengeId:wrong.challenge,signer:foreign})).status,'denied');
    assert.equal((await attach(g,{challengeId:wrong.challenge})).status,'denied','challenge consumed on failure');
    assert.equal((await attach(g)).status,'attached');
    const w=control();
    const simultaneous=await Promise.all([send(w),send(w)]);
    assert.deepEqual(simultaneous.map(r=>r.status).sort(),['notice_sent','replay']);
    assert.deepEqual(await json('/fixture-notices'),[{kind:'reconnect',nonce:w.nonce,generation:1,expiresAt:w.expiresAt}]);
    assert.equal((await send({...control(),command:'launch'})).status,'denied');
    assert.equal((await send(control(),foreign)).status,'denied');

    // Real Workerd disposal/recreation: leases/replay state persist, sinks don't.
    await restart();
    assert.equal((await send(w)).status,'replay');
    const offline=control();assert.equal((await send(offline)).status,'offline');
    assert.deepEqual(await json('/fixture-notices'),[],'no replay or queued command on restart');
    assert.equal((await attach(g,{lostNotice:true})).status,'attached');
    assert.equal((await send(offline)).status,'replay');
    const lost=control();assert.equal((await send(lost)).status,'delivery_unknown');
    assert.equal((await send(lost)).status,'replay');
    assert.equal((await json('/fixture-notices')).length,1);
    const revoke=control({action:'revoke'});assert.equal((await send(revoke)).status,'revoked');
    await restart();
    assert.equal((await attach(g)).status,'denied','revoked old grant remains revoked after actual restart');
    assert.equal((await send(control())).status,'denied');
    assert.equal((await send(revoke)).status,'replay');

    // Swapping the bound relay key cannot reinitialize or mutate the old state.
    await restart(foreign.raw);
    const foreignGrant={...grant(),grantId:hex(11),generation:2};
    const fc=await challenge(foreignGrant,foreign);
    assert.equal(fc.status,'challenge');
    assert.equal((await attach(foreignGrant,{challengeId:fc.challenge})).status,'unavailable');
    assert.equal((await call('/fixture-init')).status,409);
    await restart();
    assert.equal((await attach(g)).status,'denied');
    const g2=grant({grantId:hex(12),generation:2});
    assert.equal((await attach(g2)).status,'attached');
    assert.equal((await send(control({generation:1}))).status,'denied');
    assert.equal((await send(control({generation:2}))).status,'notice_sent');

    // Independent test object is not provisioned by a read or a request to it.
    // Use a fresh namespace handle after restart, not a stale transport.
    const freshNS=await mf.getDurableObjectNamespace('WAKE'),otherFresh=freshNS.get(freshNS.idFromName('different-local-object'));
    assert.equal((await attach(g2,{target:otherFresh})).status,'unavailable');
    assert.equal((await send(control({scope:hex(89),generation:2}))).status,'denied');

    // Actual runtime challenge expires before attach, and old notices cannot
    // be re-used after expiry even when the store later prunes replay rows.
    const expiringChallenge=await challenge(g2);
    await setClock(BASE+30001);
    assert.equal((await attach(g2,{challengeId:expiringChallenge.challenge})).status,'denied');
    // Persisted clock cannot roll back to revive older grants/nonces.
    await setClock(BASE+120000);
    assert.equal((await send(w)).status,'denied');
    assert.equal((await send(control({generation:2}))).status,'notice_sent');
    await restart();await setClock(BASE+1000);
    assert.equal((await send(control({generation:2}))).status,'unavailable');
    await setClock(BASE+3600001);
    assert.equal((await send(control({generation:2}))).status,'expired');
    assert.equal((await challenge(g2)).status,'denied');

    // A corrupt state, missing row, or unexpected trigger cannot initialize
    // a new authority record or deliver a notice.
    const faultNS=await mf.getDurableObjectNamespace('WAKE');
    for(const [fault,name] of [['/fixture-corrupt','corrupt-object'],['/fixture-drop-state','missing-row-object'],['/fixture-trigger','trigger-object']]){
      const t=faultNS.get(faultNS.idFromName(name));
      await setClock(now,t);assert.equal((await call('/fixture-init',{},t)).status,201);
      const candidate=grant({grantId:hex(++n),generation:3});
      assert.equal((await attach(candidate,{target:t})).status,'attached');
      assert.equal((await call(fault,{},t)).status,204);
      assert.equal((await send(control({generation:3}),relay,t)).status,'unavailable');
      assert.deepEqual(await json('/fixture-notices',{},t),[]);
      assert.equal((await call('/fixture-init',{},t)).status,409);
    }
  }finally{await mf?.dispose();await rm(dir,{recursive:true,force:true});}
});
