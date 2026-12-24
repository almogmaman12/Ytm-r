'use strict';
// Gated PostgreSQL replay implementation. The injected transaction must
// already hold the current writer guard, with D1 confirmation and local
// writer_epoch set. Receipt and mutation are in the same application tables
// replicated by the existing seal. Never replay on a cache or read replica.
const {cleanLayout}=require('./phone-layout');
const {encodeValue}=require('./cloud-portable');
const {createHash}=require('node:crypto');
function receiptKey(op){
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(op.operationId)||
    ![op.scope,op.owner,op.digest].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x))||
    !Number.isSafeInteger(op.expiresAt)||BigInt(encodeValue('int64',op.expectedVersion))<0n)throw Error('Invalid replay');
  const canonical={operationId:op.operationId,scope:op.scope,owner:op.owner,expectedVersion:op.expectedVersion,
    layout:cleanLayout(op.layout)};
  const digest=createHash('sha256').update('ytmr-cloud-outbox-intent-v1')
    .update('\0').update(JSON.stringify(canonical)).digest('hex');
  if(op.digest!==digest)throw Error('Receipt binding mismatch');
  return 'layout-receipt:'+op.operationId;
}
function layoutReceipts({fenced,read,authorizeLocked}){
  if(![fenced,read,authorizeLocked].every(f=>typeof f==='function'))throw Error('Missing transaction boundary');
  async function find(q,op){
    const [r]=await q('SELECT data::text AS data FROM ytmr_private_config_v1 WHERE name=$1',[receiptKey(op)]);
    if(!r)return null;
    const proof=JSON.parse(r.data);
    if(proof.digest!==op.digest||proof.scope!==op.scope||proof.owner!==op.owner||proof.operationId!==op.operationId)
      throw Error('Receipt conflict');
    return proof;
  }
  const lookupReceipt=op=>find(read,op);
  const applyLayoutOnce=op=>fenced(async q=>{
    const previous=await find(q,op);
    if(previous)return previous;
    const {operationId,scope,owner,expectedVersion,digest}=op;
    const result={operationId,scope,owner,expectedVersion,digest};
    const allowed=await authorizeLocked(q,{scope,owner});
    if(typeof allowed!=='boolean')throw Error('Owner unavailable');
    if(!allowed)result.status='revoked';
    else{
      const [entry]=await q(`UPDATE ytmr_phone_layout_v1 SET layout=$2::jsonb,
        updated=GREATEST(updated+1,floor(extract(epoch from clock_timestamp())*1000)::bigint),
        lease_until=clock_timestamp()+interval '6 seconds'
        WHERE room=$1 AND updated=$3::bigint AND (lease_until IS NULL OR lease_until<=clock_timestamp())
        AND clock_timestamp()<to_timestamp($4::bigint/1000.0)
        RETURNING updated::text AS version`,[scope,JSON.stringify(cleanLayout(op.layout)),expectedVersion,String(op.expiresAt)]);
      if(entry){result.status='applied';result.version=entry.version;}
      else{
        const [row]=await q('SELECT clock_timestamp()>=to_timestamp($1::bigint/1000.0) AS expired',[String(op.expiresAt)]);
        result.status=row.expired?'expired':'conflict';
      }
    }
    // A racing duplicate must abort the transaction, not silently commit.
    await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[receiptKey(op),JSON.stringify(result)]);
    return result;
  });
  return {applyLayoutOnce,lookupReceipt};
}
module.exports={layoutReceipts};
