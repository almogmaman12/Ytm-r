import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {createWakeOwnerApprovalFixture} from './wake-owner-approval-fixture.mjs';
const hex=n=>n.toString(16).padStart(32,'0'),sha=x=>createHash('sha256').update(x).digest(),b64=x=>Buffer.from(x).toString('base64url');
function pair(){const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {privateKey,spki:b64(publicKey.export({format:'der',type:'spki'})),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex')};}
// Execute the repository's real browser-endpoint passkey verifier with only
// public fixture keys and synthetic WebAuthn assertions. No vault state loaded.
function endpointVerifier(){const src=readFileSync(new URL('../../extension/background.js',import.meta.url),'utf8');
 const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);};
 return vm.runInNewContext(slice('const vaultEncode=','async function vaultPasswordHash(')+slice('function vaultDerSignature(','function vaultPairCancel(')+'\n vaultVerifyAssertion',
  {crypto:globalThis.crypto,btoa,atob,TextEncoder,TextDecoder,URL});}
test('purpose-specific wake owner approval binds real endpoint WebAuthn assertion to current consent and one-time durable scope',async t=>{
 const verify=endpointVerifier(),ownerKey=pair(),device=pair(),broker=pair(),attacker=pair();let at=1000000,seq=100,verifies=0,consumes=0,lost=false,revokeDuringVerify=false;
 const pin={scope:hex(1),credentialId:b64(Buffer.alloc(32,9)),publicKey:ownerKey.spki,origin:'https://relay.fixture.invalid'};
 const installation={scope:hex(2),instance:hex(3),role:'agent',brokerPublicKey:broker.raw},brokerOrigin='https://broker.fixture.invalid';
 const dir=mkdtempSync(join(tmpdir(),'ytmr-wake-owner-')),file=join(dir,'owner.sqlite');let db=new DatabaseSync(file);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE consent(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,target TEXT NOT NULL,broker TEXT NOT NULL,generation INTEGER NOT NULL,revoked INTEGER NOT NULL,highwater INTEGER NOT NULL); CREATE TABLE tickets(nonce TEXT PRIMARY KEY,body TEXT NOT NULL,used INTEGER NOT NULL);');
 db.prepare('INSERT INTO consent VALUES(1,?,?,?,1,0,?)').run(JSON.stringify(pin),JSON.stringify(installation),brokerOrigin,at);
 function atom(fn){db.exec('BEGIN IMMEDIATE');try{const yes=fn()===true;db.exec(yes?'COMMIT':'ROLLBACK');return yes;}catch{db.exec('ROLLBACK');return false;}}
 const current=p=>{const row=db.prepare('SELECT * FROM consent WHERE id=1').get();return !!row&&!row.revoked&&at>=row.highwater&&at>=p.approval.issuedAt&&at<p.expiresAt&&row.owner===JSON.stringify(p.owner)&&row.target===JSON.stringify(p.installation)&&row.broker===p.brokerOrigin&&row.generation===p.approval.generation;};
 const advance=()=>db.prepare('UPDATE consent SET highwater=? WHERE id=1').run(at);
 const reserve=p=>atom(()=>{if(!current(p))return false;const won=db.prepare('INSERT OR IGNORE INTO tickets VALUES(?,?,0)').run(p.nonce,JSON.stringify(p)).changes===1;if(won)advance();return won;});
 const consume=p=>{consumes++;const won=atom(()=>{if(!current(p))return false;const yes=db.prepare('UPDATE tickets SET used=1 WHERE nonce=? AND body=? AND used=0').run(p.nonce,JSON.stringify(p)).changes===1;if(yes)advance();return yes;});if(won&&lost)throw Error('fixture lost claim response');return won;};
 const confirm=p=>atom(()=>current(p)&&db.prepare('SELECT count(*) AS n FROM tickets WHERE nonce=? AND body=? AND used=1').get(p.nonce,JSON.stringify(p)).n===1);
 const make=(overrides={})=>createWakeOwnerApprovalFixture({owner:pin,installation,brokerOrigin,reserve,consume,confirm,clock:()=>at,nonce:()=>hex(++seq),
  verifyAssertion:async(...args)=>{verifies++;const ok=await verify(...args);if(revokeDuringVerify&&ok)db.prepare('UPDATE consent SET revoked=1 WHERE id=1').run();return ok;},...overrides});
 const approval=(generation=1,fields={})=>({scope:installation.scope,instance:installation.instance,role:installation.role,devicePublicKey:device.raw,brokerPublicKey:broker.raw,
  generation,grantId:hex(++seq),approvalId:hex(++seq),issuedAt:at-1000,expiresAt:at+119000,grantExpiresAt:at+3600000,...fields});
 function assertion(ticket,{signer=ownerKey,origin=pin.origin,rp=new URL(pin.origin).hostname,flags=5,challenge=ticket.challenge,credentialId=pin.credentialId,extra={}}={}){
  const auth=Buffer.alloc(37);sha(rp).copy(auth,0);auth[32]=flags;auth.writeUInt32BE(1,33);
  const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge,crossOrigin:false,...extra}));
  return {credentialId,authenticatorData:b64(auth),clientDataJSON:b64(client),signature:b64(sign('sha256',Buffer.concat([auth,sha(client)]),signer.privateKey))};
 }
 const f=make(),a=approval(),ticket=await f.begin(a);assert(ticket?.challenge?.length===43);
 const good=assertion(ticket);assert(await verify(good,pin.credentialId,pin.publicKey,pin.origin,ticket.challenge));
 const altered={...a,devicePublicKey:attacker.raw};assert.equal(await f.complete(altered,ticket,good),null);
 assert.equal(await make({brokerOrigin:'https://other.fixture.invalid'}).complete(a,ticket,good),null);
 assert.equal(await make({owner:{...pin,scope:hex(999)}}).complete(a,ticket,good),null);
 assert.equal(consumes,0,'tuple/origin mismatch consumes nothing');
 const successes=await Promise.all([f.complete(a,ticket,good),f.complete(a,ticket,good)]);
 assert.equal(successes.filter(x=>x?.fixtureOnly===true).length,1);assert.equal(verifies,1);
 db.close();db=new DatabaseSync(file);assert.equal(await make().complete(a,ticket,good),null);
 for(const faults of [{signer:attacker},{flags:1},{flags:4},{rp:'wrong.fixture.invalid'},{origin:'https://other.fixture.invalid'},{challenge:b64(Buffer.alloc(32,8))},{credentialId:b64(Buffer.alloc(32,4))},{extra:{type:'webauthn.create'}},{extra:{crossOrigin:true}}]){
  const r=approval(),c=await f.begin(r);assert(c);
  assert.equal(await f.complete(r,c,assertion(c,faults)),null);
  assert.equal(await f.complete(r,c,assertion(c)),null,'failed assertion burns exact fresh ticket');
 }
 const overlap=approval(1,{devicePublicKey:ownerKey.raw});assert.equal(await f.begin(overlap),null,'owner and device roles distinct');
 const uncertain=approval(),u=await f.begin(uncertain);lost=true;assert.equal(await f.complete(uncertain,u,assertion(u)),null);lost=false;
 db.close();db=new DatabaseSync(file);assert.equal(await make().complete(uncertain,u,assertion(u)),null);
 const stale=approval(),s=await f.begin(stale);db.prepare('UPDATE consent SET generation=2 WHERE id=1').run();
 assert.equal(await f.complete(stale,s,assertion(s)),null);
 at+=100;const fresh=approval(2),c=await f.begin(fresh);at-=1;assert.equal(await f.complete(fresh,c,assertion(c)),null);at+=1;
 revokeDuringVerify=true;assert.equal(await f.complete(fresh,c,assertion(c)),null,'revocation after crypto verification prevents fixture approval');
 revokeDuringVerify=false;assert.equal(await f.begin(approval(2)),null);
 assert.throws(()=>make({verifyAssertion:null}),/trusted owner approval context/i);
});
