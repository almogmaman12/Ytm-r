'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {PGlite}=require('@electric-sql/pglite');
const {randomUUID}=require('node:crypto');
const {migration,statements,schemaVersion}=require('./cloud-portable');
const {inspect,provision}=require('./cloud-checkpoints');
const {createPostgresRecoveryTarget,recoverPortable,inventory}=require('./cloud-portable-recovery');
const atomic=require('./cloud-atomic');
const activity='ytmr_device_activity_v1',layout='ytmr_phone_layout_v1',session='ytmr_listening_sessions_v1';
const schema='ytmr_recovery_'+'a'.repeat(32);
const max='9223372036854775807',min='-9223372036854775808';
const row=(id,data='{"wide":9007199254740993}')=>({id,room_key:'room',at_ms:max,data});
const stmt=(sql,params=[])=>({sql,params});
function sqlite(t,provider){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const {sql} of [...migration(undefined,provider),...provision()])db.exec(sql);
  const run=async ops=>{
    db.exec('BEGIN IMMEDIATE');
    try{const result=ops.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return result;}
    catch(e){db.exec('ROLLBACK');throw e;}
  };
  const target={provider,run};
  let proof=null;
  return {db,target,run,
    put:(table,data)=>run([statements(provider,table).upsert(data)]),
    remove:(table,key)=>run([statements(provider,table).remove(key)]),
    async seal(epoch,cursor){proof={ready:true,epoch,cursor,schema:schemaVersion,digest:(await inventory(target)).digest};return proof;},
    unseal(){proof=null;},
    // Fixture seals by single-writer serialization and checks the same proof
    // on capture/readback. This fixture makes no live SQLite ownership claim.
    async capture(){
      if(!proof)throw Error('Source not sealed');
      const prior=proof,data=await inventory(target);
      if(prior!==proof||data.digest!==prior.digest)throw Error('Seal changed');
      return {proof:prior,data};
    },
    confirm:async supplied=>!!proof&&JSON.stringify(proof)===JSON.stringify(supplied)
  };
}
async function postgres(t,{name=schema,authorize=()=>true}={}){
  const db=new PGlite();t.after(()=>db.close());
  const query=(sql,params=[])=>db.query(sql,params);
  await query('CREATE TABLE public.real_data(id INTEGER PRIMARY KEY,value TEXT)');
  await query("INSERT INTO public.real_data VALUES (1,'unchanged')");
  await query('CREATE SCHEMA "'+name+'"');
  const runAtomic=atomic.postgres(fn=>db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows)));
  const destination=createPostgresRecoveryTarget({runAtomic,schema:name,authorize});
  return {...destination,db,query,runAtomic};
}
function options(src,dst,extra={}){return {capture:()=>src.capture(),confirm:src.confirm,target:dst.target,authorizeTarget:()=>true,budget:()=>true,...extra};}
for(const provider of ['d1','turso']){
  test(provider+' sealed source reverse catch-up to isolated PostgreSQL',async t=>{
    const src=sqlite(t,provider),dst=await postgres(t);
    await dst.initialize();
    await src.put(activity,row('delete'));await src.put(activity,row('retain'));
    await src.put(layout,{room:'room',layout:'{"wide":9007199254740993,"x":[null,true]}',updated:max,lease_until:'2026-12-24T01:02:03.123456Z'});
    const id=randomUUID();
    await src.put(session,{id,room:'room',day:'2026-12-24',track:'test',title:'Synthetic',artist:'Fixture',site:'ytm',video_id:'',duration:1,started:min,ended:max,listened:max,plays:1,short:0,art:''});
    const first=await src.seal('2','100');
    const result=await recoverPortable(options(src,dst));
    assert.equal(result.eligible,false);assert.equal(result.tables,18);assert.equal(result.digest,first.digest);assert.equal(result.provider,'postgres');
    assert.equal((await inspect(dst.target)).manifest.phase,'verified');
    assert.equal((await inventory(dst.target)).digest,first.digest);
    assert.equal((await dst.target.run([statements('postgres',layout).read({room:'room'})]))[0][0].lease_until,'2026-12-24T01:02:03.123456Z');
    const [sessions]=await dst.target.run([statements('postgres',session).read({id,room:'room',day:'2026-12-24'})]);assert.equal(sessions[0].started,min);assert.equal(sessions[0].ended,max);
    await src.remove(activity,{id:'delete'});await src.put(activity,row('retain','{"wide":90071992547409931234567890}'));await src.put(activity,row('added'));
    const second=await src.seal('3','110');
    const changed=await recoverPortable(options(src,dst));assert.equal(changed.removed,2);assert.equal(changed.inserted,2);assert.equal(changed.digest,second.digest);
    assert.equal((await dst.target.run([statements('postgres',activity).read({id:'delete'})]))[0].length,0);
    assert.equal((await dst.target.run([statements('postgres',activity).read({id:'retain'})]))[0][0].data,'{"wide": 90071992547409931234567890}');
    const repeat=await recoverPortable(options(src,dst));assert.equal(repeat.batches,0);
    assert.equal((await dst.query('SELECT value FROM public.real_data')).rows[0].value,'unchanged');
    assert.equal((await dst.query("SELECT to_regclass('"+schema+".ytmr_writer_guard') AS guard")).rows[0].guard,null);
  });
}
test('lost target commit ACK resumes partial PostgreSQL shadow; changed source seal and stale generations rejected',async t=>{
  const src=sqlite(t,'turso'),dst=await postgres(t);
  await dst.initialize();
  for(let n=0;n<40;n++)await src.put(activity,row('event-'+String(n).padStart(2,'0')));
  const proof=await src.seal('2','100');
  let lose=true;
  const faultTarget=createPostgresRecoveryTarget({schema,authorize:()=>true,runAtomic:async ops=>{
    const result=await dst.runAtomic(ops);
    if(lose&&ops.some(op=>op.sql.startsWith('INSERT INTO ytmr_shadow_checkpoint'))){lose=false;throw Error('lost acknowledgment');}
    return result;
  }});
  await assert.rejects(recoverPortable(options(src,faultTarget)),/lost acknowledgment/);
  assert.equal((await inspect(dst.target)).manifest.phase,'copying');
  assert.equal((await inventory(dst.target)).count,32);
  const recovered=await recoverPortable(options(src,dst));assert.equal(recovered.digest,proof.digest);assert.equal(recovered.inserted,8);
  const captured=await src.capture();
  await src.put(activity,row('another'));await src.seal('3','105');
  await assert.rejects(recoverPortable(options(src,dst,{capture:async()=>captured})),/Seal changed/);
  await recoverPortable(options(src,dst));
  await assert.rejects(recoverPortable(options(src,dst,{capture:async()=>captured,confirm:()=>true})),/Stale or conflicting seal/);
  const before=await inspect(dst.target);await src.put(activity,row('later'));await src.seal('4','110');
  let allowed=true;
  await assert.rejects(recoverPortable(options(src,dst,{progress:()=>{allowed=false;},authorizeTarget:()=>allowed})),/not authorized/);
  const after=await inspect(dst.target);assert.notEqual(before.token,after.token);assert.equal(after.manifest.phase,'copying');
});
test('never overwrite default/live, existing arbitrary schema, missing authority or writer guard',async t=>{
  const src=sqlite(t,'d1'),dst=await postgres(t);
  await src.put(activity,row('one'));await src.seal('2','1');
  for(const name of ['public','ytmr_live','ytmr_recovery_invalid']){
    assert.throws(()=>createPostgresRecoveryTarget({schema:name,authorize:()=>true,runAtomic:dst.runAtomic}),/Dedicated recovery schema/);
  }
  await assert.rejects(recoverPortable({...options(src,dst),target:{provider:'postgres',run:dst.runAtomic}}),/Recovery not authorized/);
  await assert.rejects(recoverPortable(options(src,dst,{authorizeTarget:()=>false})),/not authorized/);
  await dst.query('CREATE TABLE "'+schema+'".existing_user_table(id INTEGER)');
  await assert.rejects(dst.initialize());
  assert.equal((await dst.query('SELECT count(*) AS n FROM "'+schema+'".existing_user_table')).rows[0].n,0);
  const other=await postgres(t,{name:'ytmr_recovery_'+'b'.repeat(32)});
  await other.initialize();
  await other.query('CREATE TABLE "'+other.identity.schema+'".ytmr_writer_guard(id INTEGER)');
  await assert.rejects(recoverPortable(options(src,other)));
  assert.equal((await other.query('SELECT count(*) AS n FROM "'+other.identity.schema+'".ytmr_device_activity_v1')).rows[0].n,0);
});

