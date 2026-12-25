import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {wrapWitness,isolatedJournalTransportContract as transport} from '../cloud-witness-journal.mjs';
const namespace='a'.repeat(64),migrationId='b'.repeat(64),legacyWitnessDigest='c'.repeat(64),migrationWitnessDigest='d'.repeat(64),retiredWitnessDigest='9'.repeat(64);
const cp={revision:'100',digest:'e'.repeat(64),schema:1,tables:18};
const initial={
  version:3,namespace,index:'1',phase:'migration_read_only',epoch:'20',owner:null,
  legacy:{migrationId,witnessDigest:legacyWitnessDigest,migrationWitnessDigest,retiredWitnessDigest,source:'Supabase',epoch:'19',checkpoint:cp},
  retirement:null,checkpoint:cp,transfer:null
};
const mkFloor=name=>({epoch:'20',phase:'retired_v2:'+migrationId,checkpointDigest:cp.digest,proofDigest:createHash('sha256').update(name).digest('hex')});
const retired={...initial,index:'2',phase:'retired_read_only',retirement:{namespace,migrationId,legacyWitnessDigest,migrationWitnessDigest,retiredWitnessDigest,legacySource:'Supabase',
  legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:{Neon:mkFloor('Neon'),Supabase:mkFloor('Supabase')}}};
