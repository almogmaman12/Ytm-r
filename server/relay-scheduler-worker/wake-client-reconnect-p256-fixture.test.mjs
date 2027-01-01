import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {acceptSignedWakeReconnect,wakeReconnectPayload} from './wake-client-reconnect-p256-fixture.mjs';
function signedFixture(){
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});const jwk=publicKey.export({format:'jwk'});
 const raw=Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]).toString('hex');
 const at=1000000,e={scope:'a'.repeat(32),instance:'b'.repeat(32),role:'agent',grantId:'c'.repeat(32),generation:7,issuedAt:at-1000,expiresAt:at+3600000,publicKey:raw};
 const unsigned={kind:'reconnect',scope:e.scope,instance:e.instance,role:e.role,grantId:e.grantId,generation:e.generation,nonce:'d'.repeat(32),issuedAt:at,expiresAt:at+120000};
 const signed=fields=>{const n={...unsigned,...fields};return {...n,signature:sign('sha256',Buffer.from(wakeReconnectPayload(n)),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')}};
 return {at,e,signed};
}
test('P256 client accepts only bound signed reconnect with confirmed durable claim',async()=>{
 const f=signedFixture(),{e,signed}=f;let at=f.at;
 const seen=new Set(),claim=async n=>{if(seen.has(n.nonce))return false;seen.add(n.nonce);return true};
 const check=(n,grant=e,fn=claim)=>acceptSignedWakeReconnect(n,grant,fn,()=>at);const a=signed({});assert(await check(a));assert.equal(await check(a),false);
 let unexpected=0;const rejectCheck=(n,g=e)=>acceptSignedWakeReconnect(n,g,async()=>{unexpected++;return true;},()=>at);
 for(const n of [signed({kind:'play'}),signed({scope:'e'.repeat(32)}),signed({instance:'e'.repeat(32)}),signed({role:'native'}),signed({grantId:'e'.repeat(32)}),signed({generation:8}),signed({issuedAt:at+1}),signed({expiresAt:at+120001}),signed({expiresAt:e.expiresAt+1}),{...a,signature:'0'.repeat(128)},{...a,extra:true}])assert.equal(await rejectCheck(n),false);
 assert.equal(await rejectCheck(signed({nonce:'e'.repeat(32)}),{...e,expiresAt:at-1}),false);assert.equal(unexpected,0);
 assert.equal(await check(signed({nonce:'e'.repeat(32)}),e,async()=>false),false);
 assert.equal(await check(signed({nonce:'e'.repeat(32)}),e,async()=>{throw Error('claim unavailable')}),false);
 assert.equal(await check(signed({nonce:'e'.repeat(32)}),e,async()=>{at+=120000;return true}),false);
 at=f.at;const n=signed({nonce:'f'.repeat(32)});assert.deepEqual((await Promise.all([check(n),check(n)])).sort(),[false,true]);
 const mutable=signed({nonce:'1'.repeat(32)}),pending=check(mutable,e,async claim=>{assert.equal(claim.nonce,'1'.repeat(32));assert.equal(claim.publicKey,e.publicKey);return true;});mutable.nonce='2'.repeat(32);assert(await pending);
});

test('isolated file-backed claim preserves revocation and replay rejection across reopen',async t=>{
 const f=signedFixture(),{e,signed}=f;let at=f.at;
 const dir=mkdtempSync(join(tmpdir(),'wake-client-claim-')),file=join(dir,'claim.sqlite');let db=new DatabaseSync(file);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE grant_slot(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,revoked INTEGER NOT NULL,highwater INTEGER NOT NULL); CREATE TABLE claims(nonce TEXT PRIMARY KEY);');
 db.prepare('INSERT INTO grant_slot VALUES(1,?,0,?)').run(JSON.stringify(e),at);
 const claim=n=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   const g=db.prepare('SELECT body,revoked,highwater FROM grant_slot WHERE id=1').get();
   const actual={scope:n.scope,instance:n.instance,role:n.role,grantId:n.grantId,generation:n.generation,issuedAt:n.grantIssuedAt,expiresAt:n.grantExpiresAt,publicKey:n.publicKey};
   if(!g||g.revoked||g.body!==JSON.stringify(actual)||at<g.highwater||at<n.issuedAt||at>=n.expiresAt){db.exec('ROLLBACK');return false;}
   const won=db.prepare('INSERT OR IGNORE INTO claims VALUES(?)').run(n.nonce).changes===1;
   if(!won){db.exec('ROLLBACK');return false;}
   db.prepare('UPDATE grant_slot SET highwater=? WHERE id=1').run(at);db.exec('COMMIT');return true;
  }catch{db.exec('ROLLBACK');return false;}
 };
 const check=(n,grant=e)=>acceptSignedWakeReconnect(n,grant,claim,()=>at),a=signed({});
 assert(await check(a));db.close();db=new DatabaseSync(file);assert.equal(await check(a),false);
 at+=100;assert(await check(signed({nonce:'1'.repeat(32),issuedAt:at,expiresAt:at+1000})));
 at-=1;assert.equal(await check(signed({nonce:'2'.repeat(32),issuedAt:at,expiresAt:at+1000})),false,'clock rollback cannot renew grant');
 at+=1;db.prepare('UPDATE grant_slot SET revoked=1 WHERE id=1').run();db.close();db=new DatabaseSync(file);
 assert.equal(await check(signed({nonce:'3'.repeat(32),issuedAt:at,expiresAt:at+1000})),false);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM claims').get().n,2);
});
