
const test=require('node:test'),assert=require('node:assert/strict');
const {d1NativeResourceDigests,createD1NativeMetadataObserver}=require('./cloudflare-preflight');
test('exact authorized D1 metadata GET returns partial evidence only, denied scope sends nothing',async()=>{
 const account='a'.repeat(32),database='11111111-1111-4111-8111-111111111111',witness='22222222-2222-4222-8222-222222222222';
 const candidate={provider:'Cloudflare D1',contract:'d1-worker:first-primary-atomic-batch-v3',...d1NativeResourceDigests(account,database),deploymentDigest:'1'.repeat(64),bindingDigest:'2'.repeat(64),principalScopeDigest:'3'.repeat(64),regionDigest:'4'.repeat(64),adapterDigest:'5'.repeat(64),transportDigest:'6'.repeat(64),schemaDigest:'7'.repeat(64)},exclusions=[d1NativeResourceDigests(account,witness).databaseDigest,candidate.databaseDigest];
 let reads=0,reserves=0,wait=false,unblock;
 const o=createD1NativeMetadataObserver({account,database,excludedDatabases:[witness],token:'synthetic-read-token',reserve:()=>{reserves++;return true;},now:()=>1700000000000,
  fetchImpl:async(url,init)=>{reads++;assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+database);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer synthetic-read-token');if(wait)await new Promise(r=>unblock=r);return Response.json({success:true,result:{uuid:database,name:'synthetic candidate'}});}});
 const req={provider:'Cloudflare D1',candidate,excludedLiveResourceDigests:exclusions,signal:new AbortController().signal};
 assert.equal(reads,0);assert.equal(await o.observe(req),null);assert.deepEqual((await Promise.all([o.reserve(req),o.reserve(req)])).sort(),[false,true]);assert.equal(reserves,1);
 const r=await o.observe(req);assert.equal(reads,1);assert.equal(r.status,'partial');assert.equal(r.nativeBindingVerified,false);assert.equal(r.principalScopeVerified,false);assert.equal(r.freePlanVerified,false);
 assert(!JSON.stringify(r).includes(database));assert(!JSON.stringify(r).includes('synthetic candidate'));
 const wrong={...req,candidate:{...candidate,databaseDigest:'0'.repeat(64)}};
 assert.equal(await o.reserve(wrong),false);assert.equal(await o.observe(wrong),null);
 assert.equal(await o.observe({...req,excludedLiveResourceDigests:[]}),null);assert.equal(reads,1);
 assert.throws(()=>createD1NativeMetadataObserver({account,database,excludedDatabases:[database],token:'synthetic',reserve:()=>true}));
 for(const malformed of [{...candidate,secret:'unexpected'},{...candidate,contract:'wrong'},{...candidate,adapterDigest:'invalid'},Object.fromEntries(Object.entries(candidate).filter(([k])=>k!=='deploymentDigest'))])assert.equal(await o.reserve({...req,candidate:malformed}),false);
 wait=true;assert.equal(await o.reserve(req),true);const pending=o.observe(req);assert.equal(typeof unblock,'function');assert.equal(await o.reserve(req),false);unblock();assert.equal((await pending).status,'partial');wait=false;
 assert.equal(await o.reserve(req),true);assert.equal((await o.observe(req)).status,'partial');assert.equal(reads,3);
 assert.equal(await o.reserve(req),true);assert.equal(await o.observe({...req,candidate:{...candidate,adapterDigest:'8'.repeat(64)}}),null);assert.equal(await o.observe(req),null);assert.equal(reads,3);

});

test('D1 partial observer rejects sparse and inherited excluded inventory before requests',()=>{
 const account='a'.repeat(32),database='11111111-1111-4111-8111-111111111111',ids=['22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
 const last=ids[1];delete ids[1];let requests=0;
 const config={account,database,excludedDatabases:ids,token:'synthetic-read-only',reserve:async()=>true,fetchImpl:async()=>{requests++;throw Error('unexpected');},now:()=>1700000000000};
 assert.throws(()=>createD1NativeMetadataObserver(config),/Candidate metadata scope unavailable/);
 const proto=Object.create(Array.prototype);proto[1]=last;Object.setPrototypeOf(ids,proto);
 assert.throws(()=>createD1NativeMetadataObserver(config),/Candidate metadata scope unavailable/);assert.equal(requests,0);
});
