import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {verifyAdmissionDeadline,enforceAdmissionClock,refuseUnqualifiedSqlQuorumAdmission} from './native-app-admission-deadline-v2.mjs';
const h=x=>createHash('sha256').update(x).digest('hex'),grant=h('fixture grant'),append=h('fixture append');
const pair=generateKeyPairSync('ed25519'),now=1700000000000;
const make=(changes={},key=pair.privateKey)=>{const body=JSON.stringify({version:2,kind:'native-app-remote-admission-deadline-v2',grantSubjectDigest:grant,appendSubjectDigest:append,acceptedAt:now,cutoffAt:now+6000,issuedAt:now,expiresAt:now+6000,uncertaintyMs:1000,commitMarginMs:1000,...changes});return {body,signature:sign(null,Buffer.from(body),key).toString('base64url')};};
test('remote deadline requires exact signed slot/append, fixed 6s cutoff and signed conservative clock margins',()=>{
 const check=(p,at=now)=>verifyAdmissionDeadline(p,pair.publicKey,grant,append,{at});
 assert.equal(check(make()).deadline,now+4000);
 for(const p of [make({cutoffAt:now+6001}),make({commitMarginMs:0}),make({expiresAt:now+6001}),make({acceptedAt:now+1}),make({grantSubjectDigest:h('other')}),make({appendSubjectDigest:h('other')}),make({},generateKeyPairSync('ed25519').privateKey)])assert.throws(()=>check(p));
 assert.throws(()=>check(make(),now+4000));assert.throws(()=>check(make(),now-1));
 assert.throws(refuseUnqualifiedSqlQuorumAdmission);
});
test('real local SQLite transaction rolls back an inserted intent if deadline crossed or clock regresses before final boundary; no late write',()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec('CREATE TABLE intent(id INTEGER PRIMARY KEY); CREATE TABLE marker(last_at INTEGER); INSERT INTO marker VALUES(0)');
 const verified=verifyAdmissionDeadline(make(),pair.publicKey,grant,append,{at:now});
 function tx(times){const check=enforceAdmissionClock(verified,()=>times.shift(),now);db.exec('BEGIN IMMEDIATE');try{check();db.prepare('INSERT INTO intent VALUES(1)').run();check();db.prepare('UPDATE marker SET last_at=?').run(check());check();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
 for(const times of [[now+4000],[now+3998,now+4000],[now+3997,now+3998,now+3999,now+4000],[now+2000,now+1999]]){assert.throws(()=>tx(times));assert.equal(db.prepare('SELECT count(*) n FROM intent').get().n,0);assert.equal(db.prepare('SELECT last_at FROM marker').get().last_at,0);}
 tx([now+100,now+101,now+102,now+103]);assert.equal(db.prepare('SELECT count(*) n FROM intent').get().n,1);assert.equal(db.prepare('SELECT last_at FROM marker').get().last_at,now+102);
 }finally{db.close();}
});
test('versioned actual applicationTransaction refuses missing deadline and rolls back actual app history when insertion overruns', async()=>{
 const {applicationTransaction,validateApplicationRequest,appAppendSubject,NATIVE_APPLICATION_LOG_DDL}=await import('./native-independent-application-log-do-deadline-v2.mjs');
 const {default:protocol}=await import('../cloud-native-write-log-protocol.js');
 const deploymentDigest=h('deployment'),generation=h('generation'),authorityDigest=h('authority'),namespace=protocol.nativeWriteLogNamespace(deploymentDigest),key=h('journal secret'),resource=h('DO resource'),ownerResource=h('owner resource');
 const p={deploymentDigest,generation},appPin={authorityPinDigest:h('authority pin'),namespace,generation,journalResourceDigest:resource,journalKeyDigest:protocol.nativeWriteLogKeyDigest(key),ownerResources:{Supabase:ownerResource}};
 const c={pin:appPin,pinRaw:JSON.stringify(appPin),digest:h('app pin'),verifier:pair.publicKey};
 const baselineRaw=JSON.stringify({version:1,kind:'native-independent-app-log-baseline-v1',namespace,generation,index:'1',authorityDigest,checkpointDigest:h('base')});
 const floor={index:'1',authorityDigest,headDigest:h(baselineRaw),raw:baselineRaw},binding={version:1,deploymentDigest,generation,authorityDigest,ownerProvider:'Supabase',ownerResourceDigest:ownerResource,ownerEpoch:'1',journalDomain:'Cloudflare DO',journalResourceDigest:resource,journalKeyDigest:appPin.journalKeyDigest,scope:h('scope'),operationId:'ab123456-1111-4111-8111-111111111111',readAt:now-1,acceptedAt:now};
 const sig=(kind,subjectDigest)=>{const body=JSON.stringify({version:1,kind,subjectDigest,issuedAt:now-1,expiresAt:now+10000});return {body,signature:sign(null,Buffer.from(body),pair.privateKey).toString('base64url')};};
 const batch={name:'savePreferences',ordinal:0,baseRevision:'1',statementDigest:h('SQL'),parameters:[['fixture']]};
 const subject=protocol.nativeWriteLogDoGrantSubject(protocol.nativeWriteLogDoBinding(binding,key,batch),floor),grantProof=sig('native-named-batch-grant-do-v1',subject);
 const slot=protocol.createNativeWriteLogSlot({binding,retainedHead:floor,key,verificationKey:pair.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(pair.publicKey.export({type:'spki',format:'der'})),grantProof,namedBatch:batch,now:()=>now});
 const record=slot.buildIntent(),authorityFloor={sequence:'1',digest:h('authority head')},appendSubject=appAppendSubject(subject,authorityFloor.digest,floor,record);
 const x={version:1,pinDigest:appPin.authorityPinDigest,appPinDigest:c.digest,authorityFloor,authorityFloorProof:{},op:'append',binding:slot.opaqueBinding,retainedHead:floor,grantProof,latestHead:floor,latestPinProof:sig('native-write-log-latest-pin-v1',slot.latestPinSubject(floor)),expectedHead:floor,record,appendProof:sig('native-app-log-append-proof-v1',appendSubject)};
 const validate=v=>validateApplicationRequest(JSON.stringify(v),p,c,'append',now,()=>{});
 assert.throws(()=>validate(x));
 const proof=make({grantSubjectDigest:subject,appendSubjectDigest:appendSubject});const checked=validate({...x,deadlineProof:proof});
 const db=new DatabaseSync(':memory:');try{
 for(const ddl of NATIVE_APPLICATION_LOG_DDL)db.exec(ddl);db.exec('CREATE TABLE authority_marker(id INTEGER PRIMARY KEY,last_at INTEGER); INSERT INTO authority_marker VALUES(1,0)');
 db.prepare('INSERT INTO application_marker VALUES(1,?,1,?)').run(c.pinRaw,floor.headDigest);
 db.prepare('INSERT INTO application_history VALUES(1,?,?,?,?,?,?,?,?,?,?,?)').run(authorityDigest,floor.headDigest,floor.raw,'','baseline','','','','','','');
 const sql={exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})};
 const authority={phase:'active',owner:'Supabase',epoch:'1',digest:authorityDigest};
 const run=times=>{const old=Date.now;Date.now=()=>times.shift()??now+4001;db.exec('BEGIN IMMEDIATE');try{const v=applicationTransaction(sql,p,c,checked,authority,now);db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}finally{Date.now=old;}};
 assert.throws(()=>run([now+3999,now+4000]));assert.equal(db.prepare('SELECT count(*) n FROM application_history').get().n,1);
 const good=run([now+100,now+101,now+102,now+103]);assert.equal(good.changed,true);assert.equal(db.prepare('SELECT count(*) n FROM application_history').get().n,2);
 const persisted=JSON.parse(db.prepare("SELECT append_proof FROM application_history WHERE phase='intent'").get().append_proof);
 assert.deepEqual(persisted.deadlineProof,proof);
 }finally{db.close();}
});
