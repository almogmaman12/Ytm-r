import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWakeEnrollment,ownerApprovalPayload,devicePossessionPayload} from './wake-enrollment-p256-fixture.mjs';
import {acceptSignedWakeReconnect} from './wake-client-reconnect-p256-fixture.mjs';
import {createWakeBrokerFixture,wakeBrokerControlPayload} from './wake-broker-notice-p256-fixture.mjs';
function pair(){const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),sign:data=>sign('sha256',Buffer.from(data),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};}
test('isolated v2 owner/device grant to signed broker wake across reopen, rotation, revocation and lost acknowledgements',async t=>{
 const owner=pair(),device=pair(),broker=pair(),attacker=pair();let at=1000000,seq=0,approved=null;
 const nonce=()=> (++seq).toString(16).padStart(32,'0');
 const dir=mkdtempSync(join(tmpdir(),'ytmr-wake-broker-')),file=join(dir,'broker.sqlite');let db=new DatabaseSync(file);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE approvals(id TEXT PRIMARY KEY,body TEXT NOT NULL,used INTEGER NOT NULL); CREATE TABLE current_grant(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,revoked INTEGER NOT NULL,highwater INTEGER NOT NULL); CREATE TABLE reservations(nonce TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE client_claims(nonce TEXT PRIMARY KEY);');
 function atom(fn){db.exec('BEGIN IMMEDIATE');try{const yes=fn()===true;db.exec(yes?'COMMIT':'ROLLBACK');return yes;}catch{db.exec('ROLLBACK');return false;}}
 const current=()=>{const row=db.prepare('SELECT body,revoked,highwater FROM current_grant WHERE id=1').get();return row&&{...row,grant:JSON.parse(row.body)};};
 const sameApproval=x=>approved&&Object.keys(approved).every(k=>x[k]===approved[k])&&at>=x.issuedAt&&at<x.expiresAt&&at<x.challengeExpiresAt;
 const enrollment=()=>createWakeEnrollment({ownerApprovalKey:owner.raw,brokerNoticeKey:broker.raw,clock:()=>at,nonce,
  reserve:x=>atom(()=>sameApproval(x)&&db.prepare('INSERT OR IGNORE INTO approvals VALUES(?,?,0)').run(x.approvalId,JSON.stringify(x)).changes===1),
  finish:x=>atom(()=>{
   if(!sameApproval(x))return false;const {deviceProof,...body}=x;const prior=current();
   if(prior&&(prior.grant.generation>=x.generation||at<prior.highwater))return false;
   if(db.prepare('UPDATE approvals SET used=1 WHERE id=? AND body=? AND used=0').run(x.approvalId,JSON.stringify(body)).changes!==1)return false;
   const grant={scope:x.scope,instance:x.instance,role:x.role,grantId:x.grantId,generation:x.generation,issuedAt:x.issuedAt,expiresAt:x.grantExpiresAt,publicKey:x.brokerPublicKey};
   db.prepare('INSERT INTO current_grant VALUES(1,?,0,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,revoked=0,highwater=excluded.highwater').run(JSON.stringify(grant),at);return true;
  })});
 async function enroll(generation){
  const a=approved={scope:'a'.repeat(32),instance:'b'.repeat(32),role:'agent',devicePublicKey:device.raw,brokerPublicKey:broker.raw,
   generation,grantId:nonce(),approvalId:nonce(),issuedAt:at,expiresAt:at+120000,grantExpiresAt:at+3600000};
  const f=enrollment(),signature=owner.sign(ownerApprovalPayload(a)),c=await f.challenge(a,signature);assert(c);
  assert(await f.complete(a,signature,c.challenge,c.expiresAt,device.sign(devicePossessionPayload(a,c.challenge,c.expiresAt))));
  return current().grant;
 }
 const pin=await enroll(1);
 const request=(grant,fields={})=>({action:'wake',scope:grant.scope,instance:grant.instance,role:grant.role,grantId:grant.grantId,generation:grant.generation,
  brokerPublicKey:grant.publicKey,grantIssuedAt:grant.issuedAt,grantExpiresAt:grant.expiresAt,nonce:nonce(),issuedAt:at,expiresAt:at+1000,...fields});
 const check=(proof,row=current())=>!!row&&!row.revoked&&at>=row.highwater&&at>=proof.issuedAt&&at<proof.expiresAt&&JSON.stringify(row.grant)===JSON.stringify({
  scope:proof.scope,instance:proof.instance,role:proof.role,grantId:proof.grantId,generation:proof.generation,issuedAt:proof.grantIssuedAt,expiresAt:proof.grantExpiresAt,publicKey:proof.brokerPublicKey??proof.publicKey});
 const advance=()=>db.prepare('UPDATE current_grant SET highwater=? WHERE id=1').run(at);
 let reservations=0,signatures=0,delivered=0,seen=[],lostReserve=false,lostDelivery=false,revokeWhileSigning=false,wrongSigner=false;
 const reserve=proof=>{
  reservations++;const won=atom(()=>{if(!check(proof))return false;const ok=db.prepare('INSERT OR IGNORE INTO reservations VALUES(?,?)').run(proof.nonce,JSON.stringify(proof)).changes===1;if(ok)advance();return ok;});
  if(won&&lostReserve)throw Error('synthetic reserve acknowledgement lost');return won;
 };
 const confirm=proof=>atom(()=>check(proof)&&db.prepare('SELECT body FROM reservations WHERE nonce=?').get(proof.nonce)?.body===JSON.stringify(proof));
 // Simulated hibernating receiver: on each delivery reload the exact durable
 // pin; the client claims each notice independently before a reconnect intent.
 const clientClaim=proof=>atom(()=>{if(!check(proof))return false;const won=db.prepare('INSERT OR IGNORE INTO client_claims VALUES(?)').run(proof.nonce).changes===1;if(won)advance();return won;});
 const make=()=>createWakeBrokerFixture({controlPublicKey:owner.raw,brokerPublicKey:broker.raw,reserve,confirm,clock:()=>at,
  signNotice:data=>{signatures++;if(revokeWhileSigning)db.prepare('UPDATE current_grant SET revoked=1 WHERE id=1').run();return (wrongSigner?attacker:broker).sign(data);},
  deliver:async notice=>{delivered++;seen.push(notice);const accepted=await acceptSignedWakeReconnect(notice,current().grant,clientClaim,()=>at);
   if(lostDelivery)throw Error('synthetic socket acknowledgement lost');return accepted;}});
 let f=make();const send=(r,who=owner)=>f.wake(r,who.sign(wakeBrokerControlPayload(r)));
 for(const invalid of [request(pin,{action:'play'}),request(pin,{brokerPublicKey:attacker.raw}),request(pin,{expiresAt:pin.expiresAt+1})])assert.equal((await send(invalid)).status,'denied');
 assert.equal((await send(request(pin),attacker)).status,'denied');assert.equal(reservations,0);assert.equal(signatures,0);
 const first=request(pin);assert.equal((await send(first)).status,'notice_sent');assert.equal(signatures,1);assert.equal(delivered,1);
 assert.equal((await acceptSignedWakeReconnect(seen[0],pin,clientClaim,()=>at)),false);
 db.close();db=new DatabaseSync(file);f=make();
 assert.equal((await send(first)).status,'denied');assert.equal(signatures,1);assert.equal(delivered,1);
 lostReserve=true;const uncertain=request(pin);assert.equal((await send(uncertain)).status,'unavailable');lostReserve=false;
 db.close();db=new DatabaseSync(file);f=make();assert.equal((await send(uncertain)).status,'denied');assert.equal(signatures,1);
 wrongSigner=true;const badSign=request(pin);assert.equal((await send(badSign)).status,'unavailable');wrongSigner=false;
 assert.equal((await send(badSign)).status,'denied');assert.equal(delivered,1);
 lostDelivery=true;const lost=request(pin);assert.equal((await send(lost)).status,'delivery_unknown');lostDelivery=false;
 db.close();db=new DatabaseSync(file);f=make();assert.equal((await send(lost)).status,'denied');assert.equal(delivered,2);
 at+=100;const newer=await enroll(2);assert.equal((await send(request(pin))).status,'denied');
 assert.equal((await acceptSignedWakeReconnect(seen[0],pin,clientClaim,()=>at)),false);
 at+=100;assert.equal((await send(request(newer))).status,'notice_sent');assert.equal(delivered,3);
 const beforeRollback=reservations;at-=1;assert.equal((await send(request(newer,{issuedAt:newer.issuedAt,expiresAt:at+1000}))).status,'denied');assert.equal(reservations,beforeRollback+1);at+=1;
 revokeWhileSigning=true;const revoked=request(newer);assert.equal((await send(revoked)).status,'denied');revokeWhileSigning=false;
 assert.equal(delivered,3);
 db.close();db=new DatabaseSync(file);f=make();assert.equal((await send(request(newer))).status,'denied');assert.equal(delivered,3);
 assert.equal(db.prepare('SELECT count(*) AS n FROM client_claims').get().n,3);
 assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n,6);
});