test('guarded SQLite target accepts independently sealed capture and cannot overwrite a locally fenced target',async t=>{
  const source=sqlite(t,'d1'),target=sqlite(t,'turso');
  const wrapped=require('./cloud-portable-recovery').createSqliteRecoveryTarget({provider:'turso',authorize:()=>true,runAtomic:target.run});
  await source.put(activity,row('a'));const proof=await source.seal('2','20');
  await assert.rejects(recoverPortable(options(source,target)),/Recovery not authorized/);
  const copied=await recoverPortable(options(source,wrapped));assert.equal(copied.eligible,false);assert.equal(copied.digest,proof.digest);
  target.db.exec('CREATE TABLE ytmr_portable_writer_guard_v1(id INTEGER PRIMARY KEY)');
  await source.put(activity,row('b'));await source.seal('3','30');
  await assert.rejects(recoverPortable(options(source,wrapped)));
  assert.equal(target.db.prepare('SELECT COUNT(*) AS n FROM ytmr_device_activity_v1').get().n,1);
});

test('actual SQLite frozen writer fence is checked for every sealed capture page',async t=>{
  const src=sqlite(t,'turso'),dst=await postgres(t);
  await src.put(activity,row('fenced'));
  const data=await inventory(src.target);
  const {fenceMigration,createFencedOperations,GUARD,TICKET}=require('./cloud-sqlite-fence');
  for(const {sql,params} of fenceMigration())src.db.prepare(sql).run(...params);
  src.db.prepare("UPDATE "+GUARD+" SET epoch=2,phase='active',revision=9,digest=?").run(data.digest);
  const supplied={ready:true,epoch:'2',cursor:'9',digest:data.digest,schema:schemaVersion};
  const {captureSqliteSealed}=require('./cloud-portable-recovery');
  let authority=true;
  const opts={provider:'turso',runAtomic:src.run,proof:supplied,confirmSeal:()=>authority,budget:()=>true};
  await assert.rejects(captureSqliteSealed(opts),'active source cannot be captured');
  src.db.exec("UPDATE "+GUARD+" SET phase='frozen'");
  await assert.rejects(createFencedOperations({provider:'Turso',epoch:'2',runAtomic:src.run}).savePreferences({scope:'room',data:'{}'}));
  const captured=await captureSqliteSealed(opts);
  assert.equal(captured.data.digest,supplied.digest);
  await dst.initialize();
  const result=await recoverPortable({capture:()=>captureSqliteSealed(opts),confirm:opts.confirmSeal,target:dst.target,authorizeTarget:()=>true,budget:()=>true});
  assert.equal(result.digest,supplied.digest);assert.equal(result.eligible,false);
  // No active ticket may be present in a frozen source.
  src.db.prepare("INSERT INTO "+TICKET+" VALUES (1,2,?)").run('a'.repeat(64));
  await assert.rejects(captureSqliteSealed(opts));src.db.exec("DELETE FROM "+TICKET);
  await assert.rejects(captureSqliteSealed({...opts,proof:{...supplied,epoch:'3'}}));
  authority=false;await assert.rejects(captureSqliteSealed(opts),/Seal changed/);authority=true;
  src.db.exec('DROP TRIGGER fence_'+activity+'_insert');
  await assert.rejects(captureSqliteSealed(opts),'missing trigger must reject capture');
});

