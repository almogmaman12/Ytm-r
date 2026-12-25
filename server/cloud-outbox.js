'use strict';
const {createHash,hkdfSync}=require('node:crypto');
const {cleanLayout}=require('./phone-layout');

const TTL_MS=15*60*1000;
const RETENTION_MS=7*24*60*60*1000;
const CAPACITY=128;
const MAX_CIPHERTEXT=4096;
const UUID_V4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const IDENTITY=/^[0-9a-f]{64}$/;
const MAX_VERSION=9223372036854775807n;
const RECEIPT_OUTCOMES=new Set(['applied','conflict','revoked','expired']);

const validId=value=>typeof value==='string'&&UUID_V4.test(value);
const validIdentity=value=>typeof value==='string'&&IDENTITY.test(value);
const validVersion=value=>typeof value==='string'&&/^(0|[1-9]\d{0,18})$/.test(value)&&BigInt(value)<=MAX_VERSION;

function error(code){
  return Object.assign(Error('Cloud queue '+code),{code});
}

function validateCommand(input,principal){
  if(!validIdentity(principal?.scope)||!validIdentity(principal.owner))throw error('unauthorized');
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(key=>!['operationId','expectedVersion','layout'].includes(key))||
    !validId(input.operationId)||!validVersion(input.expectedVersion)||BigInt(input.expectedVersion)>=MAX_VERSION){
    throw error('invalid_operation');
  }
  let layout;
  try{layout=cleanLayout(input.layout);}catch{throw error('invalid_operation');}
  return {operationId:input.operationId,scope:principal.scope,owner:principal.owner,expectedVersion:input.expectedVersion,layout};
}

const associatedData=(id,expiresAt)=>'ytmr-cloud-outbox-v1:'+id+':'+expiresAt;
// A receipt identifies the user's immutable intent, not the transient enqueue
// expiry. The latter is separately authenticated by the ciphertext AAD.
const requestDigest=({expiresAt,...operation})=>createHash('sha256').update('ytmr-cloud-outbox-intent-v1')
  .update('\0').update(JSON.stringify(operation)).digest('hex');

