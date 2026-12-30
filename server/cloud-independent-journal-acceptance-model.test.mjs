// Acceptance model only: synthetic ordered canonical mutations in an
// independent native SQLite journal and four local SQLite data replicas.
// No production APIs, user data, auth changes, DO quota/hosted guarantees,
// or actual Render process restart. ACK and queued labels are model-level
// only: a native in-memory journal decision awaits materialization, not a
// real cloud durable queue or authorization. All canonical writes in this model go
// through the journal; this is a prerequisite, not proof that app paths do.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const zero=hash(['isolated genesis',0]);
const err=code=>Object.assign(Error(code),{code});
const tx=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
const digest=(prev,r)=>hash([prev,r.seq,r.epoch,r.id,r.payload]);
function operation(id,key,value,epoch=1){
 if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(epoch)||epoch<1||
    typeof key!=='string'||!/^[a-z]{1,24}$/.test(key)||typeof value!=='string'||Buffer.byteLength(value)>128)throw err('invalid');
 return {id:String(id),epoch,payload:JSON.stringify({key,value})};
}
function journal(t,{maxOps=8,maxBytes=4096}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE meta(id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER, head INTEGER, digest TEXT, bytes INTEGER);CREATE TABLE entries(seq INTEGER PRIMARY KEY, epoch INTEGER, id TEXT UNIQUE, payload TEXT NOT NULL, digest TEXT NOT NULL)');
 db.prepare('INSERT INTO meta VALUES(1,1,0,?,0)').run(zero);
 let online=true,lost=false,cut=false,failBefore=false;
 const ensure=()=>{if(!online)throw err('journal_offline');};
 const meta=()=>db.prepare('SELECT epoch,head,digest,bytes FROM meta WHERE id=1').get();
 const all=()=>db.prepare('SELECT seq,epoch,id,payload,digest FROM entries ORDER BY seq').all();
 const find=id=>db.prepare('SELECT seq,epoch,id,payload,digest FROM entries WHERE id=?').get(id);
 function verified(){
  ensure();const m=meta(),rows=all();let previous=zero,bytes=0,lastEpoch=0;
  if(rows.length!==m.head||rows.length>maxOps)throw err('corrupt_journal');
  for(const [i,r] of rows.entries()){
   const p=JSON.parse(r.payload),canonical=operation(Number(r.id),p.key,p.value,r.epoch);
   if(r.seq!==i+1||canonical.id!==r.id||canonical.payload!==r.payload||r.epoch<lastEpoch||r.epoch>m.epoch||r.digest!==digest(previous,r))throw err('corrupt_journal');
   previous=r.digest;lastEpoch=r.epoch;bytes+=Buffer.byteLength(r.payload);
  }
  if(previous!==m.digest||bytes!==m.bytes||bytes>maxBytes)throw err('corrupt_journal');
  return {m,rows};
 }
 return {
  append(op){ensure();if(failBefore){failBefore=false;throw err('transport_unknown');}
   const p=JSON.parse(op.payload),canonical=operation(Number(op.id),p.key,p.value,op.epoch);
   if(canonical.id!==op.id||canonical.payload!==op.payload)throw err('invalid');
   const out=tx(db,()=>{
    const {m}=verified(),existing=find(op.id);
    if(existing){if(existing.payload!==op.payload||existing.epoch!==op.epoch)throw err('conflict');return existing;}
    if(op.epoch!==m.epoch)throw err('stale_epoch');
    const bytes=m.bytes+Buffer.byteLength(op.payload);
    if(m.head>=maxOps||bytes>maxBytes)throw err('quota');
    const r={seq:m.head+1,epoch:op.epoch,id:op.id,payload:op.payload};r.digest=digest(m.digest,r);
    db.prepare('INSERT INTO entries VALUES(?,?,?,?,?)').run(r.seq,r.epoch,r.id,r.payload,r.digest);
    db.prepare('UPDATE meta SET head=?,digest=?,bytes=? WHERE id=1').run(r.seq,r.digest,bytes);return r;
   });
   if(cut){cut=false;online=false;throw err('transport_unknown');}
   if(lost){lost=false;throw err('transport_unknown');}
   return out;
  },
  receipt(id){const {rows}=verified();return rows.find(r=>r.id===id);},
  snapshot:verified,
  // Models a successfully established exclusive new epoch on the independent
  // authority, not a real fencing migration. No local replica may write
  // canonical operations independently in this model.
  rotate(expected){ensure();return tx(db,()=>{const {m}=verified();if(m.epoch!==expected)throw err('stale_epoch');db.prepare('UPDATE meta SET epoch=? WHERE id=1').run(expected+1);return expected+1;});},
  online(v){online=v;},loseAck(){lost=true;},cutAfterAppend(){cut=true;},failBefore(){failBefore=true;},
  corrupt(){db.prepare("UPDATE entries SET payload='{}' WHERE seq=1").run();}
 };
}
function expected(rows){
 const out={};for(const r of rows){const {key,value}=JSON.parse(r.payload);out[key]=value;}
 return Object.entries(out).sort(([a],[b])=>a.localeCompare(b));
}
function replica(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE meta(id INTEGER PRIMARY KEY CHECK(id=1), head INTEGER, digest TEXT);CREATE TABLE data(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 db.prepare('INSERT INTO meta VALUES(1,0,?)').run(zero);
 let online=true;
 const values=()=>db.prepare('SELECT key,value FROM data ORDER BY key').all().map(r=>[r.key,r.value]);
 const state=()=>db.prepare('SELECT head,digest FROM meta WHERE id=1').get();
 return {
  sync({m,rows}){if(!online)throw err('replica_offline');
   return tx(db,()=>{
    const local=state(),prefix=rows.slice(0,local.head);
    if(local.head>m.head||local.digest!==(prefix.at(-1)?.digest??zero)||JSON.stringify(values())!==JSON.stringify(expected(prefix)))throw err('replica_unverified');
    for(const r of rows.slice(local.head)){
     const p=JSON.parse(r.payload);
     db.prepare('INSERT INTO data(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(p.key,p.value);
    }
    db.prepare('UPDATE meta SET head=?,digest=? WHERE id=1').run(m.head,m.digest);
    return {head:m.head,digest:m.digest};
   });
  },online(v){online=v;},values,state,corrupt(){db.prepare("UPDATE data SET value='corrupt'").run();}
 };
}
function relay(j,replicas){
 const protectedResult=()=>({status:'protected',authorityGranted:false,productionEligible:false});
 return {
  recover(name){
   try{const proof=j.snapshot(),applied=replicas[name].sync(proof);return {status:'verified_fixture',head:applied.head,authorityGranted:false,productionEligible:false};}
   catch{return protectedResult();}
  },
  write(name,op){
   // Output statuses deliberately distinguish durable journal from
   // application completion. A lost reply is NOT an instruction to replay.
   try{j.append(op);}catch(e){
    if(['quota','conflict','stale_epoch','invalid'].includes(e.code))return {status:e.code,ack:false};
   }
   let receipt;
   try{receipt=j.receipt(op.id);}catch{return {status:'pending_confirmation',ack:false};}
   if(!receipt||receipt.epoch!==op.epoch||receipt.payload!==op.payload)return {status:'pending_confirmation',ack:false};
   try{
    const applied=replicas[name].sync(j.snapshot());
    if(applied.head<receipt.seq)return {status:'durably_queued_fixture',ack:false};
    return {status:'committed_fixture',ack:true,seq:receipt.seq};
   }catch{return {status:'durably_queued_fixture',ack:false};}
  }
 };
}
function fixture(t,options){
 const j=journal(t,options),replicas=Object.fromEntries(names.map(n=>[n,replica(t)]));return {j,replicas,newRelay:()=>relay(j,replicas)};
}
test('any one surviving application DB catches up missing acknowledged last write from intact independent journal after fresh relay',async t=>{
 for(const survivor of names)await t.test(survivor,st=>{
  const f=fixture(st),old=names.find(n=>n!==survivor),r=f.newRelay();
  assert.equal(r.write(old,operation(1,'song','first')).status,'committed_fixture');
  assert.equal(r.recover(survivor).head,1);
  assert.equal(r.write(old,operation(2,'song','last acknowledged')).ack,true);
  assert.equal(f.replicas[survivor].state().head,1);
  for(const n of names)if(n!==survivor)f.replicas[n].online(false);
  assert.equal(f.j.rotate(1),2);
  const fresh=f.newRelay();assert.equal(fresh.recover(survivor).head,2);
  assert.deepEqual(f.replicas[survivor].values(),[['song','last acknowledged']]);
  assert.equal(fresh.write(survivor,operation(3,'song','old writer',1)).status,'stale_epoch');
  assert.equal(fresh.write(survivor,operation(3,'song','new writer',2)).ack,true);
  assert.equal(fresh.recover(survivor).head,3);assert.deepEqual(f.replicas[survivor].values(),[['song','new writer']]);
 });
});
test('journal outage and combined DB failures cannot report normal recovery or false write acknowledgement',t=>{
 const f=fixture(t),r=f.newRelay();assert.equal(r.write('Neon',operation(1,'song','committed')).ack,true);
 f.j.online(false);assert.equal(f.newRelay().recover('Neon').status,'protected');
 for(const n of names.slice(1))f.replicas[n].online(false);
 assert.equal(f.newRelay().recover('Neon').status,'protected');
 assert.deepEqual(f.newRelay().write('Neon',operation(2,'song','not committed')),{status:'pending_confirmation',ack:false});
 f.j.online(true);assert.equal(f.newRelay().recover('Neon').head,1);
 assert.deepEqual(f.replicas.Neon.values(),[['song','committed']]);
});
test('lost ACK before or after commit, durable queue not falsely application-committed, exact replay',t=>{
 const f=fixture(t),r=f.newRelay(),a=operation(1,'song','one'),b=operation(2,'song','two'),c=operation(3,'song','three');
 f.j.failBefore();assert.equal(r.write('Neon',a).ack,false);assert.equal(f.j.snapshot().m.head,0);
 f.j.loseAck();assert.equal(r.write('Neon',a).ack,true);assert.equal(f.j.snapshot().m.head,1);
 f.j.cutAfterAppend();assert.equal(r.write('Neon',b).status,'pending_confirmation');f.j.online(true);
 const fresh=f.newRelay();assert.equal(fresh.recover('Neon').head,2);assert.equal(fresh.write('Neon',b).seq,2);
 f.replicas.Neon.online(false);assert.deepEqual(fresh.write('Neon',c),{status:'durably_queued_fixture',ack:false});
 assert.equal(f.j.snapshot().m.head,3);assert.equal(fresh.recover('Turso').head,3);
 assert.equal(fresh.write('Turso',operation(3,'song','different')).status,'conflict');assert.equal(f.j.snapshot().m.head,3);
});
test('bounded quota never evicts authoritative operations or acknowledges unavailable capacity',t=>{
 const f=fixture(t,{maxOps:2,maxBytes:100}),r=f.newRelay();
 const a=operation(1,'song','one'),b=operation(2,'song','two');
 assert.equal(r.write('Neon',a).ack,true);assert.equal(r.write('Neon',b).ack,true);
 assert.deepEqual(r.write('Neon',operation(3,'song','three')),{status:'quota',ack:false});
 assert.equal(r.write('Neon',a).seq,1);assert.equal(f.j.snapshot().rows.length,2);
 const g=fixture(t,{maxOps:8,maxBytes:32});assert.deepEqual(g.newRelay().write('Neon',operation(1,'song','x'.repeat(64))),{status:'quota',ack:false});
 assert.equal(g.j.snapshot().m.head,0);
});
test('corrupt survivor or corrupt independent journal cannot be silently overwritten or trusted',t=>{
 const f=fixture(t),r=f.newRelay();assert.equal(r.write('Neon',operation(1,'song','one')).ack,true);
 f.replicas.Neon.corrupt();assert.equal(f.newRelay().recover('Neon').status,'protected');assert.deepEqual(f.replicas.Neon.values(),[['song','corrupt']]);
 f.j.corrupt();assert.equal(f.newRelay().recover('Turso').status,'protected');
 assert.equal(f.newRelay().write('Turso',operation(2,'song','two')).ack,false);
});

test('all application databases offline: journal receipt is queued, not a normal write ACK; later single survivor catches up',t=>{
 const f=fixture(t),r=f.newRelay();for(const n of names)f.replicas[n].online(false);
 const op=operation(1,'song','queued on independent journal');
 assert.deepEqual(r.write('Neon',op),{status:'durably_queued_fixture',ack:false});
 assert.equal(f.j.snapshot().m.head,1);
 for(const n of names)assert.equal(f.newRelay().recover(n).status,'protected');
 f.j.online(false);assert.equal(f.newRelay().write('Turso',operation(2,'song','unconfirmed')).ack,false);
 f.j.online(true);f.replicas.Turso.online(true);assert.equal(f.newRelay().recover('Turso').head,1);
 assert.deepEqual(f.replicas.Turso.values(),[['song','queued on independent journal']]);
});

// Pure conditional gate over a trusted already-verified control certificate.
// No certificate signing/election or hosted qualification is implemented.
// Two merely matching old copies cannot create this trusted committed head.
// Domain availability is correlated; Cloudflare D1, KV and DO count once.
function recoverAfterProviderOutage({certificate,available,qualified,copies,target,replicas}){
 const protectedResult={status:'protected',authorityGranted:false,productionEligible:false};
 const pinned=['Cloudflare','Supabase','Turso'];
 const domainByTarget={'Neon':'Neon','Supabase':'Supabase','Cloudflare D1':'Cloudflare','Turso':'Turso'};
 const targetDomain=Object.hasOwn(domainByTarget,target)?domainByTarget[target]:null;
 if(!targetDomain||available[targetDomain]!==true||qualified[targetDomain]!==true||!replicas||!Object.hasOwn(replicas,target)||typeof replicas[target]?.sync!=='function')return protectedResult;
 if(!certificate||certificate.verified!==true||!Array.isArray(certificate.voters)||
    certificate.voters.length!==2||new Set(certificate.voters).size!==2||
    certificate.voters.some(n=>!pinned.includes(n)||available[n]!==true||qualified[n]!==true)||
    !Number.isSafeInteger(certificate.head)||typeof certificate.digest!=='string')return protectedResult;
 const verified=[];
 for(const domain of pinned){
  if(available[domain]!==true||qualified[domain]!==true||!copies[domain])continue;
  try{const snapshot=copies[domain].snapshot();
   if(snapshot.m.head===certificate.head&&snapshot.m.digest===certificate.digest&&snapshot.m.epoch===certificate.epoch)verified.push(snapshot);
  }catch{}
 }
 // This model conservatively requires two exact independently staged copies
 // as well as a current externally established qualified control quorum.
 if(verified.length<2)return protectedResult;
 try{return {status:'verified_fixture',head:replicas[target].sync(verified[0]).head,target,authorityGranted:false,productionEligible:false};}
 catch{return protectedResult;}
}
test('complete Cloudflare outage: alternative qualified non-Cloudflare control and exact committed journal copies are required',t=>{
 const copies=Object.fromEntries(['Cloudflare','Supabase','Turso'].map(n=>[n,journal(t)]));
 const replicas=Object.fromEntries(names.map(n=>[n,replica(t)])),target=replicas.Supabase,op1=operation(1,'song','first'),op2=operation(2,'song','last committed');
 for(const j of Object.values(copies)){j.append(op1);j.append(op2);}
 target.sync({m:{head:1,digest:copies.Supabase.snapshot().rows[0].digest},rows:copies.Supabase.snapshot().rows.slice(0,1)});
 const {m}=copies.Cloudflare.snapshot();
 // This certificate is synthetic trusted evidence, not derived from
 // two matching snapshots or reachability; production requires a real
 // independent anti-rollback consensus and authorized durable proof.
 const certificate={verified:true,voters:['Supabase','Turso'],head:m.head,digest:m.digest,epoch:m.epoch};
 copies.Cloudflare.online(false);
 const available={Cloudflare:false,Supabase:true,Turso:true,Upstash:true,Render:true};
 const qualified={Cloudflare:true,Supabase:true,Turso:true,Upstash:false,Render:false};
 const args={certificate,available,qualified,copies,target:'Supabase',replicas};
 const result=recoverAfterProviderOutage(args);assert.equal(result.status,'verified_fixture');assert.equal(result.target,'Supabase');
 assert.equal(recoverAfterProviderOutage({...args,target:'Cloudflare D1'}).status,'protected');
 assert.equal(replicas['Cloudflare D1'].state().head,0);
 assert.equal(recoverAfterProviderOutage({...args,target:'Neon'}).status,'protected');
 assert.equal(recoverAfterProviderOutage({...args,target:'Upstash'}).status,'protected');
 assert.equal(recoverAfterProviderOutage({...args,target:'Turso',qualified:{...qualified,Turso:false}}).status,'protected');
 assert.equal(replicas.Turso.state().head,0);
 assert.deepEqual(target.values(),[['song','last committed']]);
 assert.equal(recoverAfterProviderOutage({...args,available:{...available,Turso:false}}).status,'protected');
 assert.equal(recoverAfterProviderOutage({...args,certificate:{...certificate,voters:['Supabase','Upstash']}}).status,'protected');
 assert.equal(recoverAfterProviderOutage({...args,certificate:{...certificate,voters:['Supabase','Render']}}).status,'protected');
 assert.equal(recoverAfterProviderOutage({...args,certificate:null}).status,'protected');
 assert.equal(recoverAfterProviderOutage({...args,certificate:{...certificate,verified:false}}).status,'protected');
 // A control quorum alone is insufficient if exact committed journal
 // payload was not retained. Corruption or stale copy cannot be promoted.
 const stale=journal(t);stale.append(op1);
 assert.equal(recoverAfterProviderOutage({...args,copies:{...copies,Turso:stale}}).status,'protected');
 copies.Turso.corrupt();assert.equal(recoverAfterProviderOutage(args).status,'protected');
});

