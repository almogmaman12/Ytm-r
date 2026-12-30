
const test=require('node:test'),assert=require('node:assert/strict');
const {d1NativeResourceDigests,createD1NativeMetadataObserver}=require('./cloudflare-preflight');
test('exact authorized D1 metadata GET returns partial evidence only, denied scope sends nothing',async()=>{
 const account='a'.repeat(32),database='11111111-1111-4111-8111-111111111111',witness='22222222-2222-4222-8222-222222222222';
 const candidate={provider:'Cloudflare D1',...d1NativeResourceDigests(account,database)},exclusions=[d1NativeResourceDigests(account,witness).databaseDigest,candidate.databaseDigest];
 let reads=0,reserves=0;
 const o=createD1NativeMetadataObserver({account,database,excludedDatabases:[witness],token:'synthetic-read-token',reserve:()=>{reserves++;return true;},now:()=>1700000000000,
  fetchImpl:async(url,init)=>{reads++;assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+database);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer synthetic-read-token');return Response.json({success:true,result:{uuid:database,name:'synthetic candidate'}});}});
 const req={provider:'Cloudflare D1',candidate,excludedLiveResourceDigests:exclusions,signal:new AbortController().signal};
 assert.equal(reads,0);assert.equal(await o.observe(req),null);assert.equal(await o.reserve(req),true);assert.equal(reserves,1);
 const r=await o.observe(req);assert.equal(reads,1);assert.equal(r.status,'partial');assert.equal(r.nativeBindingVerified,false);assert.equal(r.principalScopeVerified,false);assert.equal(r.freePlanVerified,false);
 assert(!JSON.stringify(r).includes(database));assert(!JSON.stringify(r).includes('synthetic candidate'));
 const wrong={...req,candidate:{...candidate,databaseDigest:'0'.repeat(64)}};
 assert.equal(await o.reserve(wrong),false);assert.equal(await o.observe(wrong),null);
 assert.equal(await o.observe({...req,excludedLiveResourceDigests:[]}),null);assert.equal(reads,1);
 assert.throws(()=>createD1NativeMetadataObserver({account,database,excludedDatabases:[database],token:'synthetic',reserve:()=>true}));
});
