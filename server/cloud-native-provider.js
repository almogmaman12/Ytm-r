'use strict';
// Private batch boundary for the trusted named compiler and independent
// journal only. Never expose SQL, credentials or this capability to a client.
// A local commit records materialization, not independent acceptance or ACK.
const atomic=require('./cloud-atomic');
const {GUARD,TICKET,guardedBatch,fenceMigration}=require('./cloud-sqlite-fence');
const nativeProviders=new WeakMap();
const bindingTable='ytmr_native_owner_binding',receipts='ytmr_native_operation_receipts';
const max=9223372036854775807n;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const counter=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=max;
const op=(sql,...params)=>({sql,params});
const fail=()=>Error('Native provider outcome unconfirmed');
const pgProvider=name=>{
  if(!['Neon','Supabase','Cloudflare D1','Turso'].includes(name))throw fail();
  return name==='Neon'||name==='Supabase';
};
function encrypted(x){
  if(typeof x!=='string'||x.length>1500000)return false;
  const b=Buffer.from(x,'base64');
  return b.length>=29&&b.toString('base64')===x;
}
// Explicit provisioning on an empty independent generation after application
// schema creation. No seed of identity, epoch, active phase, or writer grant.
function nativeProviderMigration(provider){
  const pg=pgProvider(provider);
  return [
    ...pg?[op(`CREATE TABLE ${GUARD} (id INTEGER PRIMARY KEY CHECK(id=1),
      epoch BIGINT NOT NULL CHECK(epoch>=0),phase TEXT NOT NULL CHECK(phase IN ('standby','active','frozen')),
      revision BIGINT NOT NULL CHECK(revision>=0),digest TEXT NOT NULL CHECK(length(digest) IN (0,64)))`),
      op(`INSERT INTO ${GUARD} VALUES (1,0,'standby',0,'')`)]:fenceMigration(),
    op(`CREATE TABLE ${bindingTable} (id INTEGER PRIMARY KEY CHECK(id=1),namespace TEXT NOT NULL,
      provider TEXT NOT NULL,resource_digest TEXT NOT NULL)`),
    op(`CREATE TABLE ${receipts} (handle TEXT PRIMARY KEY NOT NULL CHECK(length(handle)=64),
      ciphertext TEXT NOT NULL,revision BIGINT UNIQUE NOT NULL CHECK(revision>0))`)
  ];
}
function createNativeProvider({provider,transaction,binding,env,fetchImpl}={}){
  const pg=pgProvider(provider);
  if(pg&&typeof transaction!=='function')throw fail();
  const run=pg?atomic.postgres(transaction):provider==='Cloudflare D1'?atomic.d1(binding):
    atomic.tursoHTTP(env,fetchImpl,{maxResponseBytes:32*1024*1024});
  const param=i=>(pg?'$':'?')+i;
  function gate(lease){
    const {namespace,resourceDigest,epoch,revision}=lease;
    if(lease.provider!==provider||!hex(namespace)||!hex(resourceDigest)||!counter(epoch)||epoch==='0'||!counter(revision))throw fail();
    // PG locks the one guard and binding for the full transaction. SQLite
    // batch() and Hrana execute the check and statements in one transaction.
    const bounds=[];
    let deadline='';
    if(lease.validFrom!==undefined||lease.validThrough!==undefined){
      const {validFrom,validThrough}=lease;
      if(!Number.isSafeInteger(validFrom)||!Number.isSafeInteger(validThrough)||validFrom<=0||validThrough<=validFrom)throw fail();
      const clock=pg?'floor(extract(epoch from clock_timestamp())*1000)':"CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)";
      deadline=' AND '+clock+'>=CAST('+param(6)+' AS BIGINT) AND '+clock+'<CAST('+param(7)+' AS BIGINT)';
      bounds.push(String(validFrom),String(validThrough));
    }
    const match=`SELECT 1 FROM ${GUARD} g JOIN ${bindingTable} b ON b.id=g.id
      WHERE g.id=1 AND g.phase='active' AND g.epoch=CAST(${param(1)} AS BIGINT)
      AND g.revision=CAST(${param(2)} AS BIGINT) AND b.namespace=${param(3)}
      AND b.resource_digest=${param(4)} AND b.provider=${param(5)}${deadline}
      ${pg?'FOR UPDATE':'AND NOT EXISTS (SELECT 1 FROM '+TICKET+')'}`;
    return op(pg?`SELECT 1/(CASE WHEN EXISTS(${match}) THEN 1 ELSE 0 END) AS valid`:
      `SELECT CASE WHEN EXISTS(${match}) THEN 1 ELSE json_extract('native fence','$') END AS valid`,
      epoch,revision,namespace,resourceDigest,provider,...bounds);
  }
  function application(batch,readOnly){
    return atomic.checked(batch).map(({sql,params})=>{
      // Defense in depth for compiler output, not a SQL sandbox.
      if(!/^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(sql)||
        /;|--|\/\*|ytmr_(?:native_|portable_writer_|writer_|shadow_|outbox_)|sqlite_(?:schema|master)/i.test(sql)||
        readOnly&&/\b(INSERT|DELETE|UPDATE|REPLACE|INTO)\b/i.test(sql))throw fail();
      return {sql,params:[...params]};
    });
  }
  const valid=rows=>rows.length===1&&rows[0].valid===1;
  async function guardedRead(lease,batch){
    const check=gate(lease),rows=await run([check,...batch,check]);
    if(!atomic.batchResults(rows,batch.length+2)||!valid(rows[0])||!valid(rows.at(-1)))throw fail();
    return rows.slice(1,-1);
  }
  async function readReceipt(lease,handle){
    if(!hex(handle))throw fail();
    const revision=lease.revision;
    const [rows]=await guardedRead(lease,[op(`SELECT handle,ciphertext,CAST(revision AS TEXT) AS revision
      FROM ${receipts} WHERE handle=${param(1)}`,handle)]);
    if(!rows.length)return null;
    const r=rows[0];
    if(rows.length!==1||r.handle!==handle||!encrypted(r.ciphertext)||!counter(r.revision)||
      r.revision==='0'||BigInt(r.revision)>BigInt(revision))throw fail();
    return Object.freeze({handle,ciphertext:r.ciphertext,revision:r.revision});
  }
  async function apply(lease,batch,{handle,ciphertext}){
    const check=gate(lease),{epoch,revision}=lease;
    if(!hex(handle)||!encrypted(ciphertext)||BigInt(revision)>=max)throw fail();
    const next=String(BigInt(revision)+1n);
    const app=application(batch,false);
    // Duplicate handles and reused revisions MUST abort the whole batch.
    const insert=op(`INSERT INTO ${receipts}(handle,ciphertext,revision)
      VALUES (${param(1)},${param(2)},CAST(${param(3)} AS BIGINT))
      RETURNING handle,CAST(revision AS TEXT) AS revision`,handle,ciphertext,next);
    let rows;
    if(pg){
      const advance=op(`UPDATE ${GUARD} SET revision=revision+1,digest='' WHERE id=1
        RETURNING CAST(revision AS TEXT) AS revision`);
      rows=await run([check,insert,...app,advance,gate({...lease,revision:next})]);
      if(!atomic.batchResults(rows,app.length+4)||!valid(rows[0])||!valid(rows.at(-1))||
        rows.at(-2).length!==1||rows.at(-2)[0].revision!==next)throw fail();
      rows=rows.slice(1,-2);
    }else{
      const runAtomic=async body=>{
        const end=gate({...lease,revision:next});
        const result=await run([check,...body,end]);
        if(!atomic.batchResults(result,body.length+2)||!valid(result[0])||!valid(result.at(-1)))throw fail();
        return result.slice(1,-1);
      };
      rows=await guardedBatch({epoch,expectedRevision:revision,runAtomic})([insert,...app]);
    }
    if(rows[0].length!==1||rows[0][0].handle!==handle||rows[0][0].revision!==next)throw fail();
    return rows.slice(1);
  }
  // Schema and every keyset page use the same immutable fence. A change
  // of revision between pages fails before any inventory can be returned.
  async function capture(lease,budget){
    const fixed=Object.freeze({...lease});
    if(typeof budget!=='function')throw fail();
    const dialect=pg?'postgres':provider==='Turso'?'turso':'d1';
    return require('./cloud-checkpoints').inventory({
      provider:dialect,run:batch=>guardedRead(fixed,batch)
    },()=>budget()===true);
  }
  // Do not leak transport/driver details, especially unique key errors.
  const safe=fn=>async(...args)=>{try{return await fn(...args);}catch{throw fail();}};
  const api=Object.freeze({apply:safe(apply),capture:safe(capture),readReceipt:safe(readReceipt),
    read:safe((lease,batch)=>guardedRead(lease,application(batch,true)))});
  nativeProviders.set(api,provider);return api;
}
module.exports={createNativeProvider,nativeProviderMigration,isNativeRuntimeProvider:(api,provider)=>nativeProviders.get(api)===provider};
