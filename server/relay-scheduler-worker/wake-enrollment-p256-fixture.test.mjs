import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWakeEnrollment,ownerApprovalPayload,devicePossessionPayload} from './wake-enrollment-p256-fixture.mjs';
import {acceptSignedWakeReconnect,wakeReconnectPayload} from './wake-client-reconnect-p256-fixture.mjs';
function pair(){
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),sign:data=>sign('sha256',Buffer.from(data),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};
}
test('isolated device possession binds separate owner signer and current durable one-time approval',async t=>{
 const owner=pair(),device=pair(),broker=pair(),attacker=pair();let at=1000000,gen=3;
 const a={scope:'a'.repeat(32),instance:'b'.repeat(32),role:'agent',devicePublicKey:device.raw,brokerPublicKey:broker.raw,generation:gen,grantId:'c'.repeat(32),approvalId:'d'.repeat(32),issuedAt:at-1000,expiresAt:1119000,grantExpiresAt:4600000};
 const s=owner.sign(ownerApprovalPayload(a)),self=device.sign(ownerApprovalPayload(a)),c='e'.repeat(32),expiry=at+30000;
 const dir=mkdtempSync(join(tmpdir(),'ytmr-wake-enroll-')),file=join(dir,'enroll.sqlite');let db=new DatabaseSync(file);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE current_grant(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL,instance TEXT NOT NULL,role TEXT NOT NULL,generation INTEGER NOT NULL,revoked INTEGER NOT NULL,highwater INTEGER NOT NULL); CREATE TABLE approvals(id TEXT PRIMARY KEY,challenge TEXT UNIQUE NOT NULL,body TEXT NOT NULL,used INTEGER NOT NULL); CREATE TABLE wake_claims(nonce TEXT PRIMARY KEY);');
 db.prepare('INSERT INTO current_grant VALUES(1,?,?,?,?,0,?)').run(a.scope,a.instance,a.role,gen,at);
 let reserves=0,finishes=0;
 function atom(fn){db.exec('BEGIN IMMEDIATE');try{const yes=fn()===true;db.exec(yes?'COMMIT':'ROLLBACK');return yes;}catch{db.exec('ROLLBACK');return false;}}
 const current=x=>{const row=db.prepare('SELECT * FROM current_grant WHERE id=1').get();return !!row&&!row.revoked&&row.scope===x.scope&&row.instance===x.instance&&row.role===x.role&&row.generation===x.generation&&at>=row.highwater&&at<x.expiresAt&&at<x.challengeExpiresAt;};
 const reserve=x=>{reserves++;return atom(()=>{if(!current(x))return false;const yes=db.prepare('INSERT OR IGNORE INTO approvals VALUES(?,?,?,0)').run(x.approvalId,x.challenge,JSON.stringify(x)).changes===1;if(yes)db.prepare('UPDATE current_grant SET highwater=? WHERE id=1').run(at);return yes;});};
 const finish=x=>{finishes++;const {deviceProof,...stored}=x;return atom(()=>{if(!current(x))return false;const yes=db.prepare('UPDATE approvals SET used=1 WHERE id=? AND challenge=? AND body=? AND used=0').run(x.approvalId,x.challenge,JSON.stringify(stored)).changes===1;if(yes)db.prepare('UPDATE current_grant SET highwater=? WHERE id=1').run(at);return yes;});};
 const make=()=>createWakeEnrollment({ownerApprovalKey:owner.raw,brokerNoticeKey:broker.raw,reserve,finish,clock:()=>at,nonce:()=>c});
 const f=make();
 assert.equal(await f.challenge(a,self),null);assert.equal(await f.challenge({...a,token:'unexpected'},s),null);
 const sameKey={...a,devicePublicKey:owner.raw};assert.equal(await f.challenge(sameKey,owner.sign(ownerApprovalPayload(sameKey))),null);
 const {brokerPublicKey:ignored,...legacy}=a;const legacySig=owner.sign(new TextEncoder().encode(JSON.stringify(['YTM_WAKE_ENROLL_P256_V1','owner-approval',legacy.scope,legacy.instance,legacy.role,legacy.devicePublicKey,legacy.generation,legacy.grantId,legacy.approvalId,legacy.issuedAt,legacy.expiresAt,legacy.grantExpiresAt])));
 assert.equal(await f.challenge(legacy,legacySig),null);assert.equal(await f.challenge(a,legacySig),null);
 const changedBroker={...a,brokerPublicKey:attacker.raw};assert.equal(await f.challenge(changedBroker,owner.sign(ownerApprovalPayload(changedBroker))),null);
 const selfBroker={...a,devicePublicKey:broker.raw};assert.equal(await f.challenge(selfBroker,owner.sign(ownerApprovalPayload(selfBroker))),null);
 assert.throws(()=>createWakeEnrollment({ownerApprovalKey:owner.raw,brokerNoticeKey:owner.raw,reserve,finish}),/authority required/);
 assert.equal(reserves,0);assert.deepEqual(await f.challenge(a,s),{challenge:c,expiresAt:expiry});assert.equal(await f.challenge(a,s),null);
 const proof=device.sign(devicePossessionPayload(a,c,expiry));
 assert.equal(await f.complete(a,s,c,expiry,attacker.sign(devicePossessionPayload(a,c,expiry))),false);
 assert.equal(await f.complete(a,self,c,expiry,proof),false);assert.equal(await f.complete({...a,role:'native'},s,c,expiry,proof),false);assert.equal(finishes,0);
 const wrong='f'.repeat(32);assert.equal(await f.complete(a,s,wrong,expiry,device.sign(devicePossessionPayload(a,wrong,expiry))),false);
 db.prepare('UPDATE current_grant SET generation=4 WHERE id=1').run();assert.equal(await f.complete(a,s,c,expiry,proof),false);
 db.prepare('UPDATE current_grant SET generation=3 WHERE id=1').run();
 // Both checks occur before consumption, so replay cannot mask a failure.
 db.prepare('UPDATE current_grant SET highwater=? WHERE id=1').run(1000100);
 const beforeClock=finishes;at=1000050;assert.equal(await f.complete(a,s,c,expiry,proof),false,'approval still valid but durable clock high-water rejects rollback');assert.equal(finishes,beforeClock+1);at=1000100;
 db.prepare('UPDATE current_grant SET revoked=1 WHERE id=1').run();
 const beforeRevoked=finishes;assert.equal(await f.complete(a,s,c,expiry,proof),false,'fresh unused approval cannot override revocation');assert.equal(finishes,beforeRevoked+1);
 assert.equal(db.prepare('SELECT used FROM approvals').get().used,0);
 // Reset only the synthetic test fixture to exercise the successful branch.
 db.prepare('UPDATE current_grant SET revoked=0 WHERE id=1').run();
 at=expiry;assert.equal(await f.complete(a,s,c,expiry,proof),false);at=1000100;
 db.close();db=new DatabaseSync(file);
 assert.deepEqual((await Promise.all([make().complete(a,s,c,expiry,proof),make().complete(a,s,c,expiry,proof)])).sort(),[false,true]);
 db.close();db=new DatabaseSync(file);assert.equal(await make().complete(a,s,c,expiry,proof),false);
 // Consume exactly the broker key that the durable one-time owner/device grant bound.
 const accepted=db.prepare('SELECT body FROM approvals WHERE used=1').get();const bound=JSON.parse(accepted.body);
 const pin={scope:bound.scope,instance:bound.instance,role:bound.role,grantId:bound.grantId,generation:bound.generation,issuedAt:bound.issuedAt,expiresAt:bound.grantExpiresAt,publicKey:bound.brokerPublicKey};
 const n={kind:'reconnect',scope:pin.scope,instance:pin.instance,role:pin.role,grantId:pin.grantId,generation:pin.generation,nonce:'1'.repeat(32),issuedAt:at,expiresAt:at+1000};
 let claims=0;const claim=x=>{claims++;return atom(()=>{
  const saved=db.prepare('SELECT body FROM approvals WHERE id=? AND used=1').get(bound.approvalId);
  if(!saved||saved.body!==accepted.body||!current({...bound,challengeExpiresAt:bound.grantExpiresAt,expiresAt:bound.grantExpiresAt})||at<x.issuedAt||at>=x.expiresAt)return false;
  const tuple={scope:x.scope,instance:x.instance,role:x.role,grantId:x.grantId,generation:x.generation,issuedAt:x.grantIssuedAt,expiresAt:x.grantExpiresAt,publicKey:x.publicKey};
  if(JSON.stringify(tuple)!==JSON.stringify(pin))return false;
  const won=db.prepare('INSERT OR IGNORE INTO wake_claims VALUES(?)').run(x.nonce).changes===1;
  if(won)db.prepare('UPDATE current_grant SET highwater=? WHERE id=1').run(at);return won;
 });};
 const notice=(signer,fields={})=>{const raw={...n,...fields};return {...raw,signature:signer.sign(wakeReconnectPayload(raw))};};
 for(const wrong of [device,owner,attacker])assert.equal(await acceptSignedWakeReconnect(notice(wrong),pin,claim,()=>at),false);
 assert.equal(claims,0);assert.equal(await acceptSignedWakeReconnect(notice(broker),pin,claim,()=>at),true);assert.equal(claims,1);
 db.close();db=new DatabaseSync(file);assert.equal(await acceptSignedWakeReconnect(notice(broker),pin,claim,()=>at),false);
 db.prepare('UPDATE current_grant SET generation=4 WHERE id=1').run();
 assert.equal(await acceptSignedWakeReconnect(notice(broker,{nonce:'2'.repeat(32)}),pin,claim,()=>at),false);
 db.prepare('UPDATE current_grant SET generation=3,revoked=1 WHERE id=1').run();
 assert.equal(await acceptSignedWakeReconnect(notice(broker,{nonce:'3'.repeat(32)}),pin,claim,()=>at),false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM wake_claims').get().n,1);
 db.prepare('UPDATE current_grant SET revoked=1 WHERE id=1').run();assert.equal(await make().complete(a,s,c,expiry,proof),false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM approvals WHERE used=1').get().n,1);
 assert.throws(()=>createWakeEnrollment({ownerApprovalKey:owner.raw,brokerNoticeKey:broker.raw,reserve}),/authority required/);
 const blocked=createWakeEnrollment({ownerApprovalKey:owner.raw,brokerNoticeKey:broker.raw,reserve:()=>{throw Error('unavailable');},finish:()=>false,clock:()=>at,nonce:()=>c});assert.equal(await blocked.challenge(a,s),null);assert.equal(await blocked.complete(a,s,c,expiry,proof),false);
});
