'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createDurableRequestIdentity}=require('./cloud-native-request-identity');
const {createRequestScope}=require('./cloud-native-service-runtime');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function fixture(){
 const key=crypto.randomBytes(32),namespace=sha('installation'),scope=sha('caller'),requestId=crypto.randomUUID();
 const data=new Map();let allowed=true,verified=true,budget=true;
 const store={putIfAbsent:(id,body)=>{if(!data.has(id))data.set(id,body);},read:id=>data.get(id),
  verifyRetained:({id,digest})=>verified&&sha(data.get(id))===digest};
 const config={key,namespace,store,authorize:plan=>allowed&&plan.scope===scope,budget:()=>budget};
 const args=[{scope,private:'secret marker',items:[1,'two',null]}];
 const work={scope,requestId,effects:[{name:'savePreferences',args},{name:'saveCalendar',args:[scope,{}]}]};
 return {data,config,work,args,deny:()=>{allowed=false;},unverify:()=>{verified=false;},exhaust:()=>{budget=false;}};
}
test('durable effect identities are stable after host restart, encrypted, scoped and immutable',async()=>{
 const x=fixture(),a=await createDurableRequestIdentity(x.config).prepare(x.work);
 assert.equal(x.data.size,1);
 assert(!JSON.stringify([...x.data]).includes('secret marker'));
 const b=await createDurableRequestIdentity(x.config).prepare(structuredClone(x.work));
 assert.deepEqual(a,b);assert.notEqual(a.effects[0].id,a.effects[1].id);
 assert.match(a.effects[0].id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 const bad=structuredClone(x.work);bad.effects[0].args[0].private='different';
 await assert.rejects(createDurableRequestIdentity(x.config).prepare(bad));
 const reordered=structuredClone(x.work);reordered.effects.reverse();
 await assert.rejects(createDurableRequestIdentity(x.config).prepare(reordered));
 assert.deepEqual(await createDurableRequestIdentity(x.config).prepare(x.work),a);
 await assert.rejects(createDurableRequestIdentity(x.config).prepare({...x.work,scope:sha('other')}));
 assert.equal(x.data.size,1);
 const c=await createDurableRequestIdentity(x.config).prepare({...x.work,requestId:crypto.randomUUID()});
 assert.notEqual(a.effects[0].id,c.effects[0].id);
});
test('prepared scope refuses unauthenticated plan or mismatched effect arguments without consuming a later effect',async()=>{
 const x=fixture(),identity=createDurableRequestIdentity(x.config),plan=await identity.prepare(x.work),scope=createRequestScope(identity);
 assert.throws(()=>scope.run(plan.scope,plan.effects,()=>{}));
 const other=createDurableRequestIdentity(x.config);
 assert.throws(()=>createRequestScope(other).runPrepared(plan,()=>{}));
 assert.throws(()=>scope.runPrepared(structuredClone(plan),()=>{}));
 await assert.rejects(scope.runPrepared(plan,async()=>{
  const context=scope.requestContext('savePreferences',x.args);
  assert.deepEqual(context,{scope:plan.scope,operationIds:[plan.effects[0].id]});scope.settleContext(context,true);
  assert.throws(()=>scope.requestContext('saveCalendar',['bad']));
  assert.throws(()=>scope.requestContext('saveCalendar',x.work.effects[1].args));
 }));
 await assert.rejects(scope.runPrepared(plan,async()=>{scope.requestContext('savePreferences',x.args);}));
 await assert.rejects(scope.runPrepared(plan,async()=>{const first=scope.requestContext('savePreferences',x.args);assert.throws(()=>scope.requestContext('saveCalendar',x.work.effects[1].args));scope.settleContext(first,true);}));
 await assert.rejects(scope.runPrepared(plan,async()=>{const first=scope.requestContext('savePreferences',x.args);scope.settleContext(first,false);assert.throws(()=>scope.requestContext('saveCalendar',x.work.effects[1].args));}));
 await scope.runPrepared(plan,async()=>{
  for(const {name,args} of x.work.effects){const context=scope.requestContext(name,args);assert.equal(context.operationIds[0],plan.effects.find(e=>e.name===name).id);scope.settleContext(context,true);}
 });
});
test('durable preparation rejects tampering, denied authorization, quotas, malformed inputs and unverified retention',async()=>{
 const x=fixture(),identity=createDurableRequestIdentity(x.config);
 await assert.rejects(identity.prepare({...x.work,effects:[{name:'savePreferences',args:[undefined]}]}));
 const args=[];args[1]=1;await assert.rejects(identity.prepare({...x.work,effects:[{name:'savePreferences',args}]}));
 const accessor={get a(){assert.fail('getter must not be executed');}};
 await assert.rejects(identity.prepare({...x.work,effects:[{name:'savePreferences',args:[accessor]}]}));
 assert.equal(x.data.size,0);
 await identity.prepare(x.work);
 const id=[...x.data.keys()][0],body=x.data.get(id);x.data.set(id,crypto.randomBytes(64).toString('base64'));
 await assert.rejects(identity.prepare(x.work));x.data.set(id,body);
 x.unverify();await assert.rejects(identity.prepare(x.work));
 x.exhaust();await assert.rejects(identity.prepare(x.work));
 x.deny();await assert.rejects(identity.prepare(x.work));
});