function createCloudOutbox({enabled=false,store,key,authorize,applyLayoutOnce,lookupReceipt,now=Date.now}={}){
  if(!enabled)return {enabled:false};
  if(store?.durable!==true||!Buffer.isBuffer(key)||key.length!==32||
    typeof authorize!=='function'||typeof applyLayoutOnce!=='function'||typeof lookupReceipt!=='function')throw error('unavailable');
  const {codec}=require('./cloud-manager');
  const cipher=codec(hkdfSync('sha256',key,'ytmr-cloud-outbox-v1','owner-layout',32));

  function authorizeOwner({scope,owner,operationId},phase){
    return authorize({scope,owner,operationId},phase);
  }

  function decode(row){
    try{
      if(!validId(row?.id)||!Number.isSafeInteger(row.expiresAt)||typeof row.ciphertext!=='string'||
        row.ciphertext.length>MAX_CIPHERTEXT)throw error('invalid_record');
      const operation=JSON.parse(cipher.open(row.ciphertext,associatedData(row.id,row.expiresAt)).toString());
      const {operationId,expectedVersion,layout,scope,owner}=operation;
      if(operationId!==row.id)throw error('invalid_record');
      return {...validateCommand({operationId,expectedVersion,layout},{scope,owner}),expiresAt:row.expiresAt};
    }catch{throw error('invalid_record');}
  }

  async function enqueue(input,principal,{verifiedNotDispatched=false}={}){
    if(verifiedNotDispatched!==true)throw error('dispatch_uncertain');
    const operation=validateCommand(input,principal);
    // Principal is constructed by the authenticated caller, with no token or
    // passkey material. A failed or ambiguous previous send is never eligible.
    if(await authorizeOwner(operation,'enqueue')!==true)throw error('unauthorized');
    const expiresAt=now()+TTL_MS;
    // Prefer authoritative terminal receipts if the database is available.
    // During an outage, a duplicate may be stored, but at replay the stable
    // intent digest and transactional receipt prevent a second mutation.
    let prior;
    try{prior=await lookupReceipt({...operation,expiresAt,digest:requestDigest(operation)});}
    catch{/* No proof available while the database is offline. */}
    if(prior)return {operationId:operation.operationId,status:validateReceipt(prior,operation),durable:true};
    const ciphertext=cipher.seal(JSON.stringify(operation),associatedData(operation.operationId,expiresAt));
    if(ciphertext.length>MAX_CIPHERTEXT)throw error('invalid_operation');
    const status=await store.putIfAbsent({id:operation.operationId,expiresAt,ciphertext},now(),CAPACITY);
    if(status==='full')throw error('capacity');
    if(status!=='inserted'&&status!=='existing')throw error('persistence_uncertain');
    // Acknowledgements require a successful commit and a matching readback.
    const row=await store.get(operation.operationId);
    if(!row||!['queued','dispatching','uncertain',...RECEIPT_OUTCOMES].includes(row.status))throw error('persistence_uncertain');
    const existing=decode(row);
    const {expiresAt:storedExpiry,...saved}=existing;
    if(JSON.stringify(saved)!==JSON.stringify(operation))throw error('operation_conflict');
    if(storedExpiry<=now()&&row.status==='queued')return {operationId:operation.operationId,status:'expired',durable:true,expiresAt:storedExpiry};
    return {operationId:operation.operationId,status:await recordStatus(row,existing),durable:true,expiresAt:storedExpiry};
  }

  function validateReceipt(receipt,operation){
    if(!receipt||receipt.operationId!==operation.operationId||receipt.scope!==operation.scope||
      receipt.owner!==operation.owner||receipt.expectedVersion!==operation.expectedVersion||
      receipt.digest!==requestDigest(operation)||!RECEIPT_OUTCOMES.has(receipt.status))throw error('unverified_receipt');
    if(receipt.status==='applied'&&(!validVersion(receipt.version)||BigInt(receipt.version)<=BigInt(operation.expectedVersion))){
      throw error('unverified_receipt');
    }
    return receipt.status;
  }

  async function authoritativeOutcome(operation){
    return validateReceipt(await lookupReceipt({...operation,digest:requestDigest(operation)}),operation);
  }

  async function recordStatus(row,operation){
    if(row.status==='dispatching')return 'uncertain';
    if(!RECEIPT_OUTCOMES.has(row.status))return row.status;
    try{return await authoritativeOutcome(operation)===row.status?row.status:'uncertain';}
    catch{return 'uncertain';}
  }

  async function replay(id){
    if(!validId(id))throw error('invalid_operation');
    const row=await store.get(id);
    if(!row)return {status:'missing'};
    const operation=decode(row);
    const allowed=await authorizeOwner(operation,'replay');
    if(row.status!=='queued')return {status:allowed===true?await recordStatus(row,operation):'deferred'};
    if(operation.expiresAt<=now())return {status:allowed===true?'expired':'deferred'};
    if(allowed===false){
      if(await store.revoke(id,row.ciphertext)===true)return {status:'revoked'};
      return {status:'uncertain'};
    }
    if(allowed!==true)return {status:'deferred'};
    // This commits before sending. If the claim acknowledgement is lost,
    // another worker sees dispatching and cannot send the operation again.
    if(await store.claim(id,now(),row.ciphertext)!==true)return {status:'deferred'};
    try{
      // The application adapter must check the owner, expiry and layout lease,
      // compare the expected version, and write its receipt in one fenced
      // transaction. It returns the receipt only after confirmed commit.
      const outcome=validateReceipt(await applyLayoutOnce({...operation,digest:requestDigest(operation)}),operation);
      if(await authoritativeOutcome(operation)!==outcome)throw error('unverified_receipt');
      if(await store.settle(id,outcome,row.ciphertext)!==true)return {status:'uncertain'};
      return {status:outcome};
    }catch{
      try{await store.settle(id,'uncertain',row.ciphertext);}catch{/* A claimed row cannot be dispatched again. */}
      return {status:'uncertain'};
    }
  }

  async function reconcile(id){
    if(!validId(id))throw error('invalid_operation');
    const row=await store.get(id);
    if(!row)return {status:'missing'};
    const operation=decode(row);
    if(await authorizeOwner(operation,'reconcile')!==true)return {status:'deferred'};
    if(!['dispatching','uncertain'].includes(row.status))return {status:await recordStatus(row,operation)};
    try{
      // A receipt lookup is read-only and never schedules another send.
      const outcome=await authoritativeOutcome(operation);
      return {status:await store.settle(id,outcome,row.ciphertext)===true?outcome:'uncertain'};
    }catch{return {status:'uncertain'};}
  }

  // The optional local-store restart sweep discovers only already-claimed
  // operations. It never dispatches, retries, deletes or acknowledges them.
  // No provider candidate gets a listing or activation mechanism from this.
  let sweepFlight;
  function reconcileUncertain(){
    if(sweepFlight)return sweepFlight;
    sweepFlight=(async()=>{
      if(typeof store.listUncertainIds!=='function')throw error('unavailable');
      const ids=await store.listUncertainIds();
      if(!Array.isArray(ids)||ids.length>CAPACITY||ids.some(id=>!validId(id))||
        new Set(ids).size!==ids.length)throw error('invalid_record');
      const summary={scanned:ids.length,confirmed:0,deferred:0,uncertain:0,invalid:0};
      for(const id of ids){
        try{
          const {status}=await reconcile(id);
          if(RECEIPT_OUTCOMES.has(status))summary.confirmed++;
          else if(['deferred','missing','queued'].includes(status))summary.deferred++;
          else summary.uncertain++;
        }catch(e){
          if(e?.code==='invalid_record')summary.invalid++;
          else summary.uncertain++;
        }
      }
      return summary;
    })().finally(()=>{sweepFlight=null;});
    return sweepFlight;
  }

  // Explicit owner acknowledgement frees unresolved capacity ONLY when an
  // independently verified authoritative terminal receipt survives. No send,
  // retry or deletion of a possibly committed operation occurs.
  async function acknowledgeResolved(id,principal,{confirmed=false}={}){
    if(confirmed!==true||!validId(id)||!validIdentity(principal?.scope)||!validIdentity(principal?.owner))throw error('unauthorized');
    if(typeof store.acknowledge!=='function')throw error('unavailable');
    const row=await store.get(id);
    if(!row)return {status:'missing'};
    const operation=decode(row);
    if(operation.scope!==principal.scope||operation.owner!==principal.owner||
      await authorizeOwner(operation,'acknowledge')!==true)throw error('unauthorized');
    if(!['conflict','revoked','expired'].includes(row.status))return {status:'not_resolved'};
    try{
      if(await authoritativeOutcome(operation)!==row.status)return {status:'uncertain'};
      return {status:await store.acknowledge(id,row.status,row.ciphertext)===true?'acknowledged':'uncertain'};
    }catch{return {status:'uncertain'};}
  }

  return {enabled:true,enqueue,replay,reconcile,acknowledgeResolved,reconcileUncertain};
}

