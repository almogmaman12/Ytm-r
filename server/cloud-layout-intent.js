'use strict';
// One canonical layout intent and receipt contract for the gated outbox
// and native receipt adapter. These helpers never grant authority or replay.
const {createHash}=require('node:crypto');
const {cleanLayout}=require('./phone-layout');
const MAX=9223372036854775807n;
const validId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(v);
const validIdentity=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const validVersion=v=>typeof v==='string'&&/^(0|[1-9]\d{0,18})$/.test(v)&&BigInt(v)<=MAX;
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const fail=code=>Object.assign(Error('Cloud queue '+code),{code});
function validateCommand(input,principal){
  if(!validIdentity(principal?.scope)||!validIdentity(principal.owner))throw fail('unauthorized');
  if(!exact(input,['operationId','expectedVersion','layout'])||!validId(input.operationId)||!validVersion(input.expectedVersion)||BigInt(input.expectedVersion)>=MAX)throw fail('invalid_operation');
  let layout;try{layout=cleanLayout(input.layout);}catch{throw fail('invalid_operation');}
  return {operationId:input.operationId,scope:principal.scope,owner:principal.owner,expectedVersion:input.expectedVersion,layout};
}
// Keep the exact original canonical field order/domain. Enqueue expiry is
// authenticated separately by ciphertext AAD, not part of stable intent.
function requestDigest(op){
  const {operationId,scope,owner,expectedVersion,layout}=op;
  const canonical=validateCommand({operationId,expectedVersion,layout},{scope,owner});
  return createHash('sha256').update('ytmr-cloud-outbox-intent-v1').update('\0').update(JSON.stringify(canonical)).digest('hex');
}
function validateReceipt(receipt,op){
  const keys=['operationId','scope','owner','expectedVersion','digest','status'];
  const applied=receipt?.status==='applied',hasVersion=receipt&&Object.hasOwn(receipt,'version');
  // Native terminal proofs omit version for non-applied outcomes; the
  // older consumer also accepted an optional valid version. Keep both.
  if(!exact(receipt,applied||hasVersion?[...keys,'version']:keys)||!['applied','conflict','revoked','expired'].includes(receipt.status)||
    receipt.operationId!==op.operationId||receipt.scope!==op.scope||receipt.owner!==op.owner||receipt.expectedVersion!==op.expectedVersion||receipt.digest!==requestDigest(op)||
    (hasVersion&&!validVersion(receipt.version))||(applied&&(!hasVersion||BigInt(receipt.version)<=BigInt(op.expectedVersion))))throw fail('unverified_receipt');
  return receipt.status;
}
module.exports={validId,validIdentity,validVersion,validateCommand,requestDigest,validateReceipt};
