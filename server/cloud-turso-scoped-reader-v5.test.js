'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createProtectedScopedTursoReader,verifyScopedReaderCleanup,PLAN_DIGEST,FIXED_PLAN}=require('./cloud-turso-scoped-reader-v5');
const sha=x=>c.createHash('sha256').update(x).digest('hex'),at=Date.UTC(2027,0,2,12);
const account='11111111-1111-1111-1111-111111111111',group='22222222-2222-2222-2222-222222222222',nativeBotScopeDigest=sha('native bot fixture');
const key=()=>{const k=c.generateKeyPairSync('ed25519');return {pem:k.publicKey.export({type:'spki',format:'pem'}),digest:sha(k.publicKey.export({type:'spki',format:'der'})),sign:x=>{const body=JSON.stringify(x);return {body,signature:c.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};}};};
const dashboard=key(),owner=key(),outside=key(),sourceDigest=sha(require('node:fs').readFileSync(require.resolve('./cloud-turso-scoped-reader-v5')));
const token=role=>'e30.'+Buffer.from(JSON.stringify({exp:Math.floor(at/1000)+240,fixture:role})).toString('base64url')+'.synthetic';
const tokenA=token('A'),tokenB=token('B');
const dbA={role:'A',name:'ytmr-scope-a-fixture',id:'33333333-3333-3333-3333-333333333333',host:'ytmr-scope-a-fixture.turso.io',groupUuid:group,createdAt:at-20000,creationReceiptDigest:sha('create A'),tokenDigest:sha(tokenA),tokenIssuedAt:at-4000,tokenExpiresAt:at+240000,issuanceReceiptDigest:sha('issue A'),authorization:'read-only',scope:'database'};
const dbB={...dbA,role:'B',name:'ytmr-scope-b-fixture',id:'44444444-4444-4444-4444-444444444444',host:'ytmr-scope-b-fixture.turso.io',createdAt:at-15000,creationReceiptDigest:sha('create B'),tokenDigest:sha(tokenB),issuanceReceiptDigest:sha('issue B')};
const identity=db=>({idDigest:sha(db.id),hostDigest:sha(db.host),resourceDigest:sha(JSON.stringify(['ytmr-turso-db-identity-v5',account,db.id,db.host,db.name,db.groupUuid])),groupDigest:sha(db.groupUuid)});
const before=[{idDigest:sha('old-id'),hostDigest:sha('old-host'),resourceDigest:sha('old-db'),groupDigest:sha(group)}];
const quota=(n,observedAt)=>({accountUuid:account,source:'authenticated_provider_account',limitSource:'authenticated_provider_plan',observedAt,plan:'free',catalogZeroPrice:true,organizationOverages:false,subscriptionOverages:false,inventoryComplete:true,
 usage:{databases:n,storage_bytes:4096,rows_read:10,rows_written:0,bytes_synced:0},limits:{databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000},receiptDigest:sha('quota'+n),groupCount:1,locationCount:1,groupLimit:1,locationLimit:1});
function data(){return {version:1,kind:'ytmr-turso-dashboard-scoped-evidence-v5',sourceDigest,planDigest:PLAN_DIGEST,accountUuid:account,groupUuid:group,groupLocations:['aws-us-east-1'],before:structuredClone(before),middle:[...before,identity(dbA)],after:[...before,identity(dbA),identity(dbB)],
 beforeQuota:quota(1,at-25000),middleQuota:quota(2,at-18000),afterQuota:quota(3,at-5000),candidates:[{...dbA},{...dbB}],inventoryReceiptDigest:sha('inventory fixture'),groupReceiptDigest:sha('group fixture'),issuedAt:at-1000,expiresAt:at+50000,nonce:sha('evidence fixture')};}
