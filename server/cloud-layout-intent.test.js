'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {cleanLayout}=require('./phone-layout');
const {validateCommand,requestDigest,validateReceipt}=require('./cloud-layout-intent');
const {layoutReceipts}=require('./cloud-receipts');
const operationId='12345678-1234-4abc-8abc-123456789abc',scope='a'.repeat(64),owner='b'.repeat(64),expectedVersion='9007199254740993';
const layout={landing:'dashboard',density:'compact',actions:['next'],cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const canonical={operationId,scope,owner,expectedVersion,layout:cleanLayout(layout)};
const oldDigest=createHash('sha256').update('ytmr-cloud-outbox-intent-v1').update('\0').update(JSON.stringify(canonical)).digest('hex');
const op={...canonical,expiresAt:1800000000000,digest:oldDigest};
const receipt={operationId,scope,owner,expectedVersion,digest:oldDigest,status:'applied',version:'9007199254740994'};
test('exact legacy canonical bytes and expiry independent operation identity',()=>{
  assert.deepEqual(validateCommand({operationId,expectedVersion,layout},{scope,owner}),canonical);
  assert.equal(requestDigest(op),oldDigest);assert.equal(requestDigest({...op,expiresAt:op.expiresAt+1}),oldDigest);
  for(const version of [9007199254740992,'01','9223372036854775807','-1'])assert.throws(()=>requestDigest({...op,expectedVersion:version}),{code:'invalid_operation'});
  assert.notEqual(requestDigest({...op,owner:'c'.repeat(64)}),oldDigest);
});
test('native terminal shape and bounded legacy optional version',()=>{
  assert.equal(validateReceipt(receipt,op),'applied');
  for(const status of ['conflict','revoked','expired']){
    const {version,...native}=receipt;
    assert.equal(validateReceipt({...native,status},op),status);assert.equal(validateReceipt({...receipt,status},op),status);
  }
  for(const patch of [{expectedVersion:'2'},{version:expectedVersion},{digest:'f'.repeat(64)},{scope:'c'.repeat(64)},{owner:'c'.repeat(64)},{operationId:'22345678-1234-4abc-8abc-123456789abc'},{status:'queued'},{version:9007199254740992},{extra:true}])assert.throws(()=>validateReceipt({...receipt,...patch},op),{code:'unverified_receipt'});
});
test('native stored receipt readback refuses duplicate rows or malformed base with no writes',async()=>{
  let rows=[{data:JSON.stringify(receipt)}],writes=0;
  const read=async sql=>{assert.match(sql,/^SELECT/);return rows;};
  const native=layoutReceipts({read,fenced:async fn=>fn(async(sql)=>{if(!sql.startsWith('SELECT'))writes++;return read(sql);}),authorizeLocked:async()=>true});
  assert.deepEqual(await native.lookupReceipt(op),receipt);
  rows=[{data:JSON.stringify({...receipt,expectedVersion:'2'})}];
  await assert.rejects(native.lookupReceipt(op));await assert.rejects(native.applyLayoutOnce(op));
  rows=[{data:JSON.stringify(receipt)},{data:JSON.stringify(receipt)}];
  await assert.rejects(native.lookupReceipt(op));assert.equal(writes,0);
});

test('revoked owner cannot redisclose an existing native terminal proof',async()=>{
  let writes=0,allowed=true;
  const read=async sql=>{assert.match(sql,/^SELECT/);return [{data:JSON.stringify(receipt)}];};
  const native=layoutReceipts({read,fenced:fn=>fn(async sql=>{if(!sql.startsWith('SELECT'))writes++;return read(sql);}),authorizeLocked:async()=>allowed});
  assert.deepEqual(await native.applyLayoutOnce(op),receipt);
  allowed=false;await assert.rejects(native.applyLayoutOnce(op),/authorization unconfirmed/);assert.equal(writes,0);
});
test('new revoked terminal metadata is preserved; withdrawal after authorized mutation rolls back',async()=>{
  let ownerChecks=0,mode='revoked',store={layoutVersion:expectedVersion,proof:null};
  const fenced=async fn=>{
    const tx=structuredClone(store);
    const result=await fn(async(sql,params)=>{
      if(sql.startsWith('SELECT data'))return tx.proof?[{data:JSON.stringify(tx.proof)}]:[];
      if(sql.startsWith('UPDATE ytmr_phone_layout')){tx.layoutVersion=receipt.version;return [{version:receipt.version}];}
      if(sql.startsWith('INSERT INTO ytmr_private_config')){tx.proof=JSON.parse(params[1]);return [];}
      assert.fail('unexpected SQL');
    });
    store=tx;return result;
  };
  const native=layoutReceipts({read:async()=>[],fenced,authorizeLocked:async()=>{ownerChecks++;return mode==='revoked'?false:ownerChecks<3;}});
  assert.equal((await native.applyLayoutOnce(op)).status,'revoked');
  assert.equal(store.layoutVersion,expectedVersion);assert.equal(store.proof.status,'revoked');
  store={layoutVersion:expectedVersion,proof:null};ownerChecks=0;mode='withdraw';
  await assert.rejects(native.applyLayoutOnce(op),/authorization unconfirmed/);assert.deepEqual(store,{layoutVersion:expectedVersion,proof:null});
});
