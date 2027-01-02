'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const postgres=require('./cloud-postgres'),{ledger}=require('./cloud-ledger');
const {canonicalJson}=require('./cloud-portable');
const {HOT_PREFIX,createNativeReceiptArchiveCodec}=require('./cloud-native-receipt-archive-codec');
const {captureGuardedNativeReceiptHistory}=require('./cloud-native-receipt-history-extraction');
const h=x=>crypto.createHash('sha256').update(x).digest('hex'),secret=crypto.randomBytes(32),archiveKey=crypto.randomBytes(32),namespace=h('isolated namespace');
const at=1800000000000;
function receipt(provider,base='30'){
 const id=crypto.randomUUID(),name=HOT_PREFIX+id,body={version:1,scope:h('room'),provider,epoch:'9',baseRevision:base,effectRevision:String(BigInt(base)+2n),createdAt:at,
  kind:'legacy-native-alert-mark-read',operationId:id,readAt:at,appliedReadAt:at,priorDigest:null,effectDigest:h('effect')};
 const key=crypto.hkdfSync('sha256',secret,'ytmr-native-alert-receipt-v1','legacy-native-receipts',32),iv=crypto.randomBytes(12);
 const c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(name));
 return {name,raw:canonicalJson(JSON.stringify({version:1,ciphertext:Buffer.concat([iv,c.update(JSON.stringify(body)),c.final(),c.getAuthTag()]).toString('base64')}))};
}
function fixture(provider,mode='valid'){
 const proof={source:provider,epoch:'9',cursor:'32',digest:h('checkpoint'),verifiedAt:at,tables:18};
 const live={source:provider,epoch:9,ready:true,cursor:proof.cursor,digest:proof.digest,verifiedAt:proof.verifiedAt,tables:18,history:[]};
 const rows=[receipt(provider,'28'),receipt(provider)].sort((a,b)=>a.name.localeCompare(b.name));
 let connections=0,guardReads=0,lookups=0,witnessReads=0,closed=false;
 const pool=postgres.poolFor(provider,{DATABASE_URL:'postgresql://synthetic:unused@synthetic.neon.tech:5432/synthetic',
  SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:unused@aws-0-test.pooler.supabase.com:5432/postgres'});
 // Real branded endpoint/active query wrapper, with a local synthetic
 // connection. There is no provider/network call in these tests.
 pool.connect=async()=>{
  connections++;
  return {query:async(sql,params)=>{
   if(sql==='COMMIT'||sql==='ROLLBACK'||sql.startsWith('BEGIN;'))return {rows:[]};
   if(sql.startsWith('SELECT epoch::text,revision::text,phase,digest FROM ytmr_writer_guard')){
    guardReads++;
    const row={epoch:'9',revision:mode==='guard-drift'&&guardReads===2?'33':'32',phase:'frozen',digest:proof.digest};
    return {rows:[row]};
   }
   if(sql.startsWith('SELECT name,CASE WHEN octet_length(data::text)')){
    lookups++;assert.match(sql,/WHERE name=ANY\(\$1::text\[\]\)/);assert(!/LIKE|OFFSET|COUNT|LIMIT/i.test(sql));
    assert.deepEqual(params,[rows.map(r=>r.name),2048]);
    return {rows:mode==='missing'?[rows[0]]:mode==='bad-order'?[...rows].reverse():rows};
   }
   assert.fail('Unexpected database operation');
  },release:()=>{}};
 };
 const endpoint=postgres.endpoint(provider,pool,()=>{});
 const witness=ledger({CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'synthetic'},
  ()=>{},undefined,async(_url,request)=>{
   witnessReads++;assert.equal(JSON.parse(request.body).sql,'SELECT body FROM ytmr_writer_v1 WHERE id=1');
   const state=mode==='witness-drift'&&witnessReads===2?{...live,verifiedAt:at+1}:live;
   return {ok:true,json:async()=>({success:true,result:[{success:true,results:[{body:JSON.stringify(state)}],meta:{served_by_primary:mode!=='no-primary'}}]})};
  });
 const options={endpoint,expectedSeal:proof,isCurrentSeal:x=>!closed&&x===proof&&mode!=='stale',
  readWitnessReadOnly:witness.loadReadOnly,observedSealedDigest:witness.observedSealedDigest,budget:()=>mode!=='quota',
  receiptKey:secret.toString('hex'),archiveKey,namespace,names:rows.map(r=>r.name)};
 return {endpoint,options,rows,live,counts:()=>({connections,guardReads,lookups,witnessReads}),close:()=>{closed=true;}};
}
for(const provider of ['Neon','Supabase'])test(provider+' fixed capture only inside current existing guarded transaction; one indexed bounded read',async()=>{
 const f=fixture(provider);
 await assert.rejects(captureGuardedNativeReceiptHistory({...f.options,query:()=>assert.fail('unbranded raw query')}));
 assert.deepEqual(f.counts(),{connections:0,guardReads:0,lookups:0,witnessReads:0});
 const result=await f.endpoint.transaction(query=>captureGuardedNativeReceiptHistory({...f.options,query}));
 assert.deepEqual(f.counts(),{connections:1,guardReads:2,lookups:1,witnessReads:2});
 assert.equal(result.checkpoint.owner,provider);assert.equal(result.checkpoint.resourceDigest,postgres.endpointResourceDigest(f.endpoint));
 assert.equal(result.checkpoint.authorityDigest,h(JSON.stringify(f.live)));
 assert.equal(result.checkpoint.revision,'32');assert.equal(result.publicationAuthorized,false);assert.equal(result.pruneAllowed,false);assert.equal(result.applicationAck,false);
 const opened=createNativeReceiptArchiveCodec({key:archiveKey,namespace}).openSegment(result.candidate.segment.name,result.candidate.segment.raw);
 assert.deepEqual(opened.entries,f.rows);
});
test('stale/changed guards, missing primary proof, incomplete receipt rows, duplicate/oversized names and quota fail without alternate read or mutation',async()=>{
 for(const mode of ['guard-drift','witness-drift','no-primary','missing','bad-order','stale','quota']){
  const f=fixture('Neon',mode);
  await assert.rejects(f.endpoint.transaction(query=>captureGuardedNativeReceiptHistory({...f.options,query})),
   {code:'NATIVE_RECEIPT_CAPTURE_UNCONFIRMED'});
  assert.equal(f.counts().connections,1);assert(f.counts().lookups<=1);assert(f.counts().witnessReads<=2);
  if(['no-primary','stale','quota'].includes(mode))assert.equal(f.counts().lookups,0);
 }
 const f=fixture('Supabase');
 for(const names of [[f.rows[0].name,f.rows[0].name],Array.from({length:33},()=>HOT_PREFIX+crypto.randomUUID())]){
  await assert.rejects(f.endpoint.transaction(query=>captureGuardedNativeReceiptHistory({...f.options,query,names})));
 }
 assert.equal(f.counts().guardReads,0);assert.equal(f.counts().lookups,0);assert.equal(f.counts().witnessReads,0);
});
