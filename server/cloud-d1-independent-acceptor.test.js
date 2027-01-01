'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createD1,d1EndpointIdentity}=require('./cloudflare-d1');
const {d1NativeResourceDigests}=require('./cloudflare-preflight');
const {createD1IndependentAcceptor}=require('./cloud-d1-independent-acceptor');
const {inventory,mirror,provision}=require('./cloud-checkpoints');
const {migration,schemaVersion,statements}=require('./cloud-portable');
const h=x=>x.repeat(64),account='0'.repeat(32),database='11111111-1111-4111-8111-111111111111';
const identity={version:1,namespace:h('a'),generation:h('b'),membershipDigest:h('c'),pinDigest:h('d'),slot:h('e'),provider:'Cloudflare D1',domain:'Cloudflare',voterId:h('1'),...d1NativeResourceDigests(account,database)};
const empty=JSON.stringify({slot:identity.slot,domain:identity.domain,voterId:identity.voterId,promise:null,accepted:null});
const ballot=(round,proposer='2')=>({round:String(round),proposer:h(proposer)});
const value='canonical-encrypted-candidate',other='different-encrypted-candidate';
const table='coordination_private_acceptor_state';
const DDL='CREATE TABLE '+table+' (slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL) WITHOUT ROWID';
function local(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(DDL);db.prepare('INSERT INTO '+table+' VALUES(?,?,?)').run(identity.slot,JSON.stringify(identity),empty);
 let primary=true,lose=false,verified=true,allow=true,beforeUpdate=null;
 const calls=[],reserves=[];
 const endpoint=createD1({CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_D1_DATABASE_ID:database,CLOUDFLARE_API_TOKEN:'synthetic-local-token'},async(url,init)=>{
  assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+database+'/query');assert.equal(init.headers.Authorization,'Bearer synthetic-local-token');
  const {sql,params}=JSON.parse(init.body);calls.push(sql);
  if(sql.startsWith('UPDATE')&&beforeUpdate){const fn=beforeUpdate;beforeUpdate=null;fn(db);}
  const rows=db.prepare(sql).all(...params); // actual native SQLite CAS and metadata checks, no simulated SQL results
  if(sql.startsWith('UPDATE')&&lose){lose=false;throw Error('Synthetic post-commit disconnect');}
  const meta=primary===null?{}:{served_by_primary:primary};
  return Response.json({success:true,result:[{success:true,results:rows,meta}]});
 });
 const make=(floor=empty,ext={})=>createD1IndependentAcceptor({endpoint,identity,retainedStateRaw:floor,verifyIndependentFloor:async p=>verified&&p.identity.voterId===identity.voterId,validateCandidate:v=>[value,other].includes(v),reserve:async e=>{reserves.push(e);return allow;},...ext});
 const run=async batch=>{db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}};
 return {db,endpoint,make,calls,reserves,shadow:{provider:'d1',run},beforeUpdate(fn){beforeUpdate=fn;},lose(){lose=true;},primary(x){primary=x;},denyProof(){verified=false;},denyBudget(){allow=false;}};
}
test('actual SQLite native D1 conditional acceptor, idempotence and monotonic votes through current REST transport',async t=>{
 const f=local(t),a=f.make();
 assert.equal(await a.read(),empty);assert.equal(JSON.parse(await a.prepare(ballot(1))).promise.round,'1');
 const accepted=await a.accept(ballot(1),value);
 assert.equal(JSON.parse(accepted).accepted.value,value);
 const n=f.calls.filter(x=>x.startsWith('UPDATE')).length;
 assert.equal(await a.accept(ballot(1),value),accepted);assert.equal(await a.prepare(ballot(1,'1')),null);
 assert.equal(f.calls.filter(x=>x.startsWith('UPDATE')).length,n);
 assert.equal(JSON.parse(await a.prepare(ballot(2))).accepted.value,value);assert.equal(await a.accept(ballot(1),other),null);
 assert.equal(a.productionEligible,false);assert.equal(a.applicationAck,false);assert.equal(a.authorityGranted,false);
 assert(f.reserves.every(e=>e.maxRequests===(e.operation==='read'?1:3)&&e.maxMutationRequests===(e.operation==='read'?0:1)));
 assert(!f.calls.some(x=>/^CREATE|^INSERT|^DELETE|^DROP/.test(x)));
});
test('unknown native COMMIT and concurrent CAS never resend; exact primary readback and cold floor protect accepted vote',async t=>{
 const f=local(t),a=f.make();await a.prepare(ballot(1));f.lose();
 const n=f.calls.length;await assert.rejects(a.accept(ballot(1),value),/D1 database request failed/);
 assert.equal(f.calls.slice(n).filter(x=>x.startsWith('UPDATE')).length,1);
 const committed=await a.read();assert.equal(JSON.parse(committed).accepted.value,value);
 const b=f.make(committed);const advanced=JSON.stringify({...JSON.parse(committed),promise:ballot(3)});
 f.beforeUpdate(db=>db.prepare('UPDATE '+table+' SET state_raw=?').run(advanced));
 const before=f.calls.length;await assert.rejects(b.prepare(ballot(2)),/unavailable/);
 assert.equal(f.calls.slice(before).filter(x=>x.startsWith('UPDATE')).length,1);
 assert.equal(await b.read(),advanced);
 assert.equal(await b.accept(ballot(2),other),null);
 await b.accept(ballot(3),value);
 const current=await b.read();
 const fresh=f.make(current);f.db.prepare('UPDATE '+table+' SET state_raw=?').run(empty);
 await assert.rejects(fresh.read(),{code:'DECREE_CONFLICT'});
 assert.throws(()=>f.make(empty,{endpoint:()=>[]}),/unavailable/);
 assert.throws(()=>f.make(empty,{identity:{...identity,databaseDigest:h('9')}}),/unavailable/);
});
test('absent primary metadata, stale proof or no budget never authorize a D1 vote or use dummy writes',async t=>{
 const f=local(t),a=f.make();f.primary(null);
 await assert.rejects(a.prepare(ballot(1)),/unavailable/);assert.equal(f.calls.length,1);assert.match(f.calls[0],/^SELECT/);
 f.primary(false);await assert.rejects(a.read(),/unavailable/);
 f.primary(true);f.denyProof();const n=f.calls.length;await assert.rejects(a.prepare(ballot(1)),/unavailable/);assert.equal(f.calls.length,n);
 const g=local(t),b=g.make();g.denyBudget();await assert.rejects(b.prepare(ballot(1)),/unavailable/);assert.equal(g.calls.length,0);
 assert.deepEqual(d1EndpointIdentity(f.endpoint),d1NativeResourceDigests(account,database));assert.equal(d1EndpointIdentity(()=>[]),null);
});
test('fixed exact native DDL and identity guard reject a racing trigger, no auto-provision or arbitrary SQL',async t=>{
 const f=local(t),a=f.make();
 f.beforeUpdate(db=>db.exec('CREATE TRIGGER voter_bad AFTER UPDATE ON '+table+' BEGIN SELECT 1; END'));
 await assert.rejects(a.prepare(ballot(1)),{code:'DECREE_CONFLICT'});
 assert.equal(f.db.prepare('SELECT state_raw FROM '+table).get().state_raw,empty);
 const g=local(t),b=g.make();g.db.prepare('UPDATE '+table+' SET identity_raw=?').run(JSON.stringify({...identity,voterId:h('9')}));
 await assert.rejects(b.read(),{code:'DECREE_CONFLICT'});
 const c=g.make();g.db.exec('DELETE FROM '+table);await assert.rejects(c.read(),{code:'DECREE_CONFLICT'});
 const k=local(t),d=k.make();await d.prepare(ballot(1));await d.accept(ballot(1),value);await assert.rejects(d.accept(ballot(1),other),{code:'DECREE_CONFLICT'});await assert.rejects(d.read(),{code:'DECREE_CONFLICT'});
});
test('actual legacy D1 shadow inventory and copy exclude distinct independent voter rows',async t=>{
 const source=local(t),target=local(t),a=source.make(),b=target.make();
 for(const f of [source,target]){for(const op of migration(undefined,'d1'))f.db.exec(op.sql);for(const op of provision())f.db.exec(op.sql);}
 const app='ytmr_device_activity_v1',row={id:'synthetic',room_key:'room',at_ms:'123',data:'{"test":true}'};
 await source.shadow.run([statements('d1',app).upsert(row)]);
 await a.prepare(ballot(1));await a.accept(ballot(1),value);
 await b.prepare(ballot(7));await b.accept(ballot(7),other);
 const prior=[await a.read(),await b.read()];
 const i=await inventory(source.shadow);
 const p={ready:true,epoch:'1',cursor:'1',digest:i.digest,schema:schemaVersion};
 const done=await mirror({source:source.shadow,target:target.shadow,proof:p,confirm:async()=>true});
 assert.equal(done.tables,18);assert.equal((await inventory(target.shadow)).digest,i.digest);
 assert.equal(await a.read(),prior[0]);assert.equal(await b.read(),prior[1]);
 assert.equal(target.db.prepare('SELECT count(*) AS n FROM '+app).get().n,1);
});
