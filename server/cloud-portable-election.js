'use strict';
// ISOLATED PROTOCOL EXPERIMENT. No live router integration, no authority
// creation, no fallback witness, no production promotion. A real deployment
// must extend the ONE existing D1 witness through a reviewed migration.
const {createHash,randomBytes}=require('node:crypto');
const {schemas,schemaVersion,migration,statements,canonicalRow}=require('./cloud-portable');
const {GUARD,TICKET,fenceMigration,guardedBatch}=require('./cloud-sqlite-fence');
const {checked}=require('./cloud-atomic');
const {createNamedDispatch}=require('./cloud-named-dispatch');
const providers=Object.freeze(['Neon','Supabase','Cloudflare D1','Turso']);
const RECEIPT='portable_election_fixture_receipt';
const names=Object.keys(schemas).sort(),MAX_I64=9223372036854775807n;
const i64=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=MAX_I64;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const exact=(o,fields)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
const op=(sql,params=[])=>({sql,params});
const hash=s=>createHash('sha256').update(s).digest('hex');
const nextEpoch=v=>{if(!i64(v)||BigInt(v)>=MAX_I64)throw Error('Epoch exhausted');return String(BigInt(v)+1n);};
function checkpoint(p){
  if(!exact(p,['epoch','revision','digest','schema','tables'])||!i64(p.epoch)||p.epoch==='0'||!i64(p.revision)||
    !hex(p.digest)||p.schema!==schemaVersion||p.tables!==names.length)throw Error('Invalid checkpoint');
  return {epoch:p.epoch,revision:p.revision,digest:p.digest,schema:p.schema,tables:p.tables};
}
function authority(s){
  if(!exact(s,['version','source','epoch','ready','checkpoint','transfer'])||s.version!==1||
    !providers.includes(s.source)||!i64(s.epoch)||s.epoch==='0'||typeof s.ready!=='boolean')throw Error('Invalid authority');
  const p=checkpoint(s.checkpoint),t=s.transfer;
  if(t!==null&&(!exact(t,['id','from'])||!hex(t.id)||!providers.includes(t.from)))throw Error('Invalid transfer');
  if(s.ready?p.epoch!==s.epoch:!t||nextEpoch(p.epoch)!==s.epoch)throw Error('Invalid authority epoch');
  return {version:1,source:s.source,epoch:s.epoch,ready:s.ready,checkpoint:p,transfer:t&&{id:t.id,from:t.from}};
}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sameSeal=(row,proof,phase)=>row.phase===phase&&row.epoch===proof.epoch&&row.revision===proof.revision&&row.digest===proof.digest;
// A local receipt binds the exact authority transfer nonce and prior seal
// to activation in the SAME provider transaction. It cannot elect a writer.
const receiptDDL=op(`CREATE TABLE ${RECEIPT} (
  id INTEGER PRIMARY KEY CHECK(id=1),
  epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>0),
  transfer_id TEXT NOT NULL CHECK(length(transfer_id)=64),
  from_provider TEXT NOT NULL,
  checkpoint_digest TEXT NOT NULL CHECK(length(checkpoint_digest)=64),
  revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=0))`);
function receiptMigration(){return [receiptDDL];}
function guardRow(rows,tickets,receipts){
  if(!Array.isArray(rows)||rows.length!==1||!Array.isArray(tickets)||tickets.length!==1||tickets[0].n!=='0'||
     !Array.isArray(receipts)||receipts.length>1)throw Error('Guard unavailable');
  const r=rows[0],receipt=receipts[0];
  if(!i64(r.epoch)||!i64(r.revision)||!['active','frozen','standby'].includes(r.phase)||
     !(r.digest===''||hex(r.digest)))throw Error('Invalid local guard');
  if(receipt&&(!i64(receipt.epoch)||receipt.epoch==='0'||!i64(receipt.revision)||!hex(receipt.transfer_id)||
    !providers.includes(receipt.from_provider)||!hex(receipt.checkpoint_digest)||BigInt(receipt.epoch)>BigInt(r.epoch)))
    throw Error('Invalid activation receipt');
  return {epoch:r.epoch,revision:r.revision,phase:r.phase,digest:r.digest,receipt:receipt?{...receipt}:null};
}
const receiptIdentityMatches=(row,state)=>!!row.receipt&&row.receipt.epoch===state.epoch&&
  row.receipt.transfer_id===state.transfer?.id&&row.receipt.from_provider===state.transfer?.from;
