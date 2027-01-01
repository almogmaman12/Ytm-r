// Actual local Workerd D1 binding executes the production REST acceptor SQL.
// Only the cloud HTTP boundary is simulated; no real credentials/provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import d1 from '../cloudflare-d1.js';
import observer from '../cloudflare-preflight.js';
import acceptor from '../cloud-d1-independent-acceptor.js';
const {createD1}=d1,{d1NativeResourceDigests}=observer,{createD1IndependentAcceptor}=acceptor;
const h=x=>x.repeat(64),account='0'.repeat(32),database='11111111-1111-4111-8111-111111111111';
const identity={version:1,namespace:h('a'),generation:h('b'),membershipDigest:h('c'),pinDigest:h('d'),slot:h('e'),provider:'Cloudflare D1',domain:'Cloudflare',voterId:h('1'),...d1NativeResourceDigests(account,database)};
const empty=JSON.stringify({slot:identity.slot,domain:identity.domain,voterId:identity.voterId,promise:null,accepted:null});
const ballot=(round,proposer='2')=>({round:String(round),proposer:h(proposer)});
const value='canonical-encrypted-candidate',other='different-encrypted-candidate';
const table='coordination_private_acceptor_state',ddl='CREATE TABLE '+table+' (slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL) WITHOUT ROWID';
test('actual local first-primary D1 binding executes exact independent voter SQL with native result metadata and no fallback', {timeout:30000},async()=>{
 const mf=new Miniflare(convertV4MiniflareOptions({name:'local-voter',modules:true,script:'export default {fetch(){return new Response("local only")}}',compatibilityDate:'2026-12-25',d1Databases:{DB:database},telemetry:{enabled:false}}));
 try{
  const db=await mf.getD1Database('DB'),s=db.withSession('first-primary');
  await s.prepare(ddl).run();await s.prepare('INSERT INTO '+table+' VALUES(?,?,?)').bind(identity.slot,JSON.stringify(identity),empty).run();
  let writes=0,reads=0,lose=false;const native=[];
  const endpoint=createD1({CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_D1_DATABASE_ID:database,CLOUDFLARE_API_TOKEN:'synthetic-local-token'},async(url,init)=>{
   assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+database+'/query');
   const {sql,params}=JSON.parse(init.body);
   const r=await db.withSession('first-primary').prepare(sql).bind(...params).all();
   assert.equal(r.meta.served_by_primary,true);native.push(r.meta);
   if(sql.startsWith('UPDATE')){writes++;if(lose){lose=false;throw Error('Synthetic lost REST ACK after actual D1 update');}}
   else{assert.match(sql,/^SELECT/);reads++;}
   return Response.json({success:true,result:[r]});
  });
  const make=floor=>createD1IndependentAcceptor({endpoint,identity,retainedStateRaw:floor,verifyIndependentFloor:async()=>true,validateCandidate:v=>[value,other].includes(v),reserve:async()=>true});
  const a=make(empty);assert.equal(await a.read(),empty);await a.prepare(ballot(1));lose=true;
  await assert.rejects(a.accept(ballot(1),value),/D1 database request failed/);assert.equal(writes,2);
  const committed=await a.read();assert.equal(JSON.parse(committed).accepted.value,value);
  const b=make(committed);await b.prepare(ballot(2));assert.equal(await a.accept(ballot(1),other),null);
  assert.equal(JSON.parse(await b.accept(ballot(2),value)).accepted.value,value);
  assert.equal(writes,4);assert(reads>=8);assert(native.every(m=>m.served_by_primary===true&&Number.isSafeInteger(m.rows_read)&&Number.isSafeInteger(m.rows_written)));
  console.log(JSON.stringify({localWorkerdOnly:true,hostedCertification:false,readRequests:reads,writeRequests:writes,nativePrimaryMetadataVerified:true}));
 }finally{await mf.dispose();}
});