const pending=(target,nonce)=>({...retired,index:'3',phase:'pending',epoch:'21',owner:target,transfer:{id:nonce.repeat(64),from:null,target,priorEpoch:'20',checkpoint:cp}});
const raw=x=>JSON.stringify(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
const pointer=x=>({index:x.index,epoch:x.epoch,digest:digest(raw(x)),raw:raw(x)});
const initialJournal={version:1,namespace,sequence:'1',phase:'committed',committed:pointer(initial),proposal:null};

import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
// Deliberately local-only inline fixture. No HTTP route or deployment entry point.
const script=`
export class WitnessFixture {
  constructor(ctx){this.sql=ctx.storage.sql;}
  async fetch(req){
    if(req.method!=='POST')return new Response(null,{status:405});
    const path=new URL(req.url).pathname,b=await req.json(),text=x=>typeof x==='string'&&new TextEncoder().encode(x).length<=16384;
    if(path==='/fixture-init'){
      if(!text(b.raw))return new Response(null,{status:400});
      this.sql.exec('CREATE TABLE IF NOT EXISTS witness(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
      const c=this.sql.exec('INSERT INTO witness VALUES(1,?) ON CONFLICT(id) DO NOTHING',b.raw);
      return Response.json({inserted:c.rowsWritten===1});
    }
    if(path==='/read'){
      const row=this.sql.exec('SELECT raw FROM witness WHERE id=1').toArray()[0];
      return row?Response.json({raw:row.raw}):new Response(null,{status:404});
    }
    if(path==='/cas'){
      if(!text(b.before)||!text(b.after))return new Response(null,{status:400});
      const c=this.sql.exec('UPDATE witness SET raw=? WHERE id=1 AND raw=?',b.after,b.before);
      return Response.json({changed:c.rowsWritten===1});
    }
    return new Response(null,{status:404});
  }
}
export default {fetch(){return new Response(null,{status:404});}};
`;
test('actual local Workerd DO CAS plus separate persistent SQLite journal preserves one authority across restart and failures',async()=>{
  const aDir=await mkdtemp(join(tmpdir(),'ytmr-authority-do-')),jDir=await mkdtemp(join(tmpdir(),'ytmr-independent-journal-'));
  const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-witness-local-fixture',modules:true,script,compatibilityDate:'2026-12-25',
    durableObjects:{AUTHORITY_FIXTURE:{className:'WitnessFixture',useSQLite:true}},resourcePersistencePath:aDir,telemetry:{enabled:false}}));
  let mf=start(),stub,db=new DatabaseSync(join(jDir,'journal.sqlite')),aCalls=0,jCalls=0,aFail=false,aLose=false,jOffline=false,jLose=new Set(),jFail=new Set(),jCut=false;
  db.exec('CREATE TABLE fixture(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
  db.prepare('INSERT INTO fixture VALUES(1,?)').run(raw(initialJournal));
  const bind=async()=>{const ns=await mf.getDurableObjectNamespace('AUTHORITY_FIXTURE');stub=ns.get(ns.idFromName('isolated-authority'));return ns;};
  const call=async(path,body,target=stub)=>{const r=await target.fetch('https://fixture.invalid'+path,{method:'POST',body:JSON.stringify(body)});assert.equal(r.status,200);return r.json();};
  const A={namespace,transport,failureDomain:'local-workerd-sqlite-do',async read(){return (await call('/read',{})).raw;},
    async cas(before,after){++aCalls;if(aFail){aFail=false;throw Error('synthetic failure before dispatch');}const r=await call('/cas',{before,after});
      if(aLose&&r.changed){aLose=false;throw Error('synthetic lost acknowledgement after actual committed CAS');}return r.changed;}};
  const jr=()=>db.prepare('SELECT raw FROM fixture WHERE id=1').get().raw;
  const J={namespace,transport,failureDomain:'separate-local-sqlite-file',async read(){if(jOffline)throw Error('synthetic journal unavailable');return jr();},
    async cas(before,after){if(jOffline)throw Error('synthetic journal unavailable');const n=++jCalls;if(jFail.delete(n))throw Error('synthetic journal write failure');
      const changed=db.prepare('UPDATE fixture SET raw=? WHERE id=1 AND raw=?').run(after,before).changes===1;
      if(changed&&jCut){jCut=false;jOffline=true;}
      if(jLose.delete(n))throw Error('synthetic lost journal ACK');return changed;}};
  let allow=false,prior=null,proposal=null,proofs=0;
  const make=()=>wrapWitness({namespace,authorityStore:A,journalStore:J,verifyPending:async p=>{
    proofs++;return allow&&p.namespace===namespace&&p.before===prior&&p.after===proposal&&p.beforeDigest===digest(prior)&&p.afterDigest===digest(proposal);
  }});
  try{
    const ns=await bind();
    assert.deepEqual(await call('/fixture-init',{raw:raw(initial)}),{inserted:true});
    assert.deepEqual(await call('/fixture-init',{raw:'different'}),{inserted:false});
    assert.equal(await A.read(),raw(initial));
    assert.equal((await mf.dispatchFetch('https://fixture.invalid/read',{method:'POST',body:'{}'})).status,404);
    // Independent transport race cannot bypass this journal: separate test DO.
    const race=ns.get(ns.idFromName('raw-cas-race'));
    await call('/fixture-init',{raw:'before'},race);
    const rr=await Promise.all([call('/cas',{before:'before',after:'a'},race),call('/cas',{before:'before',after:'b'},race)]);
    assert.equal(rr.filter(x=>x.changed===true).length,1);
    assert.equal((await call('/read',{},race)).raw,rr[0].changed?'a':'b');
    let w=make();jLose.add(1);aLose=true;jLose.add(2);
    assert.equal(await w.cas(raw(initial),raw(retired)),true);
    assert.equal(aCalls,1);assert.equal(jCalls,2);
    const p=pending('Turso','1'),q=pending('Cloudflare D1','2');
    const raced=await Promise.allSettled([make().cas(raw(retired),raw(p)),make().cas(raw(retired),raw(q))]);
    assert.equal(raced.filter(x=>x.status==='fulfilled'&&x.value===true).length,1);assert.equal(aCalls,2);
    const winner=JSON.parse(await A.read());assert.equal(JSON.parse(jr()).committed.raw,raw(winner));
    await mf.dispose();db.close();mf=start();db=new DatabaseSync(join(jDir,'journal.sqlite'));await bind();w=make();
    assert.equal(await w.read(),raw(winner));assert.equal(JSON.parse(jr()).phase,'committed');
    const active={...winner,index:'4',phase:'active'},sealed={...active,index:'5',phase:'sealed',checkpoint:{...cp,revision:'101',digest:'f'.repeat(64)}};
    // Failure before authority dispatch leaves exact pending proposal.
    aFail=true;await assert.rejects(w.cas(raw(winner),raw(active)),/unconfirmed/);
    assert.equal(await A.read(),raw(winner));assert.equal(JSON.parse(jr()).phase,'pending');
    const before=aCalls;await assert.rejects(make().read(),/pending/);
    await assert.rejects(make().recoverPending(),/evidence unverified/);assert.equal(aCalls,before);
    prior=raw(winner);proposal=raw(active);allow=true;aLose=true;
    assert.equal((await make().recoverPending()).status,'confirmed');assert.equal(await A.read(),raw(active));
    assert.equal(JSON.parse(jr()).phase,'committed');assert.equal(proofs,2);
    jOffline=true;const aBefore=aCalls;await assert.rejects(make().cas(raw(active),raw(sealed)));assert.equal(aCalls,aBefore);
    jOffline=false;jCut=true;await assert.rejects(make().cas(raw(active),raw(sealed)));assert.equal(aCalls,aBefore);assert.equal(JSON.parse(jr()).phase,'pending');
    await mf.dispose();db.close();mf=start();db=new DatabaseSync(join(jDir,'journal.sqlite'));await bind();jOffline=false;allow=false;
    await assert.rejects(make().recoverPending(),/evidence unverified/);assert.equal(aCalls,aBefore);
    prior=raw(active);proposal=raw(sealed);allow=true;assert.equal((await make().recoverPending()).status,'confirmed');
    assert.equal(await make().read(),raw(sealed));assert.equal(JSON.parse(jr()).committed.raw,raw(sealed));assert.equal(aCalls,aBefore+1);
  }finally{await mf.dispose();db.close();await Promise.all([rm(aDir,{recursive:true,force:true}),rm(jDir,{recursive:true,force:true})]);}
});
