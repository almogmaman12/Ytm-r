// Isolated bridge from purpose-specific WebAuthn authorization to the existing
// P256 grant protocol. No production route, raw credential export or detach.
import {createWakeOwnerApprovalFixture} from './wake-owner-approval-fixture.mjs';
import {createWakeEnrollment,ownerApprovalPayload} from './wake-enrollment-p256-fixture.mjs';
const DOMAIN='YTM_WAKE_ISSUER_ENVELOPE_P256_V1',HEX=/^[a-f0-9]{32}$/,KEY=/^04[a-f0-9]{128}$/,SIG=/^[a-f0-9]{128}$/,CHALLENGE=/^[A-Za-z0-9_-]{43}$/;
const fields=['ownerScope','brokerOrigin','issuerPublicKey','ticketNonce','ticketChallenge','ticketExpiresAt','approval'];
const approvalFields=['scope','instance','role','devicePublicKey','brokerPublicKey','generation','grantId','approvalId','issuedAt','expiresAt','grantExpiresAt'];
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const is=(v,r)=>typeof v==='string'&&r.test(v),time=x=>Number.isSafeInteger(x)&&x>=0,bytes=h=>Uint8Array.from(h.match(/../g),b=>parseInt(b,16));
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
function origin(v){try{const u=new URL(v);return u.protocol==='https:'&&u.origin===v;}catch{return false;}}
const canonicalApproval=a=>new TextDecoder().decode(ownerApprovalPayload(a));
export const wakeIssuerEnvelopePayload=e=>new TextEncoder().encode(JSON.stringify([DOMAIN,e.ownerScope,e.brokerOrigin,e.issuerPublicKey,e.ticketNonce,e.ticketChallenge,e.ticketExpiresAt,canonicalApproval(e.approval),e.approvalSignature]));
async function verify(key,signature,payload){if(!is(key,KEY)||!is(signature,SIG))return false;try{
 const k=await crypto.subtle.importKey('raw',bytes(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},k,bytes(signature),payload);
}catch{return false;}}
function checkedContext({ownerScope,brokerOrigin,issuerPublicKey,installation}){
 if(!is(ownerScope,HEX)||!origin(brokerOrigin)||!is(issuerPublicKey,KEY)||!exact(installation,['scope','instance','role','brokerPublicKey'])||
 !is(installation.scope,HEX)||!is(installation.instance,HEX)||!['native','agent'].includes(installation.role)||!is(installation.brokerPublicKey,KEY)||installation.brokerPublicKey===issuerPublicKey)throw Error('Trusted issuer context required');
 return Object.freeze({ownerScope,brokerOrigin,issuerPublicKey,installation:Object.freeze({...installation})});
}
function validApproval(a,c){return exact(a,approvalFields)&&a.scope===c.installation.scope&&a.instance===c.installation.instance&&a.role===c.installation.role&&a.brokerPublicKey===c.installation.brokerPublicKey&&
 is(a.devicePublicKey,KEY)&&a.devicePublicKey!==a.brokerPublicKey&&a.devicePublicKey!==c.issuerPublicKey&&['grantId','approvalId'].every(k=>is(a[k],HEX))&&Number.isSafeInteger(a.generation)&&a.generation>0&&
 time(a.issuedAt)&&time(a.expiresAt)&&time(a.grantExpiresAt)&&a.expiresAt>a.issuedAt&&a.expiresAt-a.issuedAt<=120000&&a.grantExpiresAt>=a.expiresAt&&a.grantExpiresAt-a.issuedAt<=86400000;}
function validBinding(e,c){return validApproval(e.approval,c)&&e.ownerScope===c.ownerScope&&e.brokerOrigin===c.brokerOrigin&&e.issuerPublicKey===c.issuerPublicKey&&
 is(e.ticketNonce,HEX)&&is(e.ticketChallenge,CHALLENGE)&&time(e.ticketExpiresAt)&&e.ticketExpiresAt<=e.approval.expiresAt;}
