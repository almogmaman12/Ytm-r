'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy,verify}=require('./cloud-postgres');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger');
const {createMigrationPreparation}=require('./cloud-migration-preparation');
const {createHash}=require('node:crypto');
const hash=x=>createHash('sha256').update(x,'utf8').digest('hex');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'fixture-only'};
test('actual read-only preparation proves the current Supabase owner and exact raw primary witness on existing reads, with quota gate intact',async t=>{
  const db={},pgs={},opens=new Set();let transactions=0;
  for(const name of ['Neon','Supabase']){
    const pg=pgs[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    const ep=db[name]=endpoint(name,{async connect(){
      transactions++;assert(!opens.has(name));opens.add(name);
      return {release(){opens.delete(name);},async query(sql,p){
        if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
      }};
    }},()=>{});
    await ep.init();await ep.transaction(async q=>{for(const op of postgresRecoveryMigration())await q(op.sql);});
  }
  // The physical source stays Supabase throughout; no owner transition.
  const legacy=await db.Supabase.transaction(async q=>{
    await q("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{\"wide\":9007199254740993123}')");
    const proof=await db.Neon.transaction(target=>copy(q,target,71,'9223372036854775806',false));
    await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[proof.cursor,proof.digest]);
    return {source:'Supabase',ready:true,epoch:71,cursor:proof.cursor,digest:proof.digest,tables:18,verifiedAt:123,history:[]};
  });
  const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());
  witnessDB.exec('CREATE TABLE ytmr_writer_v1 (id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  const raw=JSON.stringify(legacy),rawDigest=hash(raw),reordered=JSON.stringify(Object.fromEntries(Object.entries(legacy).reverse()));
  const put=value=>witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(value);
  witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(raw);
  let reads=0,changeAt=Infinity;const sqls=[];
  const witness=ledger(env,()=>{},undefined,async(_url,request)=>{
    const {sql,params}=JSON.parse(request.body);sqls.push(sql);
    if(++reads===changeAt)put(reordered);
    // Any mutation would fail this read-only fixture; all calls use actual
    // local SQLite SELECT and a primary-confirmed simulated D1 receipt.
    assert.match(sql,/^SELECT body FROM ytmr_writer_v1 WHERE id=1$/);
    const rows=witnessDB.prepare(sql).all(...params);
    return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows,meta:{served_by_primary:true}}]})};
  });
  const now=()=>100000000;let permit=false;
  const make=()=>createMigrationPreparation({db,loadLegacy:()=>witness.load(),observedLegacyDigest:witness.observedSealedDigest,budget:()=>permit,now});
  assert.deepEqual(await witness.load(),legacy);assert.equal(witness.observedSealedDigest(legacy),rawDigest);
  const prep=make();let beforeReads=reads,beforeTx=transactions;
  const blocked=await prep.prepare(legacy);
  assert.equal(blocked.status,'waiting_for_verified_pair');assert.equal(blocked.rawWitnessObserved,true);
  assert.equal(blocked.rawWitnessSource,'Supabase');assert.equal(blocked.exactPairWitnessVerified,false);
  assert.equal(blocked.productionEligible,false);assert.equal(reads,beforeReads);assert.equal(transactions,beforeTx);
  permit=true;beforeReads=reads;beforeTx=transactions;
  const ready=await prep.prepare(legacy);
  assert.equal(ready.status,'pair_verified');assert.equal(ready.rawWitnessObserved,true);assert.equal(ready.rawWitnessSource,'Supabase');
  assert.equal(ready.exactPairWitnessVerified,true);assert.equal(ready.productionEligible,false);assert.equal(ready.tables,18);
  assert.equal(reads-beforeReads,4,'same existing initial, pair-entry, pair-confirm and final witness reads only');
  assert.equal(transactions-beforeTx,2,'exactly one existing read-only transaction per provider');
  assert.equal(opens.size,0);assert.equal(witnessDB.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get().body,raw);
  for(const secret of [raw,rawDigest,legacy.digest,'fictional'])assert(!JSON.stringify(ready).includes(secret));
  for(let i=0;i<10;i++){assert.equal(prep.status(legacy).exactPairWitnessVerified,true);}
  assert.equal(reads-beforeReads,4,'status is passive');
  // A canonical but differently serialized body with equal parsed fields
  // cannot reuse the previously observed exact raw witness proof.
  put(reordered);const changed=await witness.load();assert.deepEqual(changed,legacy);
  assert.equal(prep.status(legacy).status,'pair_historical');assert.equal(prep.status(legacy).exactPairWitnessVerified,false);
  // Change the exact raw witness *during* a subsequent locked read, without
  // changing any parsed epoch/owner/digest field. Final readback must block.
  put(raw);await witness.load();beforeReads=reads;changeAt=reads+4;
  const raced=await make().prepare(legacy);changeAt=Infinity;
  assert.equal(reads-beforeReads,4);assert.equal(raced.status,'pair_unconfirmed');assert.equal(raced.exactPairWitnessVerified,false);assert.equal(raced.productionEligible,false);
  assert.equal(opens.size,0);assert.equal(witnessDB.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get().body,reordered);
  // Valid old runtime with different noncanonical whitespace is deliberately
  // insufficient for new migration evidence, without opening either PG.
  put(JSON.stringify(legacy,null,2));beforeReads=reads;beforeTx=transactions;
  const noncanonical=await make().prepare(legacy);
  assert.equal(noncanonical.status,'pair_unconfirmed');assert.equal(noncanonical.rawWitnessObserved,false);
  assert.equal(reads-beforeReads,1);assert.equal(transactions-beforeTx,0);
  // All native guards and data remain in the original old PostgreSQL state.
  for(const name of ['Neon','Supabase']){
    await db[name].transaction(async q=>{
      const [g]=await q('SELECT epoch::text,phase,revision::text,digest FROM ytmr_writer_guard WHERE id=1');
      assert.equal(g.epoch,String(legacy.epoch));assert.equal(g.phase,name==='Supabase'?'frozen':'standby');
      assert.equal(g.revision,legacy.cursor);assert.equal(g.digest,legacy.digest);await verify(q,legacy);
    });
  }
});
