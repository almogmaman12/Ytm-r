// Isolated purpose-bound WebAuthn approval. No production auth route, key export,
// automated owner enrollment, signed grant issuer or password-vault mutation.
import {ownerApprovalPayload} from './wake-enrollment-p256-fixture.mjs';
const DOMAIN='YTM_WAKE_OWNER_WEBAUTHN_V1',HEX=/^[a-f0-9]{32}$/,KEY=/^04[a-f0-9]{128}$/,B64=/^[A-Za-z0-9_-]+$/;
const fields=['scope','instance','role','devicePublicKey','brokerPublicKey','generation','grantId','approvalId','issuedAt','expiresAt','grantExpiresAt'];
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const is=(v,r)=>typeof v==='string'&&r.test(v),time=x=>Number.isSafeInteger(x)&&x>=0;
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
function origin(v){try{const u=new URL(v);return u.protocol==='https:'&&u.origin===v;}catch{return false;}}
function canonical(v,min,max){try{return is(v,B64)&&v.length<=max&&decode(v).length>=min&&encode(decode(v))===v;}catch{return false;}}
export function createWakeOwnerApprovalFixture({owner,installation,brokerOrigin,reserve,consume,confirm,verifyAssertion,clock=Date.now,nonce=()=>hex(crypto.getRandomValues(new Uint8Array(16)))}={}){
 if(!exact(owner,['scope','credentialId','publicKey','origin'])||!is(owner.scope,HEX)||!canonical(owner.credentialId,16,1366)||!canonical(owner.publicKey,1,512)||!origin(owner.origin)||
 !exact(installation,['scope','instance','role','brokerPublicKey'])||!is(installation.scope,HEX)||!is(installation.instance,HEX)||!['agent','native'].includes(installation.role)||!is(installation.brokerPublicKey,KEY)||!origin(brokerOrigin)||brokerOrigin===owner.origin||
 [reserve,consume,confirm,verifyAssertion,clock,nonce].some(f=>typeof f!=='function'))throw Error('Trusted owner approval context required');
 const pin=Object.freeze({...owner}),target=Object.freeze({...installation});
 const denied=()=>null;
 function valid(a){return exact(a,fields)&&a.scope===target.scope&&a.instance===target.instance&&a.role===target.role&&a.brokerPublicKey===target.brokerPublicKey&&is(a.devicePublicKey,KEY)&&a.devicePublicKey!==a.brokerPublicKey&&['grantId','approvalId'].every(k=>is(a[k],HEX))&&
 Number.isSafeInteger(a.generation)&&a.generation>0&&time(a.issuedAt)&&time(a.expiresAt)&&time(a.grantExpiresAt)&&a.expiresAt>a.issuedAt&&a.expiresAt-a.issuedAt<=120000&&a.grantExpiresAt>=a.expiresAt&&a.grantExpiresAt-a.issuedAt<=86400000;}
 async function bound(a,n,e){
  const key=await crypto.subtle.importKey('spki',decode(pin.publicKey),{name:'ECDSA',namedCurve:'P-256'},true,['verify']);
  const raw=hex(await crypto.subtle.exportKey('raw',key));if(raw===a.devicePublicKey||raw===a.brokerPublicKey)throw Error('Key role overlap');
  const material=new TextEncoder().encode(JSON.stringify([DOMAIN,pin.scope,pin.credentialId,pin.publicKey,pin.origin,brokerOrigin,new TextDecoder().decode(ownerApprovalPayload(a)),n,e]));
  return encode(await crypto.subtle.digest('SHA-256',material));
 }
 const proof=(a,t)=>Object.freeze({owner:pin,installation:target,brokerOrigin,approval:a,nonce:t.nonce,expiresAt:t.expiresAt,challenge:t.challenge});
 const liveAt=(a,t,at)=>time(at)&&at>=a.issuedAt&&at<t.expiresAt&&t.expiresAt<=a.expiresAt&&t.expiresAt-at<=60000;
 async function begin(input){try{
  if(!valid(input))return denied();const a=Object.freeze({...input}),at=clock(),n=nonce(),e=Math.min(a.expiresAt,at+60000);
  if(!valid(a)||!time(at)||at<a.issuedAt||at>=e||!is(n,HEX))return denied();
  const ticket=Object.freeze({nonce:n,expiresAt:e,challenge:await bound(a,n,e)});
  let next=clock();if(next<at||!liveAt(a,ticket,next)||await reserve(proof(a,ticket))!==true)return denied();
  const done=clock();return done>=next&&liveAt(a,ticket,done)?ticket:denied();
 }catch{return denied();}}
 async function complete(input,offered,assertion){try{
  if(!valid(input)||!exact(offered,['nonce','expiresAt','challenge'])||!is(offered.nonce,HEX)||!time(offered.expiresAt)||!canonical(offered.challenge,32,43))return denied();
  if(!exact(assertion,['credentialId','authenticatorData','clientDataJSON','signature'])||Object.values(assertion).some(v=>typeof v!=='string'||!v.length||v.length>4096))return denied();
  const signed=Object.freeze({...assertion}),a=Object.freeze({...input}),t=Object.freeze({...offered}),at=clock();if(!time(at))return denied();let high=at;
  const live=()=>{const now=clock();if(now<high||!liveAt(a,t,now))return false;high=now;return true;};
  if(!valid(a)||!live()||t.challenge!==await bound(a,t.nonce,t.expiresAt)||!live())return denied();
  const p=proof(a,t);
  // Consume before WebAuthn verification: failed/cancelled/lost proofs cannot
  // be replayed. Callbacks atomically bind current owner consent/generation.
  if(await consume(p)!==true||!live())return denied();
  if(await verifyAssertion(signed,pin.credentialId,pin.publicKey,pin.origin,t.challenge)!==true||!live())return denied();
  if(await confirm(p)!==true||!live())return denied();
  return Object.freeze({fixtureOnly:true,approval:a,ownerScope:pin.scope,brokerOrigin});
 }catch{return denied();}}
 return Object.freeze({begin,complete});
}