const receiptMatches=(row,state)=>receiptIdentityMatches(row,state)&&
  row.receipt.checkpoint_digest===state.checkpoint.digest&&row.receipt.revision===state.checkpoint.revision;
const guardQuery=op('SELECT CAST(epoch AS TEXT) AS epoch,CAST(revision AS TEXT) AS revision,phase,digest FROM '+GUARD+' WHERE id=1');
const ticketQuery=op('SELECT CAST(COUNT(*) AS TEXT) AS n FROM '+TICKET);
const receiptQuery=op('SELECT CAST(epoch AS TEXT) AS epoch,transfer_id,from_provider,checkpoint_digest,CAST(revision AS TEXT) AS revision FROM '+RECEIPT+' WHERE id=1');
const expectedSchema=provider=>new Map([...migration(schemaVersion,provider),...fenceMigration(),...receiptMigration()].filter(x=>x.sql.startsWith('CREATE ')).map(({sql})=>{
  const name=/^CREATE (?:TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)? (?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
  return [name[1]||name[2],sql.replace(' IF NOT EXISTS','')];
}));
// D1's provider-managed tables are not application or ownership data. An
// actual local Workerd first-primary session creates this exact metadata table.
// Never ignore unknown _cf_* objects or apply the exception to Turso.
const D1_SESSION_METADATA_SQL='CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )';
function schemaCheck(rows,provider){
  const definitions=expectedSchema(provider);
  if(!Array.isArray(rows))throw Error('Schema mismatch');
  const seen=new Set(),internal=new Set();
  for(const row of rows){
    if(provider==='d1'&&row.type==='table'&&row.tbl_name===row.name&&
      (row.name==='_cf_KV'||row.name==='_cf_METADATA'&&row.sql===D1_SESSION_METADATA_SQL)){
      if(internal.has(row.name))throw Error('Schema mismatch');
      internal.add(row.name);continue;
    }
    if(seen.has(row.name)||definitions.get(row.name)!==row.sql)throw Error('Schema mismatch');
    seen.add(row.name);
  }
  if(seen.size!==definitions.size)throw Error('Schema mismatch');
}
// Local SQLite adapter for isolated fixtures. It requires the caller to supply
// a genuinely atomic transport. It cannot provision or connect to production.
// No credentials, URLs or automatic schema/guard creation.
function fixtureAdapter({provider,runAtomic,captureLimits={}}){
  if(!['d1','turso'].includes(provider)||typeof runAtomic!=='function')throw Error('Fixture transport required');
  const {pageSize=128,maxPages=256,maxRows=32768,maxBytes=16*1024*1024,maxMs=30000,allowRead=()=>true,clock=()=>performance.now()}=captureLimits;
  if([[pageSize,512],[maxPages,256],[maxRows,32768],[maxBytes,16*1024*1024],[maxMs,30000]].some(([n,max])=>!Number.isSafeInteger(n)||n<1||n>max)||typeof allowRead!=='function'||typeof clock!=='function')throw Error('Invalid isolated capture bounds');
  const run=async batch=>{
    const rows=await runAtomic(batch);
    if(!Array.isArray(rows)||rows.length!==batch.length||!rows.every(Array.isArray))throw Error('Atomic result unconfirmed');
    return rows;
  };
  async function inspect(){return guardRow(...await run([guardQuery,ticketQuery,receiptQuery]));}
  async function read(application){
    // Only registry-generated plain SELECT statements qualify here.
    // Read under the same atomic batch guard before and after, without
    // opening a writer ticket or incrementing the application revision.
    checked(application);
    const reserved=/(?:ytmr_portable_writer_(?:guard|ticket)_v1|portable_election_fixture_receipt|ytmr_writer_guard|ytmr_writer_v1|ytmr_monitor_v1|ytmr_layout_replica_v1|ytmr_outbox_v1|ytmr_shadow_checkpoint|sqlite_(?:schema|master|temp_schema|temp_master|sequence)|_cf_kv)/i;
    if(application.length>94||application.some(({sql})=>!/^\s*SELECT\b/i.test(sql)||/;|--|\/\*/.test(sql)||reserved.test(sql)))throw Error('Invalid isolated read');
    const rows=await run([guardQuery,ticketQuery,receiptQuery,...application,guardQuery,ticketQuery,receiptQuery]);
    const before=guardRow(rows[0],rows[1],rows[2]),after=guardRow(...rows.slice(-3));
    if(!equal(before,after)||before.phase!=='active')throw Error('Read fence unconfirmed');
    return {guard:before,rows:rows.slice(3,-3)};
  }
  async function capture(){
    // One guarded batch for the first page of all tables preserves the
    // efficient small-snapshot path. Larger tables continue by canonical
    // keyset; every atomic read must match the exact first guard/receipt.
    const schemaQuery=op("SELECT name,type,tbl_name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger') AND name NOT GLOB 'sqlite_*'");
    let pages=0,count=0,bytes=0,anchor=null,continued=false;
    const digests={},started=clock();
    const checkTime=()=>{const t=clock();if(!Number.isFinite(started)||!Number.isFinite(t)||t<started||t-started>maxMs)throw Error('Snapshot time bound');};
    async function guardedRead(application){
      checkTime();if(++pages>maxPages||allowRead()!==true)throw Error('Snapshot page budget');
      const rows=await run([guardQuery,ticketQuery,receiptQuery,...application,guardQuery,ticketQuery,receiptQuery]);checkTime();
      const before=guardRow(...rows.slice(0,3)),after=guardRow(...rows.slice(-3));
      if(!equal(before,after)||anchor&&!equal(anchor,before))throw Error('Snapshot guard changed');
      if(!anchor)anchor=before;
      return rows.slice(3,-3);
    }
    const first=await guardedRead([schemaQuery,...names.map(n=>statements(provider,n).page(null,pageSize))]);
    schemaCheck(first[0],provider);
    for(let i=0;i<names.length;i++){
      const name=names[i],table=statements(provider,name),keys=schemas[name].keys,seen=new Set(),records=[];
      // All current keys have SQLite BINARY text ordering. Fail closed
      // for new key types until their cursor semantics are explicitly verified.
      if(keys.some(k=>!['text','uuid','date'].includes(schemas[name].columns[k])))throw Error('Unsupported snapshot cursor');
      const compare=(a,b)=>{for(const k of keys){const d=Buffer.compare(Buffer.from(a[k],'utf8'),Buffer.from(b[k],'utf8'));if(d)return d;}return 0;};
      let after=null,page=first[i+1];
      for(;;){
        if(!Array.isArray(page)||page.length>pageSize)throw Error('Snapshot page bound');
        for(const raw of page){
          const row=canonicalRow(name,raw),encoded=JSON.stringify(row),key=Object.fromEntries(keys.map(k=>[k,row[k]])),id=JSON.stringify(key);
          if(after&&compare(after,key)>=0||seen.has(id))throw Error('Snapshot cursor mismatch');
          if(++count>maxRows||(bytes+=Buffer.byteLength(encoded))>maxBytes)throw Error('Snapshot bound');
          seen.add(id);records.push([id,hash(encoded)]);after=key;
        }
        if(page.length<pageSize)break;
        continued=true;[page]=await guardedRead([table.page(after,pageSize)]);
      }
      // Preserve the historical canonical digest ordering, which is not
      // SQLite UTF-8 key ordering for every Unicode string.
      records.sort(([a],[b])=>a<b?-1:a>b?1:0);digests[name]=hash(JSON.stringify(records));
    }
    if(continued)schemaCheck((await guardedRead([schemaQuery]))[0],provider);
    checkTime();
    const seal=checkpoint({epoch:anchor.epoch,revision:anchor.revision,digest:hash(JSON.stringify([schemaVersion,digests])),schema:schemaVersion,tables:names.length});
    return {guard:anchor,seal};
  }
  async function verify(proof,phase,expectedReceipt){
    proof=checkpoint(proof);
    const actual=await capture();
    if(!sameSeal(actual.guard,proof,phase)||!equal(actual.seal,proof)||expectedReceipt!==undefined&&!equal(actual.guard.receipt,expectedReceipt))throw Error('Sealed data mismatch');
    return true;
  }
  async function freeze(expected){
    const {guard,seal}=expected;
    if(guard.phase!=='active'||guard.epoch!==seal.epoch||guard.revision!==seal.revision)throw Error('Freeze mismatch');
    if(!equal(await inspect(),guard))throw Error('Freeze not confirmed');
    // While the digest was calculated, any newer fenced write increments
    // revision. The guarded CAS then matches zero rows instead of freezing
    // an older snapshot. NO publish before acknowledged readback.
    const [rows]=await run([op(`UPDATE ${GUARD} SET phase='frozen',digest=?1
      WHERE id=1 AND phase='active' AND epoch=CAST(?2 AS INTEGER) AND revision=CAST(?3 AS INTEGER)
      AND digest=?4 AND NOT EXISTS(SELECT 1 FROM ${TICKET}) RETURNING phase`,[seal.digest,seal.epoch,seal.revision,guard.digest])]);
    if(rows.length!==1||rows[0].phase!=='frozen')throw Error('Freeze not confirmed');
    await verify(seal,'frozen',guard.receipt);
    return seal;
  }
  async function activate(proof,newEpoch,fromPhase,transfer){
    proof=checkpoint(proof);
    if(!['standby','frozen'].includes(fromPhase)||nextEpoch(proof.epoch)!==newEpoch||
       !hex(transfer?.id)||!providers.includes(transfer.from))throw Error('Activation mismatch');
    await verify(proof,fromPhase);
    const [rows,receipt]=await run([op(`UPDATE ${GUARD} SET phase='active',epoch=CAST(?1 AS INTEGER)
      WHERE id=1 AND phase=?2 AND epoch=CAST(?3 AS INTEGER) AND revision=CAST(?4 AS INTEGER)
      AND digest=?5 AND NOT EXISTS(SELECT 1 FROM ${TICKET})
      AND NOT EXISTS(SELECT 1 FROM ${RECEIPT} WHERE epoch>=CAST(?1 AS INTEGER))
      RETURNING CAST(epoch AS TEXT) AS epoch`,[newEpoch,fromPhase,proof.epoch,proof.revision,proof.digest]),
      op(`INSERT INTO ${RECEIPT}(id,epoch,transfer_id,from_provider,checkpoint_digest,revision) VALUES (1,
      CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM ${GUARD} WHERE id=1 AND phase='active'
      AND epoch=CAST(?1 AS INTEGER) AND revision=CAST(?5 AS INTEGER) AND digest=?4)
      THEN CAST(?1 AS INTEGER) ELSE NULL END,?2,?3,?4,CAST(?5 AS INTEGER))
      ON CONFLICT(id) DO UPDATE SET epoch=excluded.epoch,transfer_id=excluded.transfer_id,
      from_provider=excluded.from_provider,checkpoint_digest=excluded.checkpoint_digest,revision=excluded.revision
      RETURNING transfer_id`,[newEpoch,transfer.id,transfer.from,proof.digest,proof.revision])]);
    if(rows.length!==1||rows[0].epoch!==newEpoch||receipt.length!==1||receipt[0].transfer_id!==transfer.id)
      throw Error('Activation not confirmed');
    const row=await inspect();
    if(row.phase!=='active'||row.epoch!==newEpoch||BigInt(row.revision)<BigInt(proof.revision)||
      !receiptMatches(row,{epoch:newEpoch,transfer,checkpoint:proof}))throw Error('Activation not confirmed');
  }
  return {inspect,read,capture,verify,freeze,activate,write:(epoch,sql)=>{
    if(!Array.isArray(sql)||sql.some(item=>typeof item?.sql!=='string'||/portable_election_fixture_receipt/i.test(item.sql)))
      throw Error('Invalid fixture operation');
    return guardedBatch({epoch,runAtomic})(sql);
  }};
}
function isolatedElection({witness,adapters}){
  if(typeof witness?.load!=='function'||typeof witness?.cas!=='function'||
     !exact(adapters,providers)||providers.some(name=>!['inspect','read','capture','verify','freeze','activate','write'].every(k=>typeof adapters[name]?.[k]==='function')))
    throw Error('Four fixture providers and one authoritative witness required');
  let seen=null,certified=null,booted=false,tail=Promise.resolve();
  function serial(fn){const result=tail.then(fn);tail=result.catch(()=>{});return result;}
  async function live(){
    const s=authority(await witness.load());
    if(seen&&(BigInt(s.epoch)<BigInt(seen.epoch)||BigInt(s.checkpoint.revision)<BigInt(seen.checkpoint.revision)||s.epoch===seen.epoch&&(
      s.source!==seen.source||!equal(s.transfer,seen.transfer)||seen.ready&&(!s.ready||!equal(s.checkpoint,seen.checkpoint))||
      !seen.ready&&!s.ready&&!equal(s.checkpoint,seen.checkpoint))))throw Error('Authority rollback');
    seen=s;
    return s;
  }
  async function confirm(s){if(!equal(await live(),s))throw Error('Authority changed');}
  async function transition(old,next){
    // A lost CAS result may have committed. Never act on the speculative
    // next state; read the single authority again and match the exact nonce.
    try{await witness.cas(old,next);}catch{}
    await confirm(next);
  }
  async function boot(){
    booted=false;certified=null;
    const s=await live();
    // A cold start has no trusted prior seal. A missing guard can hide a
    // newer owner after authoritative storage rollback, so require all four.
    const guards=Object.fromEntries(await Promise.all(providers.map(async n=>[n,await adapters[n].inspect()])));
    if(providers.some(n=>BigInt(guards[n].epoch)>BigInt(s.epoch)||n!==s.source&&guards[n].phase==='active'))
      throw Error('Conflicting guard');
    const owner=guards[s.source];
    if(s.ready){
      if(s.transfer&&!receiptIdentityMatches(owner,s))throw Error('Activation receipt mismatch');
      await adapters[s.source].verify(s.checkpoint,'frozen');
      certified=s;
    }else if(owner.phase==='active'&&owner.epoch===s.epoch){
      if(BigInt(owner.revision)<BigInt(s.checkpoint.revision)||!receiptMatches(owner,s))throw Error('Activation receipt mismatch');
    }else if(owner.phase==='frozen'&&owner.epoch===s.epoch){
      const snapshot=await adapters[s.source].capture();
      if(snapshot.guard.digest!==snapshot.seal.digest||!receiptMatches(snapshot.guard,s))throw Error('Frozen mismatch');
    }else{
      if(owner.phase!==(s.transfer.from===s.source?'frozen':'standby')||!sameSeal(owner,s.checkpoint,owner.phase))throw Error('Activation mismatch');
      await adapters[s.source].verify(s.checkpoint,owner.phase);
    }
    await confirm(s);booted=true;
    return {source:s.source,epoch:s.epoch,ready:s.ready,eligible:false};
  }
  function requireBoot(){if(!booted)throw Error('Cold guard verification required');}
  async function recover(s){
    if(s.ready||!s.transfer)throw Error('No elected writer');
    await confirm(s);
    const row=await adapters[s.source].inspect();
    if(row.phase==='active'&&row.epoch===s.epoch){
      if(BigInt(row.revision)<BigInt(s.checkpoint.revision)||!receiptMatches(row,s))throw Error('Activation receipt mismatch');
    }else{
      if(row.phase!==(s.transfer.from===s.source?'frozen':'standby')||!sameSeal(row,s.checkpoint,row.phase))throw Error('Activation mismatch');
      // After a lost activation response, a subsequent explicit recovery
      // may verify an already active guard. Never retry app writes.
      await adapters[s.source].activate(s.checkpoint,s.epoch,row.phase,s.transfer);
    }
    await confirm(s);
    return {source:s.source,epoch:s.epoch,writerConfirmed:true,eligible:false};
  }
  async function promote(target){
    requireBoot();
    if(!providers.includes(target))throw Error('Invalid target');
    const prior=await live();
    if(!prior.ready||!certified||!equal(certified,prior))throw Error('No locally certified sealed checkpoint');
    const phase=target===prior.source?'frozen':'standby';
    await adapters[target].verify(prior.checkpoint,phase);
    await confirm(prior);
    const next=authority({...prior,source:target,epoch:nextEpoch(prior.epoch),ready:false,
      transfer:{id:randomBytes(32).toString('hex'),from:prior.source}});
    await transition(prior,next);certified=null;
    return recover(next);
  }
  async function freeze(){
    requireBoot();const s=await live();
    if(s.ready)throw Error('Writer already sealed');
    const captured=await adapters[s.source].capture();
    if(captured.guard.epoch!==s.epoch||BigInt(captured.guard.revision)<BigInt(s.checkpoint.revision)||!receiptMatches(captured.guard,s))throw Error('Freeze mismatch');
    await confirm(s);
    let seal;
    if(captured.guard.phase==='frozen'){
      seal=captured.seal;await adapters[s.source].verify(seal,'frozen');
    }else{
      seal=await adapters[s.source].freeze(captured);
    }
    await confirm(s);
    // No automatic publish or promotion. Replication must separately create
    // a verified identical standby of this exact checkpoint.
    return checkpoint(seal);
  }
  async function publish(seal,standbys){
    requireBoot();seal=checkpoint(seal);const s=await live();
    if(s.ready||s.epoch!==seal.epoch||BigInt(seal.revision)<BigInt(s.checkpoint.revision)||
      !Array.isArray(standbys)||!standbys.length||new Set(standbys).size!==standbys.length||
      standbys.some(n=>n===s.source||!providers.includes(n)))throw Error('Publish mismatch');
    await adapters[s.source].verify(seal,'frozen');
    if(!receiptMatches(await adapters[s.source].inspect(),s))throw Error('Activation receipt mismatch');
    for(const n of standbys)await adapters[n].verify(seal,'standby');
    await confirm(s);
    const next=authority({...s,ready:true,checkpoint:seal});
    await transition(s,next);certified=next;
    return {source:next.source,epoch:next.epoch,ready:true,eligible:false};
  }
  async function write(application){
    requireBoot();const s=await live();
    if(s.ready)throw Error('Sealed writer');
    const row=await adapters[s.source].inspect();
    if(row.phase!=='active'||row.epoch!==s.epoch||!receiptMatches(row,s)||BigInt(row.revision)<BigInt(s.checkpoint.revision))throw Error('Writer not confirmed');
    await confirm(s);
    // Local atomic ticket assertion rejects a stale writer if freeze/election
    // occurs between this authority read and the data write transaction.
    return adapters[s.source].write(s.epoch,application);
  }
  async function selectNamed(){
    requireBoot();
    const s=await live();
    // All four older election fixtures use SQLite, so expose named
    // application SQL only for the actual SQLite provider dialects.
    if(s.ready||!['Cloudflare D1','Turso'].includes(s.source))throw Error('No isolated SQLite writer');
    const row=await adapters[s.source].inspect();
    if(row.phase!=='active'||row.epoch!==s.epoch||!receiptMatches(row,s)||BigInt(row.revision)<BigInt(s.checkpoint.revision))throw Error('Writer not confirmed');
    await confirm(s);return {provider:s.source,epoch:s.epoch};
  }
  async function dispatchNamed(lease,batch){
    const s=await live();
    if(s.ready||s.source!==lease.provider||s.epoch!==lease.epoch)throw Error('Named authority changed');
    if(batch.every(({sql})=>/^\s*SELECT\b/i.test(sql))){
      const result=await adapters[s.source].read(batch);
      const guard=result.guard;
      if(guard.phase!=='active'||guard.epoch!==s.epoch||!receiptMatches(guard,s)||BigInt(guard.revision)<BigInt(s.checkpoint.revision))throw Error('Read authority not confirmed');
      await confirm(s);return result.rows;
    }
    return write(batch);
  }
  async function verifyNamedSchema(){
    const lease=await selectNamed(),before=await live(),capture=await adapters[lease.provider].capture();
    if(before.source!==lease.provider||before.epoch!==lease.epoch||capture.guard.phase!=='active'||capture.guard.epoch!==lease.epoch||
      !receiptMatches(capture.guard,before)||BigInt(capture.guard.revision)<BigInt(before.checkpoint.revision)||capture.seal.schema!==schemaVersion||capture.seal.tables!==names.length)throw Error('Isolated schema unconfirmed');
    await confirm(before);return true;
  }
  const named=createNamedDispatch({serialize:serial,select:selectNamed,dispatch:dispatchNamed}).api;
  return Object.freeze({boot:()=>serial(boot),promote:n=>serial(()=>promote(n)),freeze:()=>serial(freeze),
    publish:(p,n)=>serial(()=>publish(p,n)),recover:()=>serial(async()=>{requireBoot();return recover(await live());}),
    write:ops=>serial(()=>write(ops)),named:()=>named,verifyExistingSchema:()=>serial(verifyNamedSchema),eligible:false});
}
module.exports={RECEIPT,receiptMigration,providers,authority,checkpoint,fixtureAdapter,isolatedElection};
