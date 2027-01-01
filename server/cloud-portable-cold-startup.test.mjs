import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import http from 'node:http';
import {createPortableColdStartup} from './cloud-portable-cold-startup.mjs';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import portable from './cloud-portable.js';
import fences from './cloud-sqlite-fence.js';
import {servePortableHttp} from './cloud-portable-http.mjs';
import relayRoutes from './relay-data-http.js';
import cal from './calendar-neon.js';
import coldEntry from './cloud-independent-cold-entry.js';


const h=x=>createHash('sha256').update(x).digest('hex'),wire=x=>Buffer.from(JSON.stringify(x));
const namespace=h('fictional-namespace'),migrationId=h('fictional-retirement-migration'),transferId=h('fictional-transfer'),priorEpoch='10',epoch='11';
const token='synthetic-owner-abcdefghijkl',pcCode='fictional-pc-code',room=cal.roomKey(token),backupRoom=h('companion-backup|'+token),keyId=h('already-retained-vapid-public-key');
const device={id:'0123456789abcdef',hash:h('paired-proof'),token,created:1,lastSeen:2,name:'Fixture owner',paused:false,calendar:true,profile:'viewer'};
const layoutRoom=h('fictional-layout-owner-scope'),layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const seed={ytmr_phone_layout_v1:[{room:layoutRoom,layout:JSON.stringify(layout),updated:'9007199254740993',lease_until:null}],ytmr_devices_v1:[{id:device.id,data:JSON.stringify(device)}],ytmr_companion_backup_v1:[{room:backupRoom,envelope:'YWJj',updated:'1700000000000'}]};
async function native(t,owner,readAuthority){
 if(['Neon','Supabase'].includes(owner)){
  const a=await pgV3Fixture({namespace,provider:owner,priorEpoch,revision:'8',seed,readAuthority});t.after(()=>a.close());
  const g=await a.inspect();return {adapter:a,checkpoint:{revision:g.revision,digest:g.digest,schema:1,tables:18}};
 }
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const dialect=owner==='Turso'?'turso':'d1',ddl=sqliteV3FixtureSchema(dialect),base=portable.migration(portable.schemaVersion,dialect);
 for(const x of base)db.exec(x.sql);
 for(const [name,rows] of Object.entries(seed))for(const row of rows){const op=portable.statements(dialect,name).upsert(row);db.prepare(op.sql).all(...op.params);}
 for(const x of ddl.slice(base.length))db.exec(x.sql);
 db.prepare('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)').run(namespace,owner);
 db.prepare('UPDATE '+fences.GUARD+' SET epoch=CAST(? AS INTEGER),revision=8').run(priorEpoch);
 const runAtomic=async batch=>{
  db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}
  catch(e){db.exec('ROLLBACK');throw e;}
 };
 const adapter=sqliteV3Fixture({namespace,provider:owner,runAtomic,readAuthority}),captured=await adapter.captureFixtureCheckpoint();
 db.prepare('UPDATE '+fences.GUARD+' SET digest=?').run(captured.p.digest);
 return {adapter,checkpoint:captured.p};
}
async function fixture(t,owner){
 let phase='pending',claim,projection,leaseSignature,headSignature,now=Date.now(),deny=false;
 const lease=generateKeyPairSync('ed25519'),head=generateKeyPairSync('ed25519');
 const read=async()=>{
  if(!projection||deny||!verify(null,wire(projection),lease.publicKey,leaseSignature)||
    !verify(null,wire([projection.namespace,projection.owner,projection.headDigest,projection.nativeFloor]),head.publicKey,headSignature))throw Error('Independent proof unconfirmed');
  return structuredClone(projection);
 };
 const authority=async()=>{
  if(phase==='active'){const p=await read();if(now>=p.expiresAt)throw Error('Lease expired');}
  return {version:3,namespace,phase,epoch,owner,legacy:{migrationId},transfer:{id:transferId,priorEpoch,checkpoint:claim.checkpoint}};
 };
 const {adapter,checkpoint}=await native(t,owner,authority);
 claim={namespace,migrationId,epoch,transferId,target:owner,priorEpoch,checkpoint};
 await adapter.activate(claim);phase='active';
 const pin={namespace,owner,resourceDigest:h('physical-'+owner),retirementDigest:h('terminal-retirement'),authorityDigest:h('independent-current-authority'),headDigest:h('exact-accepted-head-'+checkpoint.digest),leaseId:h('immutable-lease-'+owner)};
 projection={...pin,claim,nativeFloor:checkpoint,notBefore:now-10000,expiresAt:now+240000};
 leaseSignature=sign(null,wire(projection),lease.privateKey);
 headSignature=sign(null,wire([projection.namespace,projection.owner,projection.headDigest,projection.nativeFloor]),head.privateKey);
 const all=['Neon','Supabase','Cloudflare D1','Turso'],calls=[];
 const map=Object.fromEntries(all.map(p=>[p,p===owner?adapter:new Proxy({}, {get(){calls.push('forbidden:'+p);throw Error('Other provider unavailable');}})]));
 const used=[];
 const bound=Object.freeze({...map[owner],invoke(c,n,args){used.push(n);return adapter.invoke(c,n,args);}});
 const make=()=>createPortableColdStartup({pin,adapter:bound,readVerifiedAuthority:read,pushKeyId:keyId,pcCode:()=>pcCode,calendarSecure:()=>true,now:()=>now,onRawQuery:()=>assert.fail('raw query used')});
 const advance=ms=>now+=ms;
 return {make,calls,used,adapter,checkpoint,claim,pin,advance,deny:()=>deny=true,tamper:()=>{projection.nativeFloor={...projection.nativeFloor,revision:'9'};},current:()=>now};
}
function backupReq(now,action){
 const data=Buffer.from(JSON.stringify({token,action,...(action==='put'?{envelope:'ZGVm'}:{})})),ts=String(now),nonce=randomBytes(16).toString('hex');
 const proof=createHmac('sha256',pcCode).update('companion-backup|'+ts+'|'+nonce+'|'+h(data)).digest('hex');
 return {data,headers:{'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof,'Content-Type':'application/json'}};
}
async function route(t,runtime,now,action='get'){
 const server=http.createServer((req,res)=>void servePortableHttp({runtime,req,res,handle:(services,q,r)=>relayRoutes.dispatchRelayDataRequest({route:relayRoutes.classifyRelayDataRequest(q),services,req:q,res:r,calendarSecure:()=>true,notFound:()=>assert.fail('unexpected route')})}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const request=backupReq(now,action);
 try{const result=await fetch('http://127.0.0.1:'+server.address().port+'/companion-backup/v1',{method:'POST',headers:request.headers,body:request.data});
  return {status:result.status,body:await result.text()};
 }finally{await new Promise(r=>server.close(r));}
}
const all=['Neon','Supabase','Cloudflare D1','Turso'];
for(const owner of all)test(owner+' cold relay read-ready only with exact independently signed incumbent/head and all other DBs unavailable',async t=>{
 const f=await fixture(t,owner),first=f.make(),state=await first.runtime.startup();
 assert.equal(state.status,'read_only_fixture_verified');assert.equal(state.owner,owner);assert.equal(state.authorityVerified,true);assert.equal(state.authorizationReady,false);assert.equal(state.servicesReady,false);assert.equal(Object.keys(state.serviceReadiness).length,9);
 assert.equal(state.serviceReadiness.system,'journal_start_required');assert.equal(state.serviceReadiness.ops,'journal_start_required');
 assert.deepEqual(f.calls,[]);assert.equal((await f.adapter.inspect()).revision,f.checkpoint.revision);
 const sent=[],closed=[],host=first.createHost({closeSocket:(s)=>closed.push(s),send:(s,data)=>{sent.push({s,data});return true;}});
 assert.equal(await host.refresh(),true);assert.equal(first.runtime.status().authorizationReady,true);assert.equal(first.runtime.status().serviceReadiness.cloudCalendar,'snapshot_verified');
 const socket={},guest={},auth=async s=>{const d=await s.cloudDevices.lookup(device.id);return d?.hash===device.hash&&d.token===token;};
 assert.equal(await host.admit(guest,{authenticate:auth,authorize:async()=>false}),null);
 const ticket=await host.admit(socket,{authenticate:auth,authorize:auth});assert(ticket);
 assert.equal(await host.sendVerified(ticket,s=>s.phoneLayout.load(room)),true);assert.deepEqual(sent.at(-1).data,{layout:null});
 const got=await route(t,first.runtime,f.current());assert.equal(got.status,200);assert.deepEqual(JSON.parse(got.body),{envelope:'YWJj',updated:1700000000000});
 const put=await route(t,first.runtime,f.current(),'put');assert.equal(put.status,503);assert.equal((await f.adapter.inspect()).revision,f.checkpoint.revision);
 // Cold Render process recreation reuses only the independently verified
 // proof and one existing active native store, never cached host/session IDs.
 await first.runtime.close();assert(closed.includes(socket));const second=f.make();assert.equal((await second.runtime.startup()).status,'read_only_fixture_verified');
 const again=await route(t,second.runtime,f.current());assert.equal(again.status,200);assert.equal((await f.adapter.inspect()).revision,f.checkpoint.revision);
 assert.deepEqual(f.calls,[]);assert(!f.used.some(n=>['startRelay','flushSystem','flushOps','pruneActivity','loadCalendar','loadNotificationKey','loadSubscriptions','readLayoutLease','putCompanionBackup'].includes(n)));
 f.advance(250000);assert.equal(second.runtime.status().status,'protected');assert.equal((await route(t,second.runtime,f.current())).status,503);
 await second.runtime.close();
});
test('missing independent proof or signed head mutation blocks before any named operation',async t=>{
 const f=await fixture(t,'Cloudflare D1');f.tamper();const c=f.make();assert.equal((await c.runtime.startup()).status,'protected');assert.deepEqual(f.used,[]);assert.deepEqual(f.calls,[]);
});

test('valid independent signatures for a stale accepted native floor cannot start an authorization registry',async t=>{
 const f=await fixture(t,'Cloudflare D1');await f.adapter.invoke(f.claim,'savePreferences',[{scope:room,data:'{}'}]);
 const c=f.make();assert.equal((await c.runtime.startup()).status,'protected');assert.deepEqual(f.used,[]);assert.deepEqual(f.calls,[]);
});
test('loss of independent proof during an authenticated scoped read discards payload and invalidates host sessions',async t=>{
 const f=await fixture(t,'Turso'),c=f.make();assert.equal((await c.runtime.startup()).authorityVerified,true);
 const closed=[],sent=[],host=c.createHost({closeSocket:s=>closed.push(s),send:(s,d)=>{sent.push(d);return true;}});assert(await host.refresh());
 const socket={},auth=async s=>(await s.cloudDevices.lookup(device.id))?.hash===device.hash;const ticket=await host.admit(socket,{authenticate:auth,authorize:auth});assert(ticket);
 const delivered=await host.sendVerified(ticket,async s=>{const data=await s.phoneLayout.load(room);f.deny();return data;});
 assert.equal(delivered,false);assert.deepEqual(sent,[]);assert(closed.includes(socket));assert.equal(c.runtime.status().authorityVerified,false);
});

test('actual independent owner layout boundary reads only exact current opaque host scope; no legacy fallback or stale response',async t=>{
 const f=await fixture(t,'Turso'),c=f.make();assert.equal((await c.runtime.startup()).authorityVerified,true);
 const sent=[],closed=[];let owner=true;const current=()=>owner;
 const entry=coldEntry.createFixtureIndependentOwnerLayoutEntry({createHost:c.createHost,send:(ws,data)=>{sent.push({ws,data});return true;},closeSocket:ws=>closed.push(ws)});
 assert(await entry.refresh());const ws={},guest={},auth=async s=>(await s.cloudDevices.lookup(device.id))?.hash===device.hash;
 assert.equal(await entry.bindOwner({ws:guest,roomScope:layoutRoom,stillOwner:()=>false,authenticate:auth,authorize:auth}),false);
 assert.equal(await entry.bindOwner({ws,roomScope:layoutRoom,stillOwner:current,authenticate:auth,authorize:auth}),true);
 assert.equal(await entry.loadOwnerLayout({ws,roomScope:room,request:'wrong-scope',stillOwner:current}),false);assert.equal(sent.length,0);
 assert.equal(await entry.loadOwnerLayout({ws,roomScope:layoutRoom,request:'layout-read',stillOwner:current}),true);
 assert.equal(sent.at(-1).ws,ws);assert.equal(sent.at(-1).data.request,'layout-read');assert.deepEqual(sent.at(-1).data.layout,layout);
 assert.equal(sent.at(-1).data.updated,null);assert.equal(sent.at(-1).data.version,'9007199254740993');assert.equal(sent.at(-1).data.expectedVersionSupported,true);
 owner=false;assert.equal(await entry.loadOwnerLayout({ws,roomScope:layoutRoom,request:'revoked',stillOwner:current}),false);assert.equal(sent.length,1);
 assert.equal((await f.adapter.inspect()).revision,f.checkpoint.revision);assert.deepEqual(f.calls,[]);assert(!f.used.includes('readLayoutLease'));
 entry.removeSocket(ws);await c.runtime.close();
});
test('actual production entry cannot accept fixture or configured authority injection and never answers owner read',async()=>{
 const entry=coldEntry.createProductionIndependentColdEntry();assert.equal(entry.productionEligible,false);assert.equal(entry.status().authorityVerified,false);
 assert.throws(()=>coldEntry.createProductionIndependentColdEntry({host:{},verified:true}),e=>e.code==='INDEPENDENT_AUTHORITY_UNQUALIFIED');
 await assert.rejects(entry.startup(),e=>e.code==='INDEPENDENT_AUTHORITY_UNQUALIFIED');
 assert.equal(await entry.loadOwnerLayout({ws:{},roomScope:layoutRoom,request:'read',stillOwner:()=>true}),false);
});

test('owner loss at the final same-turn socket delivery cannot leak proof-gated layout',async t=>{
 const f=await fixture(t,'Cloudflare D1'),c=f.make();assert.equal((await c.runtime.startup()).authorityVerified,true);
 let owner=true,sent=0;const stillOwner=()=>owner,createHost=opts=>c.createHost({...opts,send:(ws,data)=>{owner=false;return opts.send(ws,data);}});
 const entry=coldEntry.createFixtureIndependentOwnerLayoutEntry({createHost,send:()=>{sent++;return true;},closeSocket:()=>{}});
 assert(await entry.refresh());const ws={},auth=async s=>(await s.cloudDevices.lookup(device.id))?.hash===device.hash;
 assert(await entry.bindOwner({ws,roomScope:layoutRoom,stillOwner,authenticate:auth,authorize:auth}));
 assert.equal(await entry.loadOwnerLayout({ws,roomScope:layoutRoom,request:'last-turn',stillOwner}),false);assert.equal(sent,0);
 await c.runtime.close();
});