function proof(v,opts={}){
 const evidenceEnvelope=(opts.evidenceSigner||dashboard).sign(v);
 const approval={version:1,kind:'ytmr-turso-native-reader-owner-approval-v5',sourceDigest,planDigest:PLAN_DIGEST,evidenceDigest:sha(evidenceEnvelope.body),accountDigest:sha(account),approvalDigest:sha('approval fixture'),
 nonce:sha('approval nonce'),issuedAt:at-500,expiresAt:at+40000,providerHardCapUnavailableAccepted:true,readOnlyOnly:true,nativeBotScopeDigest};
 const ownerApprovalEnvelope=(opts.ownerSigner||owner).sign(opts.approval?opts.approval(approval):approval);
 return {evidenceEnvelope,ownerApprovalEnvelope};
}
async function fixture(t,opts={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ytmr-turso-reader-fixture-'));await fs.chmod(dir,0o700);t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 let atNow=at,mono=0;const sent=[];
 const response=(url,status,body,override)=>{const r=Response.json(body,{status});Object.defineProperty(r,'url',{value:override??url});return r;};
 const own={results:[{type:'ok',response:{type:'execute',result:{cols:[{name:'probe'}],rows:[[{type:'integer',value:'7391'}]],affected_row_count:0,last_insert_rowid:null}}},{type:'ok',response:{type:'close'}}],baton:null};
 const fetchImpl=async(url,init)=>{
  const u=new URL(url);assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.equal(u.pathname,'/v2/pipeline');assert([dbA.host,dbB.host].includes(u.host));
  const token=init.headers.Authorization;assert(['Bearer '+tokenA,'Bearer '+tokenB].includes(token));
  const body=JSON.parse(init.body);assert.equal(body.requests.length,2);assert.equal(body.requests[0].type,'execute');assert.deepEqual(body.requests[1],{type:'close'});
  const sql=body.requests[0].stmt.sql;assert(['SELECT 7391 AS probe','ATTACH "'+dbB.id+'" AS ytmr_scope_probe'].includes(sql));sent.push({url,sql,token});
  const custom=opts.fetch?.({url,sql,token,index:sent.length,response,own});if(custom)return custom;
  if((u.host===dbA.host)!==(token==='Bearer '+tokenA))return response(url,403,{error:'fixture secret body'});
  if(sql.startsWith('ATTACH'))return response(url,200,{results:[{type:'error',error:{code:'SQLITE_ERROR',message:'ATTACH not supported'}},{type:'ok',response:{type:'close'}}]});
  return response(url,200,own);
 };
 const base={...proof(data()),evidenceVerificationKey:dashboard.pem,evidenceVerificationKeyDigest:dashboard.digest,ownerVerificationKey:owner.pem,ownerVerificationKeyDigest:owner.digest,
 accountUuid:account,nativeBotScopeDigest,approvedSourceDigest:sourceDigest,tokenA,tokenB,stateDir:dir,fetchImpl,now:()=>atNow,monotonic:()=>mono};
 return {base,sent,dir,advance:ms=>{atNow+=ms;mono+=ms;}};
}
test('exact signed dashboard evidence + separate native owner approval, only two scoped tokens and five fixed SQL requests, private hashed outcome and no repeat even changed nonce',async t=>{
 const f=await fixture(t),reader=await createProtectedScopedTursoReader(f.base);assert.equal(reader.productionEligible,false);
 const outcome=await reader.run();assert.equal(outcome.status,'read_only_scope_verified_pending_dashboard_cleanup');assert.equal(outcome.requests,5);assert.equal(outcome.cleanup,'pending_dashboard_evidence');assert.equal(outcome.qualification,false);assert.equal(outcome.providerHardPerDatabaseCapVerified,false);
 assert.equal(f.sent.length,5);assert.equal(FIXED_PLAN.applicationRowsWritten,0);
 const [file]=await fs.readdir(f.dir),bytes=await fs.readFile(path.join(f.dir,file),'utf8');assert.equal((await fs.stat(path.join(f.dir,file))).mode&0o777,0o600);
 for(const raw of [tokenA,tokenB,dbA.host,dbA.id,dbB.host,dbB.id,account,'fixture secret body'])assert(!bytes.includes(raw)&&!JSON.stringify(outcome).includes(raw));
 const different=data();different.nonce=sha('new nonce');
 await assert.rejects(createProtectedScopedTursoReader({...f.base,...proof(different,{approval:a=>({...a,nonce:sha('new approval nonce'),approvalDigest:sha('new approval')})})}));
 assert.equal(f.sent.length,5);
});
test('missing/wrong signed approval, exact account/DB inventory scope, quota/no-overage and read-only issuance all fail before claim or any network',async t=>{
 const f=await fixture(t);
 for(const mutate of [
  x=>{x.afterQuota.accountUuid=group;},x=>{x.candidates[0].tokenIssuedAt=x.afterQuota.observedAt-1;},x=>{x.candidates[1].tokenIssuedAt=x.afterQuota.observedAt;},x=>{x.middleQuota.receiptDigest=x.afterQuota.receiptDigest;},x=>{x.afterQuota.subscriptionOverages=true;},x=>{x.middleQuota.usage.storage_bytes=3990000000;},
  x=>{x.candidates[0].authorization='full-access';},x=>{x.candidates[1].scope='group';},x=>{x.candidates[0].tokenDigest=sha('other JWT');},
  x=>{x.before.push(identity(dbA));},x=>{x.middle=[];},x=>{x.candidates[1].host=dbA.host;},x=>{x.afterQuota.observedAt=at-70000;},x=>{x.expiresAt=at;},
  x=>{x.groupLocations.push('other-region');}
 ]){const v=data();mutate(v);await assert.rejects(createProtectedScopedTursoReader({...f.base,...proof(v)}));}
 await assert.rejects(createProtectedScopedTursoReader({...f.base,...proof(data(),{evidenceSigner:outside})}));
 await assert.rejects(createProtectedScopedTursoReader({...f.base,...proof(data(),{ownerSigner:outside})}));
 await assert.rejects(createProtectedScopedTursoReader({...f.base,...proof(data(),{approval:a=>({...a,providerHardCapUnavailableAccepted:false})})}));
 await assert.rejects(createProtectedScopedTursoReader({...f.base,tokenA:'other.token.secret'}));
 assert.equal(f.sent.length,0);assert.deepEqual(await fs.readdir(f.dir),[]);
});
test('unexpected URL, non-200, malformed/extra response, cross success or SQL error, generic attach failure stop with no fallback or retry',async t=>{
 const scenarios=[
  ({url,response,own,index})=>index===1?response(url,200,own,'https://unrelated.invalid/v2/pipeline'):null,
  ({url,response,own,index})=>index===1?response(url,201,own):null,
  ({url,response,own,index})=>index===1?response(url,200,{...own,unexpected:true}):null,
  ({url,response,own,index})=>index===3?response(url,200,own):null,
  ({url,response,index})=>index===3?response(url,200,{results:[{type:'error',error:{code:'SQLITE_AUTH',message:'denied'}},{type:'ok',response:{type:'close'}}]}):null,
  ({url,response,index})=>index===5?response(url,200,{results:[{type:'error',error:{code:'SQLITE_ERROR',message:'generic'}},{type:'ok',response:{type:'close'}}]}):null
 ];
 for(const fetch of scenarios){const f=await fixture(t,{fetch});const r=await createProtectedScopedTursoReader(f.base);const out=await r.run();assert.equal(out.status,'blocked');assert(f.sent.length<=5);assert.equal((await r.run()).status,'blocked');}
});
test('dashboard cleanup requires independently signed native Reader outcome and exact restored original inventory, never certifies application',async t=>{
 const f=await fixture(t),reader=await createProtectedScopedTursoReader(f.base),readerResult=await reader.run();
 const readerOutcomeEnvelope=owner.sign({version:1,kind:'ytmr-turso-native-reader-outcome-receipt-v5',sourceDigest,planDigest:PLAN_DIGEST,evidenceDigest:readerResult.evidenceDigest,outcomeDigest:readerResult.outcomeDigest,
 attemptDigest:readerResult.attemptDigest,nativeBotScopeDigest,issuedAt:at+1000,expiresAt:at+50000});
 const cleanup={version:1,kind:'ytmr-turso-dashboard-cleanup-v5',sourceDigest,planDigest:PLAN_DIGEST,accountUuid:account,evidenceDigest:readerResult.evidenceDigest,outcomeDigest:readerResult.outcomeDigest,
 rotated:[dbA,dbB].map(db=>({resourceDigest:identity(db).resourceDigest,acknowledged:true,receiptDigest:sha('rotated '+db.role)})),
 deleted:[dbA,dbB].map(db=>({resourceDigest:identity(db).resourceDigest,deleted:true,absentReadback:true,receiptDigest:sha('deleted '+db.role)})),
 restoredInventory:before,inventoryReceiptDigest:sha('restored inventory'),groupReceiptDigest:sha('restored group'),issuedAt:at+2000,expiresAt:at+50000};
 const opts={...f.base,readerResult,readerOutcomeEnvelope,cleanupEnvelope:dashboard.sign(cleanup),now:()=>at+3000};
 const result=verifyScopedReaderCleanup(opts);assert.equal(result.status,'read_only_scope_and_dashboard_cleanup_verified');assert.equal(result.qualification,false);assert.equal(result.deleted,2);
 assert.throws(()=>verifyScopedReaderCleanup({...opts,readerOutcomeEnvelope:null}));
 assert.throws(()=>verifyScopedReaderCleanup({...opts,cleanupEnvelope:dashboard.sign({...cleanup,restoredInventory:[...before,identity(dbA)]})}));
 assert.throws(()=>verifyScopedReaderCleanup({...opts,cleanupEnvelope:dashboard.sign({...cleanup,deleted:[cleanup.deleted[0],{...cleanup.deleted[1],absentReadback:false}]})}));
 assert.equal(f.sent.length,5);
});
