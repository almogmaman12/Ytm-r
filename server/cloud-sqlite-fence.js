'use strict';
// ISOLATED DESIGN ONLY: no router/authority integration. Local fencing is
// necessary but not sufficient for multi-provider ownership. Never activate
// a real replica, create a fallback witness, or promote from this module.
const {randomBytes}=require('node:crypto');
const {schemas}=require('./cloud-portable');
const {checked}=require('./cloud-atomic');
const {operations}=require('./cloud-operations');
const GUARD='ytmr_portable_writer_guard_v1',TICKET='ytmr_portable_writer_ticket_v1';
const MAX_EPOCH=9223372036854775807n;
const statement=(sql,params=[])=>({sql,params});
const positive=value=>typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=MAX_EPOCH;
const nonnegative=value=>value==='0'||positive(value);
const problem=()=>Object.assign(Error('Portable writer batch not confirmed'),{code:'PORTABLE_WRITE_UNCONFIRMED'});
// Defense in depth for trusted named-operation callers. This is not a SQL
// sandbox; no client-supplied SQL is permitted. The guard, activation receipt,
// witness and shadow metadata belong exclusively to protocol operations.
const reserved=/(?:ytmr_portable_writer_(?:guard|ticket)_v1|portable_election_fixture_receipt|ytmr_writer_guard|ytmr_writer_v1|ytmr_monitor_v1|ytmr_layout_replica_v1|ytmr_outbox_v1|ytmr_shadow_checkpoint|sqlite_(?:schema|master|temp_schema|temp_master|sequence)|_cf_kv)/i;
function fenceMigration(){
  // Deliberately not IF NOT EXISTS and not a bootstrap on missing guard.
  // Provision only an isolated empty fixture after the portable schema.
  // A new local guard starts in standby phase and cannot serve a write.
  const ddl=[
    statement(`CREATE TABLE ${GUARD} (
      id INTEGER PRIMARY KEY CHECK(id=1),
      epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>=0),
      phase TEXT NOT NULL CHECK(phase IN ('standby','active','frozen')),
      revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=0),
      digest TEXT NOT NULL CHECK(length(digest) IN (0,64)))`),
    statement(`CREATE TABLE ${TICKET} (
      id INTEGER PRIMARY KEY CHECK(id=1),
      epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>0),
      nonce TEXT NOT NULL CHECK(length(nonce)=64))`),
    statement(`INSERT INTO ${GUARD}(id,epoch,phase,revision,digest) VALUES (1,0,'standby',0,'')`)
  ];
  for(const table of Object.keys(schemas))for(const verb of ['INSERT','UPDATE','DELETE']){
    // A direct, unguarded write has no ticket. Ordinary SQL callers cannot
    // accidentally bypass the fence. The ticket exists only inside the same
    // write transaction; a privileged provider administrator is still trusted.
    ddl.push(statement(`CREATE TRIGGER "fence_${table}_${verb.toLowerCase()}" BEFORE ${verb} ON "${table}"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ${GUARD} g JOIN ${TICKET} t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END`));
  }
  return ddl;
}
function guardedBatch({epoch,runAtomic,expectedRevision=null}){
  if(!positive(epoch)||typeof runAtomic!=='function'||expectedRevision!==null&&(!nonnegative(expectedRevision)||BigInt(expectedRevision)>=MAX_EPOCH))throw Error('Invalid isolated writer context');
  return async application=>{
    // This is an internal transport boundary. Call only via named operation
    // constructors, never from untrusted/client-provided SQL. DDL, multi-SQL
    // and direct fence mutation are not portable application operations.
    checked(application);
    if(application.length>97||application.some(({sql})=>!/^\s*(?:SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(sql)||
      /;|--|\/\*/.test(sql)||reserved.test(sql)))throw Error('Invalid fenced operation');
    const nonce=randomBytes(32).toString('hex');
    const open=statement(`INSERT INTO ${TICKET}(id,epoch,nonce) VALUES (1,
      CASE WHEN EXISTS(SELECT 1 FROM ${GUARD} WHERE id=1 AND phase='active' AND epoch=CAST(?1 AS INTEGER)${expectedRevision===null?'':' AND revision=CAST(?3 AS INTEGER)'})
      THEN CAST(?1 AS INTEGER) ELSE NULL END,?2)
      RETURNING CAST(epoch AS TEXT) AS epoch,nonce`,expectedRevision===null?[epoch,nonce]:[epoch,nonce,expectedRevision]);
    // Requiring NOT NULL in an INSERT expression is intentional: unlike a
    // guarded UPDATE matching zero rows, a missing/mismatched guard aborts
    // the entire batch. The final assertion validates the same unique ticket
    // and active epoch; overflowing revision also aborts via its CHECK.
    const finish=statement(`INSERT INTO ${GUARD}(id,epoch,phase,revision,digest) VALUES (1,
      CASE WHEN EXISTS(SELECT 1 FROM ${GUARD} g JOIN ${TICKET} t ON t.id=1 AND t.epoch=g.epoch
      WHERE g.id=1 AND g.phase='active' AND g.epoch=CAST(?1 AS INTEGER) AND t.nonce=?2)
      THEN CAST(?1 AS INTEGER) ELSE NULL END,'active',0,'')
      ON CONFLICT(id) DO UPDATE SET revision=${GUARD}.revision+1,digest=''
      RETURNING CAST(epoch AS TEXT) AS epoch,CAST(revision AS TEXT) AS revision,phase`,[epoch,nonce]);
    const close=statement(`DELETE FROM ${TICKET} WHERE id=1 AND nonce=?1 RETURNING nonce`,[nonce]);
    const batch=checked([open,...application,finish,close]);
    try{
      // One D1 session.batch or one Hrana atomic transaction, not a series
      // of requests. An error after dispatch may be a committed outcome;
      // never replay this batch here.
      const results=await runAtomic(batch);
      if(!Array.isArray(results)||results.length!==batch.length||!results.every(Array.isArray))throw problem();
      const [acquired]=results[0],[sealed]=results.at(-2),[released]=results.at(-1);
      if(results[0].length!==1||acquired.epoch!==epoch||acquired.nonce!==nonce||
        results.at(-2).length!==1||sealed.epoch!==epoch||sealed.phase!=='active'||!nonnegative(sealed.revision)||expectedRevision!==null&&sealed.revision!==String(BigInt(expectedRevision)+1n)||
        results.at(-1).length!==1||released.nonce!==nonce)throw problem();
      return results.slice(1,-2);
    }catch{throw problem();}
  };
}
function createFencedOperations({provider,epoch,runAtomic}){
  if(!['Cloudflare D1','Turso'].includes(provider))throw Error('SQLite fixture provider required');
  return operations(provider,guardedBatch({epoch,runAtomic}));
}
module.exports={GUARD,TICKET,fenceMigration,guardedBatch,createFencedOperations};
