// Isolated single-decree Paxos fixture, one immutable slot after exact
// retired genesis. The decided value is inert candidate metadata only.
// This is a trusted crash-fault protocol, NOT Byzantine consensus,
// production ownership, native fencing, a writer lease or dirty recovery.
import {createHash,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {closeSync,openSync,lstatSync,realpathSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {isolatedGenesisVoterEmpty} from './cloud-quorum-genesis-pin.mjs';
import {createIsolatedTypedHistorySlot} from './cloud-typed-effect-history-fixture.mjs';
import {checkTransition,validateAuthorityRecord} from './cloud-witness-journal.mjs';
const DOMAINS=['Cloudflare','Supabase','Turso'],MAX=9223372036854775807n;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const round=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x)&&BigInt(x)<=MAX;
const ballot=x=>exact(x,['round','proposer'])&&round(x.round)&&hex(x.proposer);
const cmp=(a,b)=>a===null?(b===null?0:-1):b===null?1:BigInt(a.round)<BigInt(b.round)?-1:BigInt(a.round)>BigInt(b.round)?1:a.proposer<b.proposer?-1:a.proposer>b.proposer?1:0;
const unavailable=()=>Error('Isolated decree unavailable');
const conflict=()=>Object.assign(Error('Isolated decree state conflicting'),{code:'DECREE_CONFLICT'});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function legacyDefinition({namespace,generation,voters,genesisRaw,legacyReceiptDigest,bootstrapMarker}){
 const ordered=DOMAINS.map(domain=>JSON.parse(isolatedGenesisVoterEmpty({namespace,generation,voters,domain})));
 const membershipDigest=ordered[0].membershipDigest,genesis=validateAuthorityRecord(genesisRaw,namespace);
 if(!hex(legacyReceiptDigest)||typeof bootstrapMarker!=='string'||Buffer.byteLength(bootstrapMarker)>16384)throw unavailable();
 const marker=JSON.parse(bootstrapMarker),genesisDigest=sha(genesisRaw);
 if(!exact(marker,['version','namespace','phase','beforeDigest','afterDigest'])||JSON.stringify(marker)!==bootstrapMarker||marker.version!==0||marker.namespace!==namespace||marker.phase!=='bootstrap_ready'||
    marker.beforeDigest!==genesis.legacy.retiredWitnessDigest||marker.afterDigest!==genesisDigest||genesis.phase!=='retired_read_only'||genesis.index!=='1')throw unavailable();
 const pin=JSON.stringify({version:1,kind:'isolated-quorum-genesis-pin',namespace,generation,membershipDigest,legacyReceiptDigest,bootstrapMarker,genesisDigest,genesisRaw});
 const pinDigest=sha(pin),slot=sha(JSON.stringify({kind:'isolated-one-decree',namespace,generation,membershipDigest,pinDigest,genesisDigest,index:'2'}));
 function candidate(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>16384)throw conflict();
  const {old,next}=checkTransition(genesisRaw,raw,namespace);
  if(old.phase!=='retired_read_only'||next.phase!=='pending'||next.index!=='2'||next.transfer.from!==null)throw conflict();
  return raw;
 }
 function state(raw,domain){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>32768)throw conflict();
  let x;try{x=JSON.parse(raw);}catch{throw conflict();}
  const voter=ordered.find(v=>v.domain===domain);
  if(!exact(x,['slot','domain','voterId','promise','accepted'])||JSON.stringify(x)!==raw||x.slot!==slot||x.domain!==domain||x.voterId!==voter?.voterId||
     (x.promise!==null&&!ballot(x.promise))||(x.accepted!==null&&(!exact(x.accepted,['ballot','value'])||!ballot(x.accepted.ballot)||cmp(x.accepted.ballot,x.promise)>0)))throw conflict();
  if(x.accepted)try{candidate(x.accepted.value);}catch{throw conflict();}
  return x;
 }
 const empty=domain=>JSON.stringify({slot,domain,voterId:ordered.find(v=>v.domain===domain).voterId,promise:null,accepted:null});
 const matchesProof=p=>exact(p,['genesisRaw','legacyReceiptDigest','bootstrapMarker'])&&p.genesisRaw===genesisRaw&&p.legacyReceiptDigest===legacyReceiptDigest&&p.bootstrapMarker===bootstrapMarker;
 return {ordered,membershipDigest,pinDigest,slot,candidate,state,empty,matchesProof};
}
// Strictly closed typed-history slot variant. The private decoder validates
// all fields, operation semantics, and authenticated exact ciphertext.
const TYPED_LIMIT=128*1024;
function typedDefinition({typedConfig,previousRaw,voters}){
 const codec=createIsolatedTypedHistorySlot(typedConfig,previousRaw),identity=codec.identity;
 if(Buffer.byteLength(previousRaw)>TYPED_LIMIT)throw unavailable();
 const {namespace,generation}=identity;
 const ordered=DOMAINS.map(domain=>JSON.parse(isolatedGenesisVoterEmpty({namespace,generation,voters,domain})));
 const membershipDigest=ordered[0].membershipDigest;
 const pinDigest=sha(JSON.stringify({kind:'typed-prefix-pin-fixture',identity,membershipDigest}));
 const slot=sha(JSON.stringify({kind:'typed-one-decree-fixture',pinDigest,identity,membershipDigest}));
 function candidate(raw){if(typeof raw!=='string'||Buffer.byteLength(raw)>TYPED_LIMIT)throw conflict();try{codec.inspect(raw);}catch{throw conflict();}return raw;}
 function state(raw,domain){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>TYPED_LIMIT*3)throw conflict();
  let x;try{x=JSON.parse(raw);}catch{throw conflict();}
  const voter=ordered.find(v=>v.domain===domain);
  if(!exact(x,['slot','domain','voterId','promise','accepted'])||JSON.stringify(x)!==raw||x.slot!==slot||x.domain!==domain||x.voterId!==voter?.voterId||
     (x.promise!==null&&!ballot(x.promise))||(x.accepted!==null&&(!exact(x.accepted,['ballot','value'])||!ballot(x.accepted.ballot)||cmp(x.accepted.ballot,x.promise)>0)))throw conflict();
  if(x.accepted)candidate(x.accepted.value);
  return x;
 }
 const empty=domain=>JSON.stringify({slot,domain,voterId:ordered.find(v=>v.domain===domain).voterId,promise:null,accepted:null});
 return {ordered,membershipDigest,pinDigest,slot,candidate,state,empty,typed:true,identity,inspect:codec.inspect,archiveQualified:codec.archiveQualified,
  matchesProof:p=>exact(p,['identity','previousRaw','membershipDigest'])&&eq(p.identity,identity)&&p.previousRaw===previousRaw&&p.membershipDigest===membershipDigest};
}
function definition(config){
 if(Object.hasOwn(config,'typedConfig')){
  if(!exact(config,['typedConfig','previousRaw','voters']))throw unavailable();
  return typedDefinition(config);
 }
 return legacyDefinition(config);
}
// Holds actual native SQLite transactions, no generic SQL or mutable DB
// object exposed. In-memory stores simulate durable identities; the separate
// persistent fixture tests process restart only, not hosted durability.
const decreeSchema='CREATE TABLE decree(id INTEGER PRIMARY KEY CHECK(id=1), raw TEXT NOT NULL)';
function seed(db,d,domain){
 db.exec('BEGIN IMMEDIATE');
 try{db.exec(decreeSchema);db.prepare('INSERT INTO decree VALUES(1,?)').run(d.empty(domain));db.exec('COMMIT');}
 catch(e){db.exec('ROLLBACK');throw e;}
}
function nativeAcceptor(db,d,domain){
 const get=()=>db.prepare('SELECT raw FROM decree WHERE id=1').get()?.raw;
 let closed=false,lost=null,offline=false;
 function transact(kind,b,value){
  if(closed||offline)throw unavailable();
  if(!ballot(b))throw conflict();
  if(kind==='accept')d.candidate(value);
  let out;
  db.exec('BEGIN IMMEDIATE');
  try{
   const before=get(),s=d.state(before,domain);
   if(kind==='prepare'){
    if(cmp(b,s.promise)<0){out=null;}else{out=JSON.stringify({...s,promise:b});}
   }else if(cmp(b,s.promise)!==0){out=null;}
   else if(s.accepted&&cmp(b,s.accepted.ballot)===0&&!eq(s.accepted.value,value))throw conflict();
   else out=JSON.stringify({...s,accepted:{ballot:b,value}});
   if(out!==null&&out!==before){
    if(db.prepare('UPDATE decree SET raw=? WHERE id=1 AND raw=?').run(out,before).changes!==1)throw conflict();
   }
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  if(lost===kind){lost=null;throw unavailable();}
  return out;
 }
 const v=d.ordered.find(v=>v.domain===domain);
 const adapter=()=>Object.freeze({slot:d.slot,domain,voterId:v.voterId,membershipDigest:d.membershipDigest,productionEligible:false,
  async read(){if(closed||offline)throw unavailable();return get();},
  async prepare(b){return transact('prepare',b);},
  async accept(b,value){return transact('accept',b,value);}
 });
 return Object.freeze({adapter,loseNextAck(kind){if(!['prepare','accept'].includes(kind))throw unavailable();lost=kind;},offline(v){offline=v===true;},close(){if(!closed){closed=true;db.close();}},productionEligible:false});
}
export function isolatedTypedDecreeBinding(config){
 const d=typedDefinition(config);
 return Object.freeze({identity:d.identity,membershipDigest:d.membershipDigest,pinDigest:d.pinDigest,slot:d.slot,productionEligible:false});
}
export function createIsolatedDecreeAcceptor({domain,...config}={}){
 const d=definition(config);
 if(!DOMAINS.includes(domain))throw unavailable();
 const db=new DatabaseSync(':memory:');
 try{seed(db,d,domain);return nativeAcceptor(db,d,domain);}catch(e){db.close();throw e;}
}
// Explicit, synthetic process-restart fixture only. No caller-selected DB
// name/URL, no fallback to empty on resume, no auto-provisioning from missing
// or damaged state. The private temporary directory and local process are
// trusted; this is not a defense against concurrent privileged file tampering.
export function createIsolatedPersistentDecreeAcceptor({domain,directory,mode,...config}={}){
 const d=definition(config);
 if(!DOMAINS.includes(domain)||!['initialize','resume'].includes(mode)||typeof directory!=='string')throw unavailable();
 const dir=realpathSync(directory),root=realpathSync(tmpdir()),st=lstatSync(directory);
 const posix=process.platform!=='win32';
 if(st.isSymbolicLink()||!st.isDirectory()||dirname(dir)!==root||!/^ytmr-decree-[A-Za-z0-9]{6}$/.test(basename(dir))||
    (posix&&((st.mode&0o077)!==0||st.uid!==process.getuid())))throw unavailable();
 const path=join(dir,domain+'.sqlite');
 if(mode==='initialize'){
  // Exclusive initial creation; never truncate an existing vote.
  const fd=openSync(path,'wx',0o600);closeSync(fd);
 }
 const f=lstatSync(path);
 if(!f.isFile()||f.isSymbolicLink()||f.nlink!==1||f.size>1024*1024||(mode==='resume'&&f.size<100)||
    (posix&&((f.mode&0o077)!==0||f.uid!==process.getuid())))throw unavailable();
 const db=new DatabaseSync(path);
 try{
  if(mode==='initialize'){db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');seed(db,d,domain);}
  const inventory=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
  if(inventory.length!==1||inventory[0].type!=='table'||inventory[0].name!=='decree'||inventory[0].sql!==decreeSchema)
   throw unavailable();
  const rows=db.prepare('SELECT id,raw FROM decree').all();
  if(rows.length!==1||rows[0].id!==1)throw unavailable();
  d.state(rows[0].raw,domain);
  if(db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok')throw unavailable();
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
  if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete'||db.prepare('PRAGMA synchronous').get().synchronous!==2)throw unavailable();
  return nativeAcceptor(db,d,domain);
 }catch(e){db.close();throw e;}
}
export function createIsolatedSingleDecree({acceptors,verifyRetired,verifyGenesisPin,timeoutMs=8000,...config}={}){
 const d=definition(config);
 if(!exact(acceptors,DOMAINS)||typeof verifyRetired!=='function'||typeof verifyGenesisPin!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw unavailable();
 const bound=Object.fromEntries(d.ordered.map(v=>{
  const s=acceptors[v.domain];if(s?.slot!==d.slot||s.domain!==v.domain||s.voterId!==v.voterId||s.membershipDigest!==d.membershipDigest||s.productionEligible!==false||
   !['read','prepare','accept'].every(k=>typeof s[k]==='function'))throw unavailable();
  return [v.domain,Object.freeze(Object.fromEntries(['read','prepare','accept'].map(k=>[k,s[k].bind(s)])))];
 }));
 const seen=new Map(),seenValues=new Map();let flight=false,poison=false,attemptCount=0;
 function observe(raw,domain){
  if(raw===null)return null;
  const s=d.state(raw,domain),old=seen.get(domain);
  if(old&&(cmp(s.promise,old.promise)<0||
    (old.accepted&&(s.accepted===null||cmp(s.accepted.ballot,old.accepted.ballot)<0||
      cmp(s.accepted.ballot,old.accepted.ballot)===0&&s.accepted.value!==old.accepted.value))))throw conflict();
  if(s.accepted){
   const key=s.accepted.ballot.round+':'+s.accepted.ballot.proposer,oldValue=seenValues.get(key);
   if(oldValue!==undefined&&oldValue!==s.accepted.value)throw conflict();
   if(oldValue===undefined&&seenValues.size>=384)throw conflict();
   seenValues.set(key,s.accepted.value);
  }
  seen.set(domain,s);return s;
 }
 const result=(status,reason,extra={})=>Object.freeze({status,reason,slot:d.slot,pinDigest:d.pinDigest,...extra,productionEligible:false,authorityGranted:false});
 async function propose(value,counter){
  if(poison)return result('blocked','voter_conflict');
  if(flight)return result('blocked','busy');
  if(attemptCount>=64)return result('blocked','fixture_attempt_limit');attemptCount++;flight=true;
  let timer,ctl;
  try{
   d.candidate(value);if(!round(counter))throw unavailable();
   const b=Object.freeze({round:counter,proposer:randomBytes(32).toString('hex')});
   const start=performance.now();ctl=new AbortController();
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(unavailable());},timeoutMs);});
   const bounded=async fn=>{
    if(performance.now()-start>=timeoutMs)throw unavailable();
    let alarm;const cap=Math.max(10,Math.floor(timeoutMs/10)),local=new AbortController(),started=performance.now();
    const abort=()=>local.abort();ctl.signal.addEventListener('abort',abort,{once:true});
    const localDeadline=new Promise((_,reject)=>{alarm=setTimeout(()=>{local.abort();reject(unavailable());},cap);});
    try{
     const r=await Promise.race([Promise.resolve().then(()=>fn({signal:local.signal})),deadline,localDeadline]);
     if(performance.now()-start>=timeoutMs||performance.now()-started>=cap)throw unavailable();return r;
    }finally{clearTimeout(alarm);ctl.signal.removeEventListener('abort',abort);local.abort();}
   };
   async function proof(){
    if(!d.matchesProof(await bounded(verifyRetired)))return false;
    const p=await bounded(verifyGenesisPin);
    return p?.status===(d.typed?'typed_prefix_pinned_fixture':'genesis_pinned_fixture')&&p.pinDigest===d.pinDigest&&Number.isSafeInteger(p.confirmed)&&p.confirmed>=2&&p.confirmed<=3&&p.required===2&&p.productionEligible===false&&p.authorityGranted===false;
   }
   if(!await proof())return result('blocked','lineage_unconfirmed');
   async function phase(kind,chosen){
    return Promise.all(DOMAINS.map(async domain=>{
     const s=bound[domain];try{
      // At most one outbound request per voter per phase. An uncertain
      // acknowledgement is resolved by exact read-back, never another send.
      // The timeout bounds the wait, not underlying work: a late native
      // commit may occur and must be recovered by a later higher ballot.
      let raw;
      try{raw=await bounded(ctx=>kind==='prepare'?s.prepare(b,ctx):s.accept(b,chosen,ctx));}
      catch(e){if(e?.code==='DECREE_CONFLICT')throw e;raw=await bounded(s.read);}
      const x=observe(raw,domain);
      if(!x)return null;
      if(kind==='prepare')return cmp(x.promise,b)===0?{domain,state:x}:null;
      return x.accepted&&cmp(x.accepted.ballot,b)===0&&x.accepted.value===chosen?{domain,state:x}:null;
     }catch(e){if(e?.code==='DECREE_CONFLICT')poison=true;return null;}
    }));
   }
   const prepared=(await phase('prepare')).filter(Boolean);
   if(poison)return result('blocked','voter_conflict');
   if(prepared.length<2)return result('blocked','prepare_quorum_unconfirmed');
   let highest=null;
   for(const {state:s} of prepared)if(s.accepted){
    if(highest&&cmp(s.accepted.ballot,highest.ballot)===0&&s.accepted.value!==highest.value){poison=true;return result('blocked','voter_conflict');}
    if(!highest||cmp(s.accepted.ballot,highest.ballot)>0)highest=s.accepted;
   }
   const chosen=highest?.value??value;
   if(!await proof())return result('blocked','lineage_unconfirmed');
   const accepted=(await phase('accept',chosen)).filter(Boolean);
   if(poison)return result('blocked','voter_conflict');
   if(accepted.length<2)return result('blocked','accept_quorum_unconfirmed');
   if(!await proof())return result('blocked','lineage_unconfirmed');
   if(d.typed){
    // Independently read the native acceptor states, not the proposer reply
    // or copied archives. Require exact ballot + exact ciphertext quorum.
    const verified=(await Promise.all(DOMAINS.map(async domain=>{
      try{const s=observe(await bounded(bound[domain].read),domain);
       return s?.accepted&&cmp(s.accepted.ballot,b)===0&&s.accepted.value===chosen?domain:null;
      }catch(e){if(e?.code==='DECREE_CONFLICT')poison=true;return null;}
    }))).filter(Boolean);
    if(poison||verified.length<2)return result('blocked','accept_readback_unconfirmed');
    if(!await proof())return result('blocked','lineage_unconfirmed');
    return result(chosen===value?'decided_fixture':'conflict','typed_exact_readback',{ballot:b,value:chosen,accepted:Object.freeze(verified),adopted:chosen!==value,certificate:d.inspect(chosen),applicationAck:false});
   }
   return result('decided_fixture',null,{ballot:b,value:chosen,accepted:Object.freeze(accepted.map(x=>x.domain)),adopted:chosen!==value});
  }catch{return result('blocked','proof_or_proposal_unconfirmed');}
  finally{clearTimeout(timer);ctl?.abort();flight=false;}
 }
 // Read-only confirmation is deliberately conservative: a later ballot
 // may supersede the original vote, in which case obtain a fresh
 // same-value decision through propose rather than trust an old receipt.
 async function verifyTypedCertificate(receipt){
  if(!d.typed||poison||flight)return false;
  flight=true;let alarm;
  try{
   if(!receipt||receipt.slot!==d.slot||receipt.pinDigest!==d.pinDigest||!ballot(receipt.ballot)||receipt.applicationAck!==false||receipt.productionEligible!==false||
      receipt.authorityGranted!==false)return false;
   // Freeze the specific receipt fields used after asynchronous callbacks.
   const value=receipt.value,acceptedBallot=Object.freeze({round:receipt.ballot.round,proposer:receipt.ballot.proposer});
   if(!ballot(acceptedBallot)||typeof value!=='string'||Buffer.byteLength(value)>TYPED_LIMIT||!eq(receipt.certificate,d.inspect(value)))return false;
   const timeout=new Promise((_,reject)=>{alarm=setTimeout(()=>reject(unavailable()),timeoutMs);});
   const bounded=fn=>Promise.race([Promise.resolve().then(fn),timeout]);
   async function proof(){
    if(!d.matchesProof(await bounded(verifyRetired)))return false;
    const p=await bounded(verifyGenesisPin);
    return p?.status==='typed_prefix_pinned_fixture'&&p.pinDigest===d.pinDigest&&Number.isSafeInteger(p.confirmed)&&p.confirmed>=2&&p.confirmed<=3&&p.required===2&&p.productionEligible===false&&p.authorityGranted===false;
   }
   if(!await proof())return false;
   const votes=await Promise.all(DOMAINS.map(async domain=>{
    try{const s=observe(await bounded(bound[domain].read),domain);
     return !!s?.accepted&&cmp(s.accepted.ballot,acceptedBallot)===0&&s.accepted.value===value;
    }catch(e){if(e?.code==='DECREE_CONFLICT')poison=true;return false;}
   }));
   return !poison&&votes.filter(Boolean).length>=2&&await proof();
  }catch{return false;}finally{clearTimeout(alarm);flight=false;}
 }
 // Bind the existing exact-copy receipt contract to actual native voter
 // readback, not a separate hash-only oracle. Copies never grant authority.
 async function verifyTypedArchiveRequest(request,receipt){
  const keys=['bindingDigest','priorRawDigest','rawDigest','sequence','recordDigest'];
  if(!d.typed||!exact(request,keys))return {verified:false};
  const pinned=Object.fromEntries(keys.map(k=>[k,request[k]]));
  const reject=()=>({...pinned,verified:false});
  try{
   if(!receipt||!['decided_fixture','conflict'].includes(receipt.status)||
      receipt.adopted!==(receipt.status==='conflict')||receipt.reason!=='typed_exact_readback'||
      typeof receipt.value!=='string'||Buffer.byteLength(receipt.value)>TYPED_LIMIT)return reject();
   if(!d.archiveQualified(receipt.value))return reject();
   const inspected=d.inspect(receipt.value);
   const expected={bindingDigest:d.identity.bindingDigest,priorRawDigest:d.identity.predecessorRawDigest,
     rawDigest:inspected.rawDigest,sequence:d.identity.sequence,recordDigest:inspected.recordDigest};
   if(!keys.every(k=>pinned[k]===expected[k]))return reject();
   // Snapshot every field before awaiting the independent ballot check.
   // A later supplied certificate may not alter this archive request.
   const evidence={slot:receipt.slot,pinDigest:receipt.pinDigest,ballot:{...receipt.ballot},
    value:receipt.value,certificate:JSON.parse(JSON.stringify(receipt.certificate)),
    applicationAck:receipt.applicationAck,authorityGranted:receipt.authorityGranted,productionEligible:receipt.productionEligible};
   if(evidence.value!==receipt.value||sha(evidence.value)!==pinned.rawDigest||!eq(evidence.certificate,inspected))return reject();
   return {...pinned,verified:await verifyTypedCertificate(evidence)};
  }catch{return reject();}
 }
 return Object.freeze({propose,...(d.typed?{verifyTypedCertificate,verifyTypedArchiveRequest}:{}),productionEligible:false,authorityGranted:false});
}