test('PostgreSQL recovery denies inbound cascading FK and raw operations without changing unrelated rows',async t=>{
  const src=sqlite(t,'turso'),dst=await postgres(t);
  await dst.initialize();await src.put(activity,row('referenced'));await src.seal('2','10');
  await recoverPortable(options(src,dst));
  await dst.query('CREATE TABLE public.referenced_user_data(id INTEGER PRIMARY KEY, ref TEXT REFERENCES "'+schema+'".'+activity+'(id) ON DELETE CASCADE)');
  await dst.query("INSERT INTO public.referenced_user_data VALUES (1,'referenced')");
  await src.remove(activity,{id:'referenced'});await src.seal('3','20');
  await assert.rejects(recoverPortable(options(src,dst)));
  assert.equal((await dst.query('SELECT count(*) AS n FROM public.referenced_user_data')).rows[0].n,1);
  assert.equal((await dst.query('SELECT count(*) AS n FROM "'+schema+'".'+activity)).rows[0].n,1);
  await assert.rejects(dst.target.run([stmt('DELETE FROM public.real_data')]),/Invalid recovery operation/);
  await assert.rejects(dst.target.run([stmt('SELECT value FROM public.real_data')]),/Invalid recovery operation/);
  await assert.rejects(dst.target.run([statements('postgres',activity).remove({id:'referenced'})]),/Invalid recovery operation/);
  assert.equal((await dst.query('SELECT value FROM public.real_data')).rows[0].value,'unchanged');
  await dst.query('DROP TABLE public.referenced_user_data');
  // Unexpected indexes and constraints are rejected even if they look safe.
  await dst.query('CREATE INDEX unexpected_idx ON "'+schema+'".'+activity+'(room_key)');
  await assert.rejects(recoverPortable(options(src,dst)));
  await dst.query('DROP INDEX "'+schema+'".unexpected_idx');
  await dst.query('ALTER TABLE "'+schema+'".'+activity+' ADD CONSTRAINT extra_check CHECK (at_ms>=0)');
  await assert.rejects(recoverPortable(options(src,dst)));
  await dst.query('ALTER TABLE "'+schema+'".'+activity+' DROP CONSTRAINT extra_check');
  await dst.query('CREATE TABLE public.recovery_child () INHERITS ("'+schema+'".'+activity+')');
  await assert.rejects(recoverPortable(options(src,dst)));
  await dst.query('DROP TABLE public.recovery_child');
  await dst.query('CREATE RULE unexpected_rule AS ON DELETE TO "'+schema+'".'+activity+' DO ALSO NOTHING');
  await assert.rejects(recoverPortable(options(src,dst)));
  await dst.query('DROP RULE unexpected_rule ON "'+schema+'".'+activity);
  await recoverPortable(options(src,dst));
  assert.equal((await dst.query('SELECT count(*) AS n FROM "'+schema+'".'+activity)).rows[0].n,0);
});

