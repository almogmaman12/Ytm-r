// Separate disposable hosted executable. The only accepted input is a fixed
// phase ordinal + predecessor proof under the compiled plan's HMAC domain.
// Never expose arbitrary named arguments or SQL, never enable production.
import {sqliteV3Fixture} from './cloud-sqlite-v3-fixture.mjs';
import {d1V3ControlFixtureDDL,d1V3IsolatedPrimitives as p} from './cloud-d1-v3-fixture-worker.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const PATH='/v2/isolated-d1-fixed-first',KIND='isolated-d1-fixed-first-v2';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const steps=Object.freeze([
  {id:'inspect-standby',names:[]},{id:'verify-seal',names:[]},{id:'activate',names:[]},{id:'verify-active',names:[]},
  {id:'devices-a',names:['importDevices','listDevices']},{id:'devices-b',names:['insertDevice','readHostDevices']},
  {id:'freeze',names:[]},{id:'inspect-frozen',names:[]}
].map(x=>Object.freeze({...x,names:Object.freeze(x.names)})));
const CAP=Object.freeze({requests:8,nativeUnits:256,perRequest:32,spacingMs:9000,requestTimeoutMs:10000,marginMs:15000});
const IDENTITY="CREATE TABLE v3_fixture_group_state (id INTEGER PRIMARY KEY CHECK(id=1),plan TEXT NOT NULL,next INTEGER NOT NULL,predecessor TEXT NOT NULL,pending TEXT,last_at INTEGER NOT NULL)";
export const firstHostedControlDDL=Object.freeze([...d1V3ControlFixtureDDL,IDENTITY]);
const controlShape=p.schemaGuard(firstHostedControlDDL);
const zero='0'.repeat(64);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ensure=x=>{if(!x)throw p.invalid()};
export const firstHostedGroupPath=PATH;
export const firstHostedGroupSteps=steps;
export const firstHostedGroupCaps=CAP;
export function createFirstHostedPlan({namespace,generation,claim,startAt,endAt,reviewDigest}={}){
  ensure(p.hex(namespace)&&p.hex(generation)&&namespace!==generation&&p.claim(claim,namespace)&&p.hex(reviewDigest)&&reviewDigest!==zero);
  // Explicit complete worst-case bound: every request may consume its entire
  // 10-second native budget, plus inter-request spacing and 15s tail reserve.
  // Setup, provider metadata, authorization and external authority activation
  // are not covered by this bound and must be independently time-budgeted.
  const minimumMs=CAP.requests*CAP.requestTimeoutMs+(CAP.requests-1)*CAP.spacingMs+CAP.marginMs;
  ensure(Number.isSafeInteger(startAt)&&Number.isSafeInteger(endAt)&&String(startAt).length===13&&String(endAt).length===13&&endAt-startAt>=minimumMs&&endAt-startAt<=p.limits.MAX_WINDOW);
  const body={kind:KIND,productionEligible:false,namespace,generation,claim,reviewDigest,startAt,endAt,caps:CAP,minimumMs,
    phases:steps};
  return Object.freeze({...body,planDigest:hash(body)});
}
export function firstHostedGroupSetup(plan){
  ensure(equal(plan,createFirstHostedPlan(plan)));
  return [...firstHostedControlDDL.map(sql=>p.op(sql)),p.op('INSERT INTO v3_fixture_control_identity VALUES(1,?,?,?)',['ytmr-d1-v3-control-fixture',plan.namespace,plan.generation]),
    p.op('INSERT INTO v3_fixture_group_state VALUES(1,?,0,?,NULL,0)',[plan.planDigest,zero])];
}
function devices(plan){
  const a={id:'a'.repeat(16),hash:hash(['first-hosted-device-a',plan.generation]),token:'synthetic-first-a-'+plan.generation.slice(0,24),created:1,lastSeen:2,name:'first',paused:false,calendar:false,profile:'viewer'};
  return [a,{...a,id:'b'.repeat(16),hash:hash(['first-hosted-device-b',plan.generation]),token:'synthetic-first-b-'+plan.generation.slice(0,24),name:'second'}];
}
async function execute(adapter,plan,ordinal){
  const c=plan.claim,[one,two]=devices(plan);
  switch(ordinal){
    case 0: ensure((await adapter.inspect()).phase==='standby');break;
    case 1: ensure(await adapter.verifySeal(c.priorEpoch,c.checkpoint));break;
    case 2: ensure(await adapter.activate(c));break;
    case 3: ensure(await adapter.verifyActiveSchema(c));break;
    case 4:
      ensure(await adapter.invoke(c,'importDevices',[[one]])===undefined);
      assert.deepStrictEqual(await adapter.invoke(c,'listDevices',[]),[one]);break;
    case 5:
      ensure(await adapter.invoke(c,'insertDevice',[two])===true);
      assert.deepStrictEqual((await adapter.invoke(c,'readHostDevices',[])).map(x=>JSON.parse(x.data)),[one,two]);break;
    case 6: ensure(await adapter.freeze(c));break;
    case 7: {
      const result=await adapter.inspect();
      ensure(result.phase==='frozen'&&result.epoch===c.epoch&&BigInt(result.revision)>BigInt(c.checkpoint.revision));break;
    }
    default:throw p.invalid();
  }
}
export function createFirstHostedGroupWorker(rawPlan){
  // Scope and exact preauthorized phase order compiled into reviewed artifact;
  // all mutable input is cloned once. The runtime cannot choose a plan.
  const plan=createFirstHostedPlan(structuredClone(rawPlan));
  ensure(equal(plan,rawPlan));
  return {async fetch(req,env){
    const started=Date.now(),mono=performance.now();let c,a,x;
    try{
      const u=new URL(req.url);
      if(u.protocol!=='https:'||u.pathname!==PATH||u.search||req.method!=='POST'||env?.D1_V3_FIXED_GROUP_PLAN!==plan.planDigest||env?.D1_V3_JOURNAL_ENABLED==='1')return p.reply(404,{error:'Not found'});
      c=p.config(env,started);
      if(!c||c.namespace!==plan.namespace||c.generation!==plan.generation||c.start!==plan.startAt||c.end!==plan.endAt)return p.reply(404,{error:'Not found'});
      if(req.headers.get('content-type')!=='application/json'||req.headers.has('content-encoding'))return p.reply(415,{error:'Invalid request'});
      a=await p.authenticate(req,c,Date.now(),PATH);if(!a)return p.reply(401,{error:'Unauthorized'});
      x=a.body;
      if(!p.exact(x,['version','op','planDigest','ordinal','predecessor'])||x.version!==2||x.op!=='fixedGroup'||x.planDigest!==plan.planDigest||!Number.isInteger(x.ordinal)||x.ordinal<0||x.ordinal>=steps.length||!p.hex(x.predecessor))return p.reply(400,{error:'Invalid operation'});
    }catch{return p.reply(400,{error:'Invalid request'});}
    try{
      const runs=p.requestBatches(c,Date.now,started,mono,{isolatedControlShape:controlShape}),at=runs.time();
      if(Math.abs(at-a.stamp)>p.limits.MAX_SKEW||at+CAP.requestTimeoutMs+CAP.marginMs>plan.endAt)return p.reply(401,{error:'Expired scope'});
      // Single native admission transaction: durable unique nonce + exact
      // chain position/pending CAS. No retry or advancement after uncertainty.
      const [admission,nonce]=await runs.control([
        p.op("UPDATE v3_fixture_group_state SET pending=?,last_at=? WHERE id=1 AND plan=? AND next=? AND predecessor=? AND pending IS NULL AND (last_at=0 OR last_at<=?) AND NOT EXISTS(SELECT 1 FROM v3_fixture_requests WHERE nonce=?) AND (SELECT COUNT(*) FROM v3_fixture_requests)<8 RETURNING next",[a.nonce,at,plan.planDigest,x.ordinal,x.predecessor,at-CAP.spacingMs,a.nonce]),
        p.op("INSERT INTO v3_fixture_requests(nonce,accepted) SELECT ?,? WHERE changes()=1 RETURNING nonce",[a.nonce,at])
      ]);
      if(admission.length!==1||admission[0].next!==x.ordinal||nonce.length!==1||nonce[0].nonce!==a.nonce)return p.reply(409,{error:'Phase not admitted',productionEligible:false});
      await runs.app([p.op('SELECT 1 AS ok')]);await runs.authority([p.op('SELECT 1 AS ok')]);
      const adapter=sqliteV3Fixture({namespace:c.namespace,provider:'Cloudflare D1',runAtomic:runs.app,readAuthority:async()=>p.parseAuthority(await p.readAuthorityRaw(runs.authority),c.namespace),fixtureGeneration:c.generation,
        captureLimits:{pageSize:64,maxPages:16,maxRows:1024,maxBytes:1048576,maxMs:5000}});
      await execute(adapter,plan,x.ordinal);
      const receipt={planDigest:plan.planDigest,ordinal:x.ordinal,phase:steps[x.ordinal].id,names:steps[x.ordinal].names,previous:x.predecessor,nonce:a.nonce,productionEligible:false};
      receipt.digest=hash(receipt);
      const [done]=await runs.control([p.op('UPDATE v3_fixture_group_state SET next=next+1,predecessor=?,pending=NULL WHERE id=1 AND plan=? AND next=? AND predecessor=? AND pending=? RETURNING next,predecessor',[receipt.digest,plan.planDigest,x.ordinal,x.predecessor,a.nonce])]);
      ensure(done.length===1&&done[0].next===x.ordinal+1&&done[0].predecessor===receipt.digest);
      return await p.signedResponse(receipt,c,a,PATH);
    }catch{return p.reply(503,{error:'Fixture outcome unconfirmed',productionEligible:false});}
  }};
}
