import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import layouts from './phone-layout.js';
import {createIsolatedTypedEffectRegistry,isolatedTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64);
const fixtureTime=1800000000000,version='9007199254740993';
const layoutId='12345678-1234-4234-8234-123456789abc',alertId='22345678-1234-4234-8234-123456789abc';
const layoutTable='ytmr_phone_layout_v1',prefsTable='ytmr_ops_prefs_v1';
const initialLayout=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
const initialPrefs=canonicalRow(prefsTable,{scope,data:JSON.stringify({readAt:fixtureTime-1,push:true,documents:false,calendar:true})});
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const layoutOp=(patch={},time=fixtureTime)=>{
 const i={operationId:layoutId,scope,owner,expectedVersion:version,layout:layouts.cleanLayout(input),...patch};
 return {...i,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(i)),expiresAt:time+60000};
};
const alertOp=(patch={},time=fixtureTime)=>{
 const i={operationId:alertId,scope,owner,expectedDigest:sha(initialPrefs.data),readAt:time,...patch};
 return {...i,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(i))};
};
const unpack=d=>({...d,rows:new Map(d.rows.map(([n,r])=>[n,new Map(r)]))});
const inputConfig=(head,time=fixtureTime)=>({namespace,generation,scope,owner,epoch:'1',head,fixtureTime:time,key:Buffer.alloc(32,8)});
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of migration(schemaVersion,'turso'))db.exec(m.sql);
 for(const [n,r] of [[layoutTable,initialLayout],[prefsTable,initialPrefs]]){const {sql,params}=statements('turso',n).upsert(r);db.prepare(sql).run(...params);}
 const base=await checkpoint.inventory({provider:'turso',run:async list=>list.map(({sql,params})=>db.prepare(sql).all(...params))});
 const head={sequence:'0',decisionDigest:sha('synthetic independently pinned root only'),proof:{ready:true,epoch:'1',cursor:'12',digest:base.digest,schema:schemaVersion}};
 return {db,base,head};
}
test('closed registry composes the two proven effects without equating logical sequence and legacy native cursor',async t=>{
 const {base,head}=await fixture(t);
 const config=inputConfig(head),r=createIsolatedTypedEffectRegistry(config);
 // Copy/pin original key and head fields, not shared mutable caller views.
 config.head.proof.cursor='9';config.key.fill(9);
 const op=layoutOp(),d=r.derive('layout-update',base,op);
 assert.deepEqual(isolatedTypedEffectNames,['layout-update','alert-mark-read','layout-create']);assert(Object.isFrozen(isolatedTypedEffectNames));
 assert.equal(d.logicalSequence,'1');assert.deepEqual(d.nativeCursor,{model:'legacy-postgres-layout-update',before:'12',after:'14'});
 assert.equal(d.proof.cursor,'14');assert.equal(d.previousDecisionDigest,r.binding.head.decisionDigest);
 assert.equal(d.productionEligible,false);assert.equal(d.authorityGranted,false);assert.equal(d.applicationAck,false);
 assert.deepEqual(r.open('layout-update',base,op,r.seal('layout-update',base,op)),d);
 assert.deepEqual(r.verify('layout-update',base,op,JSON.stringify(d)),d);
 const prior=unpack(d.data);
 const nextHead={sequence:d.logicalSequence,decisionDigest:d.decisionDigest,proof:d.proof};
 const next=createIsolatedTypedEffectRegistry(inputConfig(nextHead,fixtureTime+7000));
 const a=alertOp({},fixtureTime+7000),step=next.derive('alert-mark-read',prior,a);
 assert.deepEqual(step.nativeCursor,{model:'legacy-postgres-existing-upsert',before:'14',after:'17'});
 assert.equal(step.logicalSequence,'2');assert.equal(step.proof.cursor,'17');assert.equal(step.previousDecisionDigest,d.decisionDigest);
 const all=unpack(step.data);
 assert.equal(all.rows.size,18);assert.equal(all.rows.get('ytmr_private_config_v1').size,2);
 assert.deepEqual(all.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,d.effect.after);
 assert.deepEqual(JSON.parse(all.rows.get(prefsTable).get(JSON.stringify({scope})).value.data),{...JSON.parse(initialPrefs.data),readAt:a.readAt});
 assert.equal(step.productionEligible,false);assert.equal(step.authorityGranted,false);assert.equal(step.applicationAck,false);
 assert.deepEqual(next.open('alert-mark-read',prior,a,next.seal('alert-mark-read',prior,a)),step);
 assert.equal(base.rows.get('ytmr_private_config_v1').size,0);assert.equal(prior.rows.get('ytmr_private_config_v1').size,1);
 assert.throws(()=>next.derive('alert-mark-read',prior,alertOp({operationId:layoutId},fixtureTime+7000)),/operation_id_seen/);
 assert.throws(()=>next.derive('layout-update',prior,layoutOp({operationId:alertId,expectedVersion:d.effect.after.updated},fixtureTime+7000)),/unsupported_prior_lease/);
});
test('registry refuses types, scopes, stale predecessors, wrong native cursors and ciphertext substitution; no mutation API',async t=>{
 const {base,head}=await fixture(t),r=createIsolatedTypedEffectRegistry(inputConfig(head));
 const l=layoutOp(),a=alertOp(),d=r.derive('layout-update',base,l),cipher=r.seal('layout-update',base,l);
 for(const type of ['__proto__','constructor','setDeviceAccess','deleteCalendar','upsert','sql'])assert.throws(()=>r.derive(type,base,l),/unsupported_type/);
 assert.throws(()=>r.derive('layout-update',base,a));assert.throws(()=>r.derive('alert-mark-read',base,l));
 assert.throws(()=>r.derive('alert-mark-read',base,alertOp({scope:'e'.repeat(64)})));
 assert.throws(()=>r.verify('layout-update',base,l,JSON.stringify({...d,logicalSequence:'14'})),/decision_mismatch/);
 assert.throws(()=>r.verify('layout-update',base,l,JSON.stringify({...d,nativeCursor:{...d.nativeCursor,after:'1'},proof:{...d.proof,cursor:'1'}})),/decision_mismatch/);
 assert.throws(()=>r.open('alert-mark-read',base,a,cipher));
 const bad=Buffer.from(cipher,'base64');bad[bad.length-1]^=1;assert.throws(()=>r.open('layout-update',base,l,bad.toString('base64')));
 const wrong=createIsolatedTypedEffectRegistry(inputConfig({...head,decisionDigest:'f'.repeat(64)}));
 assert.throws(()=>wrong.open('layout-update',base,l,cipher));
 const next=createIsolatedTypedEffectRegistry(inputConfig({sequence:'1',decisionDigest:d.decisionDigest,proof:d.proof},fixtureTime+7000));
 assert.throws(()=>next.derive('alert-mark-read',base,alertOp({},fixtureTime+7000)));
 assert.throws(()=>r.derive('layout-update',{...base,count:999},l),/invalid_inventory/);
 const firstAlert=r.derive('alert-mark-read',base,a);
 const afterAlert=createIsolatedTypedEffectRegistry(inputConfig({sequence:'1',decisionDigest:firstAlert.decisionDigest,proof:firstAlert.proof},fixtureTime+7000));
 const alertBase=unpack(firstAlert.data);
 assert.throws(()=>afterAlert.derive('layout-update',alertBase,layoutOp({operationId:alertId},fixtureTime+7000)),/operation_id_seen/);
 const reversed=afterAlert.derive('layout-update',alertBase,layoutOp({},fixtureTime+7000));
 assert.equal(reversed.logicalSequence,'2');assert.equal(reversed.nativeCursor.after,'17');
 assert.equal(unpack(reversed.data).rows.get('ytmr_private_config_v1').size,2);
 assert.throws(()=>createIsolatedTypedEffectRegistry({...inputConfig(head),provider:'Turso'}),/invalid_binding/);
 assert.throws(()=>createIsolatedTypedEffectRegistry(inputConfig({...head,sequence:'8'})),/invalid_binding/);
 assert.deepEqual(Object.keys(r).sort(),['binding','bindingDigest','derive','open','productionEligible','seal','verify'].sort());
});