test('SQLite recovery denies case-insensitive inbound CASCADE into unrelated table and raw target writes',async t=>{
  const src=sqlite(t,'d1'),dst=sqlite(t,'turso');
  const wrapped=require('./cloud-portable-recovery').createSqliteRecoveryTarget({provider:'turso',authorize:()=>true,runAtomic:dst.run});
  dst.db.exec('PRAGMA foreign_keys=ON');
  await src.put(activity,row('referenced'));await src.seal('2','10');
  await recoverPortable(options(src,wrapped));
  dst.db.exec('CREATE TABLE unrelated_user_data(id INTEGER PRIMARY KEY, ref TEXT REFERENCES YTMR_DEVICE_ACTIVITY_V1(id) ON DELETE CASCADE); INSERT INTO unrelated_user_data VALUES (1,\'referenced\')');
  await src.remove(activity,{id:'referenced'});await src.seal('3','20');
  await assert.rejects(recoverPortable(options(src,wrapped)));
  assert.equal(dst.db.prepare('SELECT count(*) AS n FROM unrelated_user_data').get().n,1);
  assert.equal(dst.db.prepare('SELECT count(*) AS n FROM '+activity).get().n,1);
  await assert.rejects(wrapped.target.run([stmt('DELETE FROM unrelated_user_data')]),/Invalid recovery operation/);
  await assert.rejects(wrapped.target.run([statements('turso',activity).remove({id:'referenced'})]),/Invalid recovery operation/);
  assert.equal(dst.db.prepare('SELECT count(*) AS n FROM unrelated_user_data').get().n,1);
});

test('encrypted pinned journal restores D1 changes on Turso without replaying SQL or electing a writer',async t=>{
  const {createJournalRecovery}=require('./cloud-native-journal-recovery');
  const {createSqliteRecoveryTarget}=require('./cloud-portable-recovery');
  const source=sqlite(t,'d1'),dest=sqlite(t,'turso');
  const authorize=()=>true;
  const {target}=createSqliteRecoveryTarget({provider:'turso',runAtomic:dest.run,authorize});
  const journal=createJournalRecovery(require('node:crypto').randomBytes(32));
  await source.put(activity,row('removed'));
  const base=await inventory(source.target);
  const from={namespace:'1'.repeat(64),generation:'2'.repeat(64),authorityDigest:'3'.repeat(64),
    headDigest:'4'.repeat(64),epoch:'8',index:'9007199254740993',revision:'9',digest:base.digest};
  await source.remove(activity,{id:'removed'});
  await source.put(activity,row('private-event'));
  const after=await inventory(source.target);
  const latest={...from,headDigest:'5'.repeat(64),index:'9007199254740995',revision:'10',digest:after.digest};
  const entry=journal.seal({before:base,after,from,to:latest});
  assert(!JSON.stringify(entry).includes('private-event'));
  const opts={base,from,latest,entries:[entry],verifyLatest:p=>p.digest===latest.digest,budget:()=>true,target,authorizeTarget:authorize};
  for(const override of [{entries:[]},{entries:[entry,entry]},{verifyLatest:()=>false},
    {entries:[{...entry,ciphertext:'AAAA'+entry.ciphertext.slice(4)}]},
    {latest:{...latest,headDigest:from.headDigest}}])await assert.rejects(journal.restore({...opts,...override}));
  const end={...latest,headDigest:'6'.repeat(64),index:'9007199254740997',revision:'11'};
  const last=journal.seal({before:after,after,from:latest,to:end});
  await assert.rejects(journal.restore({...opts,latest:end,entries:[last,entry]}));
  const restored=await journal.restore({...opts,latest:end,entries:[entry,last]});
  assert.equal(restored.eligible,false);
  assert.equal((await inventory(dest.target)).digest,latest.digest);
});