const OUTBOX_SCHEMA=`CREATE TABLE ytmr_outbox_v1 (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  ciphertext TEXT NOT NULL CHECK(length(ciphertext)<=4096),
  status TEXT NOT NULL CHECK(status IN ('queued','dispatching','uncertain','applied','conflict','revoked','expired'))
) STRICT`;

// The caller supplies a provisioned connection on a verified persistent
// volume. Runtime open never creates a replacement queue after volume loss.
function sqliteOutboxStore(db,{persistentVolume=false}={}){
  const filename=db.prepare('PRAGMA database_list').all().find(row=>row.name==='main')?.file;
  if(persistentVolume!==true||!filename)throw error('unavailable');
  const journal=db.prepare('PRAGMA journal_mode').get()?.journal_mode;
  if(!['wal','delete','truncate','persist'].includes(journal))throw error('unavailable');
  const schema=db.prepare("SELECT sql FROM sqlite_schema WHERE name='ytmr_outbox_v1' AND type='table'").get()?.sql;
  if(schema!==OUTBOX_SCHEMA)throw error('unavailable');
  db.exec('PRAGMA synchronous=FULL');
  if(!(db.prepare('PRAGMA synchronous').get()?.synchronous>=2))throw error('unavailable');
  const get=db.prepare('SELECT id,expires_at AS expiresAt,ciphertext,status FROM ytmr_outbox_v1 WHERE id=?');
  const prune=db.prepare("DELETE FROM ytmr_outbox_v1 WHERE expires_at<=? AND status='applied'");
  const count=db.prepare('SELECT count(*) AS total FROM ytmr_outbox_v1');
  const uncertainIds=db.prepare("SELECT id FROM ytmr_outbox_v1 WHERE status IN ('dispatching','uncertain') ORDER BY id LIMIT 129");
  const insert=db.prepare("INSERT INTO ytmr_outbox_v1 VALUES (?,?,?,'queued')");
  const claim=db.prepare("UPDATE ytmr_outbox_v1 SET status='dispatching' WHERE id=? AND status='queued' AND expires_at>? AND ciphertext=?");
  const revoke=db.prepare("UPDATE ytmr_outbox_v1 SET status='revoked' WHERE id=? AND status='queued' AND ciphertext=?");
  const acknowledge=db.prepare("DELETE FROM ytmr_outbox_v1 WHERE id=? AND status=? AND status IN ('conflict','revoked','expired') AND ciphertext=?");
  const settle=db.prepare("UPDATE ytmr_outbox_v1 SET status=? WHERE id=? AND status IN ('dispatching','uncertain') AND ciphertext=?");

  async function putIfAbsent(row,started,capacity){
    db.exec('BEGIN IMMEDIATE');
    try{
      // Only an independently verified successful receipt permits retention pruning.
      // Expired, revoked, conflict and uncertain records stay visible for owner resolution.
      prune.run(started-RETENTION_MS);
      let status='existing';
      if(!get.get(row.id)){
        status='full';
        if(count.get().total<capacity){
          insert.run(row.id,row.expiresAt,row.ciphertext);
          status='inserted';
        }
      }
      db.exec('COMMIT');
      return status;
    }catch(e){
      try{db.exec('ROLLBACK');}catch{/* Preserve the original failure. */}
      throw e;
    }
  }

  return {
    durable:true,
    get:async id=>get.get(id),
    listUncertainIds:async()=>{
      const ids=uncertainIds.all().map(row=>row.id);
      if(ids.length>CAPACITY||ids.some(id=>!validId(id))||new Set(ids).size!==ids.length)throw error('invalid_record');
      return ids;
    },
    putIfAbsent,
    claim:async(id,at,ciphertext)=>claim.run(id,at,ciphertext).changes===1,
    revoke:async(id,ciphertext)=>revoke.run(id,ciphertext).changes===1,
    acknowledge:async(id,status,ciphertext)=>acknowledge.run(id,status,ciphertext).changes===1,
    settle:async(id,status,ciphertext)=>settle.run(status,id,ciphertext).changes===1
  };
}

module.exports={createCloudOutbox,sqliteOutboxStore,OUTBOX_SCHEMA,TTL_MS};
