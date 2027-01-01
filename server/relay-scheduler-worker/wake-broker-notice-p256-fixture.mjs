// Isolated signed reconnect broker protocol. No route, real credentials, or detach.
// Durable callbacks are mandatory; never reconstruct authorization on restart.
import {wakeReconnectPayload} from './wake-client-reconnect-p256-fixture.mjs';
const DOMAIN='YTM_WAKE_BROKER_CONTROL_P256_V1',HEX=/^[a-f0-9]{32}$/,KEY=/^04[a-f0-9]{128}$/,SIG=/^[a-f0-9]{128}$/;
const fields=['action','scope','instance','role','grantId','generation','brokerPublicKey','grantIssuedAt','grantExpiresAt','nonce','issuedAt','expiresAt'];
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const is=(v,r)=>typeof v==='string'&&r.test(v),time=x=>Number.isSafeInteger(x)&&x>=0,bytes=h=>Uint8Array.from(h.match(/../g),b=>parseInt(b,16));
export const wakeBrokerControlPayload=r=>new TextEncoder().encode(JSON.stringify([DOMAIN,...fields.map(k=>r[k])]));
async function verify(key,signature,payload){if(!is(key,KEY)||!is(signature,SIG))return false;try{
 const imported=await crypto.subtle.importKey('raw',bytes(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},imported,bytes(signature),payload);
}catch{return false;}}
export function createWakeBrokerFixture({controlPublicKey,brokerPublicKey,reserve,confirm,signNotice,deliver,clock=Date.now}={}){
 if(!is(controlPublicKey,KEY)||!is(brokerPublicKey,KEY)||controlPublicKey===brokerPublicKey||
    [reserve,confirm,signNotice,deliver,clock].some(f=>typeof f!=='function'))throw Error('Trusted durable broker callbacks required');
 const status=s=>Object.freeze({status:s});
 function valid(r){return exact(r,fields)&&r.action==='wake'&&['scope','instance','grantId','nonce'].every(k=>is(r[k],HEX))&&['native','agent'].includes(r.role)&&
  Number.isSafeInteger(r.generation)&&r.generation>0&&r.brokerPublicKey===brokerPublicKey&&
  ['grantIssuedAt','grantExpiresAt','issuedAt','expiresAt'].every(k=>time(r[k]))&&r.grantIssuedAt<=r.issuedAt&&r.grantExpiresAt>=r.expiresAt&&
  r.grantExpiresAt>r.grantIssuedAt&&r.grantExpiresAt-r.grantIssuedAt<=86400000&&r.expiresAt>r.issuedAt&&r.expiresAt-r.issuedAt<=120000;}
 async function wake(input,controlSignature){try{
  if(!valid(input)||!is(controlSignature,SIG))return status('denied');
  const r=Object.freeze({...input});let high=-1;
  const live=()=>{const at=clock();if(!time(at)||at<high||at<r.issuedAt||at>=r.expiresAt)return false;high=at;return true;};
  if(!valid(r)||!live()||!await verify(controlPublicKey,controlSignature,wakeBrokerControlPayload(r))||!live())return status('denied');
  const proof=Object.freeze({...r,controlSignature});
  // Atomically consume the exact control nonce only if the independently
  // enrolled current grant, generation, revocation, scope and clock agree.
  // A lost reserve response is NOT permission to sign or resend.
  if(await reserve(proof)!==true)return status('denied');
  if(!live())return status('expired');
  const notice=Object.freeze({kind:'reconnect',scope:r.scope,instance:r.instance,role:r.role,grantId:r.grantId,generation:r.generation,
    nonce:r.nonce,issuedAt:r.issuedAt,expiresAt:r.expiresAt});
  const payload=wakeReconnectPayload(notice),signature=await signNotice(new Uint8Array(payload));
  if(!live()||!await verify(brokerPublicKey,signature,payload)||!live())return status('unavailable');
  // Check the durable reservation AND exact still-current grant again after
  // signing. The receiving client must independently claim its notice and
  // validate revocation; no distributed atomic send is asserted here.
  if(await confirm(proof)!==true||!live())return status('denied');
  try{return status(await deliver(Object.freeze({...notice,signature}))===true?'notice_sent':'delivery_unknown');}
  catch{return status('delivery_unknown');}
 }catch{return status('unavailable');}}
 return Object.freeze({wake});
}