function liveClock(e,clock){let high=-1;return ()=>{const at=clock();if(!time(at)||at<high||at<e.approval.issuedAt||at>=e.ticketExpiresAt||e.ticketExpiresAt-at>60000)return false;high=at;return true;};}
function binding(e){return Object.freeze(Object.fromEntries(fields.map(k=>[k,e[k]])));}
export function createWakeGrantIssuerFixture({ownerOptions,issuerPublicKey,signApproval,reserveIssuance,commitIssuance,clock=Date.now}={}){
 if(!ownerOptions||[signApproval,reserveIssuance,commitIssuance,clock].some(f=>typeof f!=='function'))throw Error('Trusted durable issuer callbacks required');
 const c=checkedContext({ownerScope:ownerOptions.owner?.scope,brokerOrigin:ownerOptions.brokerOrigin,issuerPublicKey,installation:ownerOptions.installation});
 // Construct the trusted owner fixture internally. An arbitrary passed-in
 // approval-shaped object is never accepted as authentication.
 const owner=createWakeOwnerApprovalFixture({...ownerOptions,clock}),ownerKey=ownerOptions.owner.publicKey;
 async function issue(input,ticket,assertion){try{
  if(!validApproval(input,c)||!exact(ticket,['nonce','expiresAt','challenge']))return null;
  const a=Object.freeze({...input}),t=Object.freeze({...ticket});
  const b=binding({ownerScope:c.ownerScope,brokerOrigin:c.brokerOrigin,issuerPublicKey:c.issuerPublicKey,ticketNonce:t.nonce,ticketChallenge:t.challenge,ticketExpiresAt:t.expiresAt,approval:a});
  const live=liveClock(b,clock);if(!validBinding(b,c)||!live())return null;
  const ownerPublic=await crypto.subtle.importKey('spki',decode(ownerKey),{name:'ECDSA',namedCurve:'P-256'},true,['verify']);
  if(hex(await crypto.subtle.exportKey('raw',ownerPublic))===c.issuerPublicKey||!live())return null;
  const approved=await owner.complete(a,t,assertion);
  if(!approved||approved.fixtureOnly!==true||approved.ownerScope!==c.ownerScope||approved.brokerOrigin!==c.brokerOrigin||canonicalApproval(approved.approval)!==canonicalApproval(a)||!live())return null;
  // Check exact consumed, verified owner ticket AND current consent in the
  // durable reservation including one slot per scope/install/generation.
  // Never retry an ambiguously reserved issuance.
  if(await reserveIssuance(b)!==true||!live())return null;
  const raw=ownerApprovalPayload(a),approvalSignature=await signApproval(new Uint8Array(raw));
  if(!live()||!await verify(c.issuerPublicKey,approvalSignature,raw)||!live())return null;
  const unsigned=Object.freeze({...b,approvalSignature}),payload=wakeIssuerEnvelopePayload(unsigned),signature=await signApproval(new Uint8Array(payload));
  if(!live()||!await verify(c.issuerPublicKey,signature,payload)||!live())return null;
  const envelope=Object.freeze({...unsigned,signature});
  // Atomically commit exact signatures and still-current consent before
  // release. A lost commit response releases no standalone raw signature.
  if(await commitIssuance(envelope)!==true||!live())return null;
  return envelope;
 }catch{return null;}}
 return Object.freeze({begin:owner.begin,issue});
}
export function createWakeGrantAdmissionFixture({ownerScope,brokerOrigin,issuerPublicKey,installation,currentIssuance,reserveEnrollment,finishEnrollment,clock=Date.now,nonce}={}){
 const c=checkedContext({ownerScope,brokerOrigin,issuerPublicKey,installation});
 if([currentIssuance,reserveEnrollment,finishEnrollment,clock].some(f=>typeof f!=='function'))throw Error('Trusted durable admission callbacks required');
 async function admitted(input){try{
  if(!exact(input,[...fields,'approvalSignature','signature'])||!validApproval(input.approval,c)||!is(input.approvalSignature,SIG)||!is(input.signature,SIG))return null;
  const e=Object.freeze({...input,approval:Object.freeze({...input.approval})}),live=liveClock(e,clock);
  if(!validBinding(e,c)||!live()||!await verify(c.issuerPublicKey,e.approvalSignature,ownerApprovalPayload(e.approval))||!live()||
     !await verify(c.issuerPublicKey,e.signature,wakeIssuerEnvelopePayload(e))||!live()||await currentIssuance(e)!==true||!live())return null;
  // Both signed proofs are mandatory. Durable enrollment callbacks must check
  // the exact issuance record, current consent and generation in their CAS.
  const enrollment=createWakeEnrollment({ownerApprovalKey:c.issuerPublicKey,brokerNoticeKey:c.installation.brokerPublicKey,clock,...(nonce?{nonce}:{}),
   reserve:x=>live()&&time(x.challengeExpiresAt)&&x.challengeExpiresAt<=e.ticketExpiresAt?reserveEnrollment(Object.freeze({envelope:e,enrollment:x})):false,
   finish:x=>live()&&time(x.challengeExpiresAt)&&x.challengeExpiresAt<=e.ticketExpiresAt?finishEnrollment(Object.freeze({envelope:e,enrollment:x})):false});
  return {e,live,enrollment};
 }catch{return null;}}
 async function challenge(input){const r=await admitted(input);if(!r)return null;try{
  const v=await r.enrollment.challenge(r.e.approval,r.e.approvalSignature);
  return v&&v.expiresAt<=r.e.ticketExpiresAt&&r.live()&&await currentIssuance(r.e)===true&&r.live()?v:null;
 }catch{return null;}}
 async function complete(input,challenge,expiresAt,deviceProof){const r=await admitted(input);if(!r)return false;try{
  return time(expiresAt)&&expiresAt<=r.e.ticketExpiresAt&&await r.enrollment.complete(r.e.approval,r.e.approvalSignature,challenge,expiresAt,deviceProof)===true&&r.live()&&await currentIssuance(r.e)===true&&r.live();
 }catch{return false;}}
 return Object.freeze({challenge,complete});
}
