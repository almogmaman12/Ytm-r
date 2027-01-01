// Isolated synthetic full grouped Worker. Not registered in any live relay,
// deployed workflow or production router. Only fixed phase/ordinal requests.
import {groupedNativeMeter,meteredGroupedD1,validateGroupedNativeCaps,checkGroupedNativeCompletion} from './cloud-d1-grouped-native-meter.mjs';
import {createHash} from 'node:crypto';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import {d1V3ControlFixtureDDL,d1V3AuthorityFixtureDDL,d1V3IsolatedPrimitives as p} from './cloud-d1-v3-fixture-worker.mjs';
import {createFixedSyntheticOperations} from './cloud-d1-fixed-synthetic-operations.mjs';
import {verifyFixedGroupedHostedPlan,fixedGroupedHostedCaps as CAP} from './cloud-d1-fixed-grouped-hosted-plan.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),zero='0'.repeat(64);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),ensure=x=>{if(!x)throw p.invalid();};
const PATH='/v3/isolated-d1-fixed-grouped';
const STATE="CREATE TABLE v3_fixture_full_group_state (id INTEGER PRIMARY KEY CHECK(id=1),plan TEXT NOT NULL,next INTEGER NOT NULL,predecessor TEXT NOT NULL,pending TEXT,last_at INTEGER NOT NULL)";
const RECEIPTS="CREATE TABLE v3_fixture_full_group_receipts (ordinal INTEGER PRIMARY KEY,receipt_digest TEXT NOT NULL UNIQUE,raw TEXT NOT NULL)";
export const fullGroupedControlDDL=Object.freeze([...d1V3ControlFixtureDDL,STATE,RECEIPTS]);
const controlShape=p.singleScanSchemaGuard(fullGroupedControlDDL),appShape=p.singleScanSchemaGuard(sqliteV3FixtureSchema('d1',{generationBound:true,oneLineDDL:true}).filter(x=>x.sql.startsWith('CREATE ')).map(x=>x.sql)),authorityShape=p.singleScanSchemaGuard(d1V3AuthorityFixtureDDL);
export const fullGroupedHostedPath=PATH;
function compiled(rawPlan,rawClaim){
 const plan=verifyFixedGroupedHostedPlan(structuredClone(rawPlan)),claim=structuredClone(rawClaim);
 ensure(p.claim(claim,plan.pin.namespace)&&digest(claim)===plan.pin.claimDigest);
 const {steps}=createFixedSyntheticOperations({namespace:plan.pin.namespace,generation:plan.pin.generation});
 for(const op of plan.phases.flatMap(x=>x.operations)){
  const step=steps[op.ordinal-1];ensure(step?.name===op.name&&step.mode===op.mode&&step.units===op.nativeUnits&&digest(step.args)===op.argsDigest);
 }
 return {plan,claim,steps};
}
export function fullGroupedControlSetup(plan,claim){
 const exact=compiled(plan,claim).plan;
 return [...fullGroupedControlDDL.map(sql=>p.op(sql)),p.op('INSERT INTO v3_fixture_control_identity VALUES(1,?,?,?)',['ytmr-d1-v3-control-fixture',exact.pin.namespace,exact.pin.generation]),
   p.op('INSERT INTO v3_fixture_full_group_state VALUES(1,?,0,?,NULL,0)',[exact.planDigest,zero])];
}
function one(rows,expected){return Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)&&equal(rows[0],expected);}
const receiptFor=c=>({namespace:c.namespace,migrationId:c.migrationId,epoch:c.epoch,transferId:c.transferId,target:c.target,priorEpoch:c.priorEpoch,checkpointDigest:c.checkpoint.digest,revision:c.checkpoint.revision});
function expectedRevision(plan,claim,phaseOrdinal){
 return String(BigInt(claim.checkpoint.revision)+BigInt(plan.phases.slice(0,phaseOrdinal).flatMap(x=>x.operations).filter(x=>x.mode==='write').length));
}
async function execute(adapter,compiledPlan,phase){
 const {plan,claim:c,steps}=compiledPlan,rev=expectedRevision(plan,c,phase.ordinal);
 const proofs=[];
 function guard(g,kind,revision,epoch=c.epoch){
  ensure(g.phase===kind&&g.epoch===epoch&&g.revision===revision&&
    (kind==='standby'?g.digest===c.checkpoint.digest&&g.receipt===null:equal(g.receipt,receiptFor(c))));
 }
 if(phase.kind==='named_group'){
  let revision=rev;
  for(const op of phase.operations){
   const step=steps[op.ordinal-1],value=await adapter.invoke(c,step.name,step.args);
   step.check(value);
   if(step.mode==='write')revision=String(BigInt(revision)+1n);
   guard(await adapter.inspect(),'active',revision);
   proofs.push({ordinal:op.ordinal,operationId:op.operationId,resultDigest:digest(value===undefined?{kind:'undefined'}:{kind:'value',value}),revision});
  }
  return {revision,operations:proofs};
 }
 switch(phase.id){
  case 'inspect-standby':guard(await adapter.inspect(),'standby',rev,c.priorEpoch);break;
  case 'verify-seal':ensure(await adapter.verifySeal(c.priorEpoch,c.checkpoint));break;
  case 'activate':ensure(await adapter.activate(c));break;
  case 'verify-active':
   ensure(await adapter.verifyActiveSchema(c));guard(await adapter.inspect(),'active',rev);break;
  case 'freeze':ensure(await adapter.freeze(c));break;
  case 'inspect-frozen':{
    const g=await adapter.inspect();guard(g,'frozen',rev);ensure(p.hex(g.digest)&&BigInt(rev)>BigInt(c.checkpoint.revision));
    // Independent final request recaptures all 18 rows under actual frozen
    // guard; an earlier freeze response alone cannot certify later state.
    ensure(await adapter.verifySeal(c.epoch,{revision:rev,digest:g.digest,schema:c.checkpoint.schema,tables:c.checkpoint.tables}));
    return {revision:rev,operations:[],freezeDigest:g.digest};
  }
  default:throw p.invalid();
 }
 return {revision:rev,operations:[]};
}
export function createFullGroupedHostedWorker(rawPlan,rawClaim,{clock=Date.now}={}){
 // Injected clock exists only for local fixture use. Reviewed compiled Worker
 // supplies no override; the real elapsed monotonic native deadline remains.
 const fixed=compiled(rawPlan,rawClaim),{plan}=fixed;
 ensure(typeof clock==='function');
 return Object.freeze({productionEligible:false,async fetch(req,env){
  let c,a,x,phase,caps;const started=clock(),mono=performance.now();
  try{
   const u=new URL(req.url);
   if(u.protocol!=='https:'||u.pathname!==PATH||u.search||req.method!=='POST'||env?.D1_V3_FIXED_FULL_GROUP_PLAN!==plan.planDigest||env?.D1_V3_JOURNAL_ENABLED==='1')return p.reply(404,{error:'Not found'});
   c=p.config(env,started);
   if(!c||c.namespace!==plan.pin.namespace||c.generation!==plan.pin.generation||c.start!==plan.pin.startAt||c.end!==plan.pin.endAt)return p.reply(404,{error:'Not found'});
   if(req.headers.get('content-type')!=='application/json'||req.headers.has('content-encoding'))return p.reply(415,{error:'Invalid request'});
   a=await p.authenticate(req,c,clock(),PATH);if(!a)return p.reply(401,{error:'Unauthorized'});
   x=a.body;
   if(!p.exact(x,['version','op','planDigest','ordinal','predecessor','budgetDigest','maxRowsRead','maxRowsWritten','initialStorageUpperBytes','setupStorageBytes','maxStorageGrowthBytes'])||x.version!==3||x.op!=='fixedFullGroup'||x.planDigest!==plan.planDigest||!Number.isInteger(x.ordinal)||x.ordinal<0||x.ordinal>=plan.phases.length||!p.hex(x.predecessor))return p.reply(400,{error:'Invalid operation'});
   caps=validateGroupedNativeCaps(x);phase=plan.phases[x.ordinal];
  }catch{return p.reply(400,{error:'Invalid request'});}
  try{
   const meter=groupedNativeMeter(caps,phase),native=p.requestBatches(c,clock,started,mono,{isolatedControlShape:controlShape,isolatedAppShape:appShape,isolatedAuthorityShape:authorityShape,isolatedNativeTransport:(binding,role)=>meteredGroupedD1(binding,role,meter)}),at=native.time();
   if(Math.abs(at-a.stamp)>p.limits.MAX_SKEW||at+CAP.requestTimeoutMs+CAP.marginMs>plan.pin.endAt)return p.reply(401,{error:'Expired scope'});
   let count=0;
   const bounded=run=>async batch=>{ensure(++count<=phase.nativeLimit&&count<=CAP.nativePerRequest);return run(batch);};
   const runs={app:bounded(native.app),control:bounded(native.control),authority:bounded(native.authority)};
   // Admission CAS is durable and exactly scoped. A receipt must exist at
   // the prior position, not just a mutable predecessor field in state.
   const [admission,nonce]=await runs.control([
    p.op("UPDATE v3_fixture_full_group_state SET pending=?,last_at=? WHERE id=1 AND plan=? AND next=? AND predecessor=? AND pending IS NULL AND (last_at=0 OR last_at<=?) AND NOT EXISTS(SELECT 1 FROM v3_fixture_requests WHERE nonce=?) AND (SELECT COUNT(*) FROM v3_fixture_requests)<? AND ((next=0 AND predecessor=?) OR EXISTS(SELECT 1 FROM v3_fixture_full_group_receipts WHERE ordinal=next-1 AND receipt_digest=predecessor AND json_extract(raw,'$.nativeMeterPrefix.budgetDigest')=? AND json_extract(raw,'$.nativeMeterPrefix.maxRowsRead')=? AND json_extract(raw,'$.nativeMeterPrefix.maxRowsWritten')=? AND json_extract(raw,'$.nativeMeterPrefix.initialStorageUpperBytes')=? AND json_extract(raw,'$.nativeMeterPrefix.setupStorageBytes')=? AND json_extract(raw,'$.nativeMeterPrefix.maxStorageGrowthBytes')=?)) RETURNING next",[a.nonce,at,plan.planDigest,x.ordinal,x.predecessor,at-CAP.spacingMs,a.nonce,plan.phases.length,zero,caps.budgetDigest,caps.maxRowsRead,caps.maxRowsWritten,caps.initialStorageUpperBytes,caps.setupStorageBytes,caps.maxStorageGrowthBytes]),
    p.op("INSERT INTO v3_fixture_requests(nonce,accepted) SELECT ?,? WHERE changes()=1 RETURNING nonce",[a.nonce,at])
   ]);
   if(!one(admission,{next:x.ordinal})||!one(nonce,{nonce:a.nonce}))return p.reply(409,{error:'Phase not admitted',productionEligible:false});
   // Reuse exact native scope assertion, authority validation, mutation ticket
   // and fencing. The only operation arguments are compiled synthetic steps.
   await runs.app([p.op('SELECT 1 AS ok')]);await runs.authority([p.op('SELECT 1 AS ok')]);
   const adapter=sqliteV3Fixture({namespace:c.namespace,provider:'Cloudflare D1',runAtomic:runs.app,
     readAuthority:async()=>p.parseAuthority(await p.readAuthorityRaw(runs.authority),c.namespace),fixtureGeneration:c.generation,oneLineDDL:true,
     captureLimits:{pageSize:64,maxPages:16,maxRows:1024,maxBytes:1048576,maxMs:5000}});
   const proof=await execute(adapter,fixed,phase);
   ensure(count<phase.nativeLimit);
   const nativeMeterPrefix=meter.snapshot(),body={planDigest:plan.planDigest,ordinal:x.ordinal,phase:phase.id,previous:x.predecessor,nonce:a.nonce,proof,nativeMeterPrefix,productionEligible:false,applicationAck:false};
   const receipt={...body,digest:digest(body)},raw=JSON.stringify(receipt);
   // Commit the receipt and state progression together; insertion requires
   // exact admission, progression requires the exact inserted receipt.
   // A lost ACK is not replayable. Earlier application mutations are not
   // claimed as atomically journaled by these independent fixture receipts.
   const [saved,done]=await runs.control([
    p.op("INSERT INTO v3_fixture_full_group_receipts(ordinal,receipt_digest,raw) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM v3_fixture_full_group_state WHERE id=1 AND plan=? AND next=? AND predecessor=? AND pending=?) RETURNING ordinal,receipt_digest",[x.ordinal,receipt.digest,raw,plan.planDigest,x.ordinal,x.predecessor,a.nonce]),
    p.op("UPDATE v3_fixture_full_group_state SET next=next+1,predecessor=?,pending=NULL WHERE id=1 AND plan=? AND next=? AND predecessor=? AND pending=? AND EXISTS(SELECT 1 FROM v3_fixture_full_group_receipts WHERE ordinal=? AND receipt_digest=? AND raw=?) RETURNING next,predecessor",[receipt.digest,plan.planDigest,x.ordinal,x.predecessor,a.nonce,x.ordinal,receipt.digest,raw])
   ]);
   ensure(one(saved,{ordinal:x.ordinal,receipt_digest:receipt.digest})&&one(done,{next:x.ordinal+1,predecessor:receipt.digest}));
   const nativeMeter=checkGroupedNativeCompletion(nativeMeterPrefix,meter.snapshot(),caps,phase);
   return await p.signedResponse(receipt,c,a,PATH,nativeMeter);
  }catch{return p.reply(503,{error:'Fixture outcome unconfirmed',productionEligible:false});}
 }});
}
