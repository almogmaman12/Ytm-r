'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createDurableRequestIdentity,isDurableRequestPlan}=require('./cloud-native-request-identity');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),scope=sha('owner');
function fixture(){
 const map=new Map(),key=crypto.randomBytes(32),namespace=sha('installation'),requestId=crypto.randomUUID();
 let allowed=true,verified=true,failRead=false,malformed=false,absenceVersion=0,writes=0,race=null;
 const store={putIfAbsent:(id,body)=>{writes++;if(race!==null){map.set(id,race);race=null;}else if(!map.has(id))map.set(id,body);absenceVersion++;},read:id=>map.get(id),verifyRetained:({id,digest})=>verified&&map.has(id)&&sha(map.get(id))===digest,
  inspect:id=>{if(failRead)throw Error('offline');if(malformed)return null;return map.has(id)?{state:'present',value:map.get(id)}:{state:'absent',proof:{id,epoch:absenceVersion}};},
  verifyAbsent:({id,proof})=>verified&&proof.id===id&&proof.epoch===absenceVersion&&!map.has(id)};
 const config={key,namespace,store,authorize:plan=>allowed&&plan.scope===scope,authorizeLookup:req=>allowed&&req.scope===scope,budget:()=>true};
 const req={scope,requestId},effects=[{name:'setOpsPreferences',args:[scope,'{"readAt":123,"documents":false}','{"readAt":123,"documents":true}',true]}];
 const validateRetained=({effects:retained})=>JSON.stringify(retained.map(({name,args})=>({name,args})))===JSON.stringify(effects);
 return {config,req,effects,validateRetained,map,writes:()=>writes,deny:()=>allowed=false,unverify:()=>verified=false,offline:()=>failRead=true,malformed:()=>malformed=true,race:raw=>race=raw};
}
test('authorized absence permits one insert-if-absent; restored plan authenticates original raw predecessor across process restart',async()=>{
 const f=fixture(),a=createDurableRequestIdentity(f.config);
 const absent=await a.readPrepared({...f.req,validateRetained:f.validateRetained});assert.equal(absent.status,'absent');assert.equal(f.writes(),0);
 await assert.rejects(a.prepareAbsent({...absent},f.effects));
 const plan=await a.prepareAbsent(absent,f.effects);assert.equal(f.writes(),1);assert.equal(isDurableRequestPlan(plan,a),true);
 await assert.rejects(a.prepareAbsent(absent,f.effects));
 const b=createDurableRequestIdentity(f.config),restored=await b.readPrepared({...f.req,validateRetained:f.validateRetained});
 assert.equal(restored.status,'present');assert.deepEqual(restored.plan,plan);assert.equal(isDurableRequestPlan(restored.plan,b),true);assert.deepEqual(restored.effects[0].args,f.effects[0].args);assert(Object.isFrozen(restored.effects[0].args));assert.equal(f.writes(),1);
 await assert.rejects(b.readPrepared({...f.req,validateRetained:()=>false}));assert.equal(f.writes(),1);
});
test('unavailable, malformed or unverified inspection never produces an absence token or writes',async()=>{
 for(const mode of ['offline','malformed','unverify','deny']){const f=fixture(),a=createDurableRequestIdentity(f.config);f[mode]();await assert.rejects(a.readPrepared({...f.req,validateRetained:f.validateRetained}));assert.equal(f.writes(),0);}
 const f=fixture(),a=createDurableRequestIdentity(f.config);const absent=await a.readPrepared({...f.req,validateRetained:f.validateRetained});f.deny();await assert.rejects(a.prepareAbsent(absent,f.effects));assert.equal(f.writes(),0);
});
test('stale absence, rival insert and corrupt/unverified retained record fail closed without rerunning predecessor read',async()=>{
 const f=fixture(),a=createDurableRequestIdentity(f.config),b=createDurableRequestIdentity(f.config);
 const old=await a.readPrepared({...f.req,validateRetained:f.validateRetained});await b.prepare({...f.req,effects:f.effects});
 await assert.rejects(a.prepareAbsent(old,f.effects));assert.equal(f.writes(),1);
 const id=[...f.map.keys()][0],raw=f.map.get(id);f.map.set(id,crypto.randomBytes(60).toString('base64'));await assert.rejects(a.readPrepared({...f.req,validateRetained:f.validateRetained}));assert.equal(f.writes(),1);
 f.map.set(id,raw);f.unverify();await assert.rejects(a.readPrepared({...f.req,validateRetained:f.validateRetained}));
 const r=fixture(),winner=createDurableRequestIdentity(r.config),alternate={...r.req,effects:[{...r.effects[0],args:[scope,'{}',null,true]}]};await winner.prepare(alternate);
 const competingRecord=[...r.map.values()][0];r.map.clear();const loser=createDurableRequestIdentity(r.config);const absent=await loser.readPrepared({...r.req,validateRetained:r.validateRetained});r.race(competingRecord);
 await assert.rejects(loser.prepareAbsent(absent,r.effects));assert.equal(r.writes(),2);assert.equal([...r.map.values()][0],competingRecord);
 await assert.rejects(loser.readPrepared({...r.req,validateRetained:r.validateRetained}));
});
