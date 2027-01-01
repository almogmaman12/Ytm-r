import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {createWakeGrantIssuerFixture,createWakeGrantAdmissionFixture,wakeIssuerEnvelopePayload} from './wake-issued-grant-fixture.mjs';
import {devicePossessionPayload} from './wake-enrollment-p256-fixture.mjs';
const hex=n=>n.toString(16).padStart(32,'0'),sha=x=>createHash('sha256').update(x).digest(),b64=x=>Buffer.from(x).toString('base64url');
function pair(){const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {privateKey,spki:b64(publicKey.export({type:'spki',format:'der'})),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),sign:p=>sign('sha256',Buffer.from(p),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};}
function endpointVerifier(){const src=readFileSync(new URL('../../extension/background.js',import.meta.url),'utf8');
 const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);};
 return vm.runInNewContext(slice('const vaultEncode=','async function vaultPasswordHash(')+slice('function vaultDerSignature(','function vaultPairCancel(')+'\n vaultVerifyAssertion',{crypto:globalThis.crypto,btoa,atob,TextEncoder,TextDecoder,URL});}
test('actual endpoint WebAuthn -> durable origin-bound signed issuer envelope -> v2 device proof, no raw fallback or ambiguous reissue',async t=>{
 const ownerKey=pair(),issuerKey=pair(),device=pair(),broker=pair(),attacker=pair(),verifyAssertion=endpointVerifier();let at=1000000,seq=100,generation=1,signs=0,reserves=0,lostReserve=false,lostCommit=false,wrongSign=false,cancelAtReserve=false,cancelAtCommit=false;
 const owner={scope:hex(1),credentialId:b64(Buffer.alloc(32,9)),publicKey:ownerKey.spki,origin:'https://relay.fixture.invalid'};
 const installation={scope:hex(2),instance:hex(3),role:'agent',brokerPublicKey:broker.raw},brokerOrigin='https://broker.fixture.invalid',issuerPublicKey=issuerKey.raw;
 const dir=mkdtempSync(join(tmpdir(),'ytmr-wake-issued-')),file=join(dir,'issue.sqlite');let db=new DatabaseSync(file);t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE consent(id INTEGER PRIMARY KEY CHECK(id=1),generation INTEGER NOT NULL,revoked INTEGER NOT NULL,highwater INTEGER NOT NULL); CREATE TABLE tickets(nonce TEXT PRIMARY KEY,body TEXT NOT NULL,used INTEGER NOT NULL,verified INTEGER NOT NULL); CREATE TABLE issuance(nonce TEXT PRIMARY KEY,approval_id TEXT UNIQUE NOT NULL,grant_id TEXT UNIQUE NOT NULL,generation INTEGER UNIQUE NOT NULL,body TEXT NOT NULL,envelope TEXT); CREATE TABLE enrollment(approval_id TEXT PRIMARY KEY,body TEXT NOT NULL,used INTEGER NOT NULL); CREATE TABLE active(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);');
 db.prepare('INSERT INTO consent VALUES(1,1,0,?)').run(at);
 function atom(fn){db.exec('BEGIN IMMEDIATE');try{const ok=fn()===true;db.exec(ok?'COMMIT':'ROLLBACK');return ok;}catch{db.exec('ROLLBACK');return false;}}
 const current=a=>{const row=db.prepare('SELECT * FROM consent WHERE id=1').get();return !!row&&!row.revoked&&row.generation===a.generation&&at>=row.highwater&&at>=a.issuedAt&&at<a.expiresAt;};
 const advance=()=>db.prepare('UPDATE consent SET highwater=? WHERE id=1').run(at);
 const ownerCurrent=p=>current(p.approval)&&at<p.expiresAt&&JSON.stringify(p.owner)===JSON.stringify(owner)&&JSON.stringify(p.installation)===JSON.stringify(installation)&&p.brokerOrigin===brokerOrigin;
 const ownerOptions={owner,installation,brokerOrigin,clock:()=>at,nonce:()=>hex(++seq),verifyAssertion,
  reserve:p=>atom(()=>{if(!ownerCurrent(p))return false;const ok=db.prepare('INSERT OR IGNORE INTO tickets VALUES(?,?,0,0)').run(p.nonce,JSON.stringify(p)).changes===1;if(ok)advance();return ok;}),
  consume:p=>atom(()=>{if(!ownerCurrent(p))return false;const ok=db.prepare('UPDATE tickets SET used=1 WHERE nonce=? AND body=? AND used=0').run(p.nonce,JSON.stringify(p)).changes===1;if(ok)advance();return ok;}),
  confirm:p=>atom(()=>{if(!ownerCurrent(p))return false;const ok=db.prepare('UPDATE tickets SET verified=1 WHERE nonce=? AND body=? AND used=1 AND verified=0').run(p.nonce,JSON.stringify(p)).changes===1;if(ok)advance();return ok;})};
 const binding=e=>{const {approvalSignature,signature,...b}=e;return b;};
 const issuanceCurrent=b=>{
  if(!current(b.approval)||at>=b.ticketExpiresAt||b.ownerScope!==owner.scope||b.brokerOrigin!==brokerOrigin||b.issuerPublicKey!==issuerPublicKey)return false;
  const ticket=db.prepare('SELECT body FROM tickets WHERE nonce=? AND used=1 AND verified=1').get(b.ticketNonce);if(!ticket)return false;
  const p=JSON.parse(ticket.body);return ownerCurrent(p)&&p.challenge===b.ticketChallenge&&p.expiresAt===b.ticketExpiresAt&&JSON.stringify(p.approval)===JSON.stringify(b.approval);
 };
 const revoke=()=>db.prepare('UPDATE consent SET revoked=1 WHERE id=1').run();
 const rotate=()=>{at+=100;generation++;db.prepare('UPDATE consent SET generation=?,revoked=0,highwater=? WHERE id=1').run(generation,at);};
 const makeIssuer=()=>createWakeGrantIssuerFixture({ownerOptions,issuerPublicKey,clock:()=>at,
  reserveIssuance:b=>{reserves++;if(cancelAtReserve)revoke();const ok=atom(()=>{if(!issuanceCurrent(b))return false;const won=db.prepare('INSERT OR IGNORE INTO issuance VALUES(?,?,?,?,?,NULL)').run(b.ticketNonce,b.approval.approvalId,b.approval.grantId,b.approval.generation,JSON.stringify(b)).changes===1;if(won)advance();return won;});if(ok&&lostReserve)throw Error('fixture lost reserve');return ok;},
  signApproval:p=>{signs++;return (wrongSign?attacker:issuerKey).sign(p);},
  commitIssuance:e=>{if(cancelAtCommit)revoke();const ok=atom(()=>{if(!issuanceCurrent(e))return false;const won=db.prepare('UPDATE issuance SET envelope=? WHERE nonce=? AND body=? AND envelope IS NULL').run(JSON.stringify(e),e.ticketNonce,JSON.stringify(binding(e))).changes===1;if(won)advance();return won;});if(ok&&lostCommit)throw Error('fixture lost commit');return ok;}});
 const currentEnvelope=e=>issuanceCurrent(e)&&db.prepare('SELECT envelope FROM issuance WHERE nonce=?').get(e.ticketNonce)?.envelope===JSON.stringify(e);
 const makeAdmission=(overrides={})=>createWakeGrantAdmissionFixture({ownerScope:owner.scope,brokerOrigin,issuerPublicKey,installation,clock:()=>at,nonce:()=>hex(++seq),
  currentIssuance:e=>atom(()=>currentEnvelope(e)),
  reserveEnrollment:p=>atom(()=>currentEnvelope(p.envelope)&&db.prepare('INSERT OR IGNORE INTO enrollment VALUES(?,?,0)').run(p.envelope.approval.approvalId,JSON.stringify(p)).changes===1),
  finishEnrollment:p=>atom(()=>{if(!currentEnvelope(p.envelope))return false;const {deviceProof,...enrollment}=p.enrollment,prior=db.prepare('SELECT body FROM active WHERE id=1').get();
   if(prior&&JSON.parse(prior.body).approval.generation>=p.envelope.approval.generation)return false;
   if(db.prepare('UPDATE enrollment SET used=1 WHERE approval_id=? AND body=? AND used=0').run(p.envelope.approval.approvalId,JSON.stringify({envelope:p.envelope,enrollment})).changes!==1)return false;
   db.prepare('INSERT INTO active VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(JSON.stringify(p.envelope));advance();return true;}),...overrides});
 const approval=()=>({scope:installation.scope,instance:installation.instance,role:installation.role,devicePublicKey:device.raw,brokerPublicKey:broker.raw,generation,
  grantId:hex(++seq),approvalId:hex(++seq),issuedAt:at-1000,expiresAt:at+119000,grantExpiresAt:at+3600000});
 const assertion=(ticket,signer=ownerKey)=>{const auth=Buffer.alloc(37);sha(new URL(owner.origin).hostname).copy(auth);auth[32]=5;
  const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:owner.origin,challenge:ticket.challenge,crossOrigin:false}));
  return {credentialId:owner.credentialId,authenticatorData:b64(auth),clientDataJSON:b64(client),signature:b64(sign('sha256',Buffer.concat([auth,sha(client)]),signer.privateKey))};};
 const fresh=async(i=makeIssuer())=>{const a=approval(),ticket=await i.begin(a);assert(ticket);return {i,a,ticket,proof:assertion(ticket)};};
 const issue=r=>r.i.issue(r.a,r.ticket,r.proof);
 const fake=await fresh();fake.proof=assertion(fake.ticket,attacker);assert.equal(await issue(fake),null);assert.equal(reserves,0);assert.equal(signs,0);
 const a=await fresh();const results=await Promise.all([issue(a),issue(a)]),envelope=results.find(Boolean);assert(envelope);assert.equal(results.filter(Boolean).length,1);assert.equal(signs,2);
 const admitted=makeAdmission();assert.equal(await admitted.challenge({approval:envelope.approval,approvalSignature:envelope.approvalSignature}),null);
 assert.equal(await admitted.challenge({...envelope,brokerOrigin:'https://other.fixture.invalid'}),null);
 assert.equal(await makeAdmission({brokerOrigin:'https://other.fixture.invalid'}).challenge({...envelope,brokerOrigin:'https://other.fixture.invalid',signature:issuerKey.sign(wakeIssuerEnvelopePayload({...envelope,brokerOrigin:'https://other.fixture.invalid'}))}),null);
 db.close();db=new DatabaseSync(file);assert.equal(await makeIssuer().issue(a.a,a.ticket,a.proof),null);
 const c=await admitted.challenge(envelope);assert(c);assert.equal(await admitted.challenge(envelope),null);
 const proof=device.sign(devicePossessionPayload(envelope.approval,c.challenge,c.expiresAt));assert(await admitted.complete(envelope,c.challenge,c.expiresAt,proof));
 assert.equal(await admitted.complete(envelope,c.challenge,c.expiresAt,proof),false);
 for(const fault of ['lostReserve','wrongSign','lostCommit']){
  rotate();const r=await fresh();if(fault==='lostReserve')lostReserve=true;if(fault==='wrongSign')wrongSign=true;if(fault==='lostCommit')lostCommit=true;
  assert.equal(await issue(r),null);lostReserve=wrongSign=lostCommit=false;db.close();db=new DatabaseSync(file);
  assert.equal(await makeIssuer().issue(r.a,r.ticket,r.proof),null);
  const another=await fresh();assert.equal(await issue(another),null,'same generation reservation remains consumed');
 }
 rotate();const cancelled=await fresh();cancelAtReserve=true;assert.equal(await issue(cancelled),null);cancelAtReserve=false;
 db.prepare('UPDATE consent SET revoked=0 WHERE id=1').run();assert.equal(await issue(cancelled),null);
 rotate();const late=await fresh();cancelAtCommit=true;assert.equal(await issue(late),null);cancelAtCommit=false;
 assert.equal(await admitted.challenge(envelope),null,'revoked consent blocks admission');
 rotate();const near=await fresh(),nearEnvelope=await issue(near);assert(nearEnvelope);at+=45000;
 const beforeLate=db.prepare('SELECT count(*) AS n FROM enrollment').get().n;
 assert.equal(await admitted.challenge(nearEnvelope),null,'remaining owner TTL cannot authorize a 30s device challenge');assert.equal(db.prepare('SELECT count(*) AS n FROM enrollment').get().n,beforeLate,'late challenge never reserves unusable slot');
 rotate();const pending=await fresh(),pendingEnvelope=await issue(pending),pendingChallenge=await admitted.challenge(pendingEnvelope);assert(pendingChallenge);
 revoke();assert.equal(await admitted.complete(pendingEnvelope,pendingChallenge.challenge,pendingChallenge.expiresAt,device.sign(devicePossessionPayload(pendingEnvelope.approval,pendingChallenge.challenge,pendingChallenge.expiresAt))),false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM active').get().n,1);
});
