// Isolated fixture only. Caller supplies independently approved signer and
// durable atomic reserve/finish callbacks with exact current authorization,
// generation, revocation, high-water and nonce checks. No production grant.
const DOMAIN='YTM_WAKE_ENROLL_P256_V2',HEX=/^[a-f0-9]{32}$/,KEY=/^04[a-f0-9]{128}$/,SIG=/^[a-f0-9]{128}$/;
const fields=(v,f)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===f.length&&f.every(k=>Object.hasOwn(v,k));
const time=v=>Number.isSafeInteger(v)&&v>=0,is=(v,r)=>typeof v==='string'&&r.test(v),bytes=h=>Uint8Array.from(h.match(/../g),b=>parseInt(b,16)),enc=v=>new TextEncoder().encode(JSON.stringify(v));
const approvalFields=['scope','instance','role','devicePublicKey','brokerPublicKey','generation','grantId','approvalId','issuedAt','expiresAt','grantExpiresAt'];const values=a=>approvalFields.map(k=>a[k]);
export const ownerApprovalPayload=a=>enc([DOMAIN,'owner-approval',...values(a)]);
export const devicePossessionPayload=(a,challenge,challengeExpiresAt)=>enc([DOMAIN,'device-possession',...values(a),challenge,challengeExpiresAt]);
async function verify(key,signature,payload){if(!is(key,KEY)||!is(signature,SIG))return false;try{const p=await crypto.subtle.importKey('raw',bytes(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},p,bytes(signature),payload);}catch{return false;}}
function valid(a){return fields(a,approvalFields)&&['scope','instance','grantId','approvalId'].every(k=>is(a[k],HEX))&&['agent','native'].includes(a.role)&&is(a.devicePublicKey,KEY)&&is(a.brokerPublicKey,KEY)&&Number.isSafeInteger(a.generation)&&a.generation>0&&time(a.issuedAt)&&time(a.expiresAt)&&time(a.grantExpiresAt)&&a.expiresAt>a.issuedAt&&a.expiresAt-a.issuedAt<=120000&&a.grantExpiresAt>=a.expiresAt&&a.grantExpiresAt-a.issuedAt<=86400000;}
export function createWakeEnrollment({ownerApprovalKey,brokerNoticeKey,reserve,finish,clock=Date.now,nonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')}={}){
 if(!is(ownerApprovalKey,KEY)||!is(brokerNoticeKey,KEY)||brokerNoticeKey===ownerApprovalKey||typeof reserve!=='function'||typeof finish!=='function'||typeof clock!=='function'||typeof nonce!=='function')throw Error('Trusted enrollment authority required');
 const liveAt=(a,at)=>time(at)&&at>=a.issuedAt&&at<a.expiresAt;const live=a=>liveAt(a,clock());
 async function owner(input,signature){
  if(!valid(input)||!is(signature,SIG))return null;const a=Object.freeze({...input});
  if(!valid(a)||a.devicePublicKey===ownerApprovalKey||a.devicePublicKey===brokerNoticeKey||a.brokerPublicKey!==brokerNoticeKey||!live(a)||!await verify(ownerApprovalKey,signature,ownerApprovalPayload(a))||!live(a))return null;
  return a;
 }
 async function challenge(input,signature){try{
  const a=await owner(input,signature);if(!a||!live(a))return null;
  const c=nonce(),at=clock(),expiresAt=Math.min(a.expiresAt,at+30000);if(!is(c,HEX)||!time(at)||at<a.issuedAt||at>=expiresAt)return null;
  if(await reserve(Object.freeze({...a,ownerSignature:signature,challenge:c,challengeExpiresAt:expiresAt}))!==true)return null;
  const ended=clock();if(!liveAt(a,ended)||ended<at||ended>=expiresAt)return null;
  return Object.freeze({challenge:c,expiresAt});
 }catch{return null;}}
 async function complete(input,signature,c,challengeExpiresAt,proof){try{
  const a=await owner(input,signature);if(!a||!is(c,HEX)||!time(challengeExpiresAt)||challengeExpiresAt>a.expiresAt||!is(proof,SIG))return false;
  const fresh=()=>{const at=clock();return liveAt(a,at)&&at<challengeExpiresAt&&challengeExpiresAt-at<=30000;};
  if(!fresh()||!await verify(a.devicePublicKey,proof,devicePossessionPayload(a,c,challengeExpiresAt))||!fresh())return false;
  if(await finish(Object.freeze({...a,ownerSignature:signature,challenge:c,challengeExpiresAt,deviceProof:proof}))!==true)return false;
  return fresh();
 }catch{return false;}}
 return Object.freeze({challenge,complete});
}
