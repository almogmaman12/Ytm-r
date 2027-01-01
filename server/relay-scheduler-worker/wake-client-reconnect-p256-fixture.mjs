// Isolated client-side cryptographic seam; never connects or dispatches.
const DOMAIN='YTM_WAKE_RECONNECT_P256_V1';
const HEX=/^[a-f0-9]{32}$/,PUB=/^04[a-f0-9]{128}$/,SIG=/^[a-f0-9]{128}$/;
const fields=(v,f)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===f.length&&f.every(k=>Object.hasOwn(v,k));
const time=x=>Number.isSafeInteger(x)&&x>=0;
const bytes=h=>Uint8Array.from(h.match(/../g),b=>parseInt(b,16));
export function wakeReconnectPayload(n){return new TextEncoder().encode(JSON.stringify([DOMAIN,n.kind,n.scope,n.instance,n.role,n.grantId,n.generation,n.nonce,n.issuedAt,n.expiresAt]));}
export async function acceptSignedWakeReconnect(notice,enrollment,claim,clock=Date.now){try{
 if(typeof claim!=='function'||!fields(enrollment,['scope','instance','role','grantId','generation','issuedAt','expiresAt','publicKey'])||!fields(notice,['kind','scope','instance','role','grantId','generation','nonce','issuedAt','expiresAt','signature']))return false;
 const e={...enrollment},n={...notice}; // snapshot before await
 if(['scope','instance','grantId'].some(k=>typeof e[k]!=='string'||!HEX.test(e[k])||n[k]!==e[k])||e.role!=='agent'||n.role!==e.role||n.kind!=='reconnect'||!Number.isSafeInteger(e.generation)||e.generation<=0||n.generation!==e.generation||typeof e.publicKey!=='string'||!PUB.test(e.publicKey)||typeof n.nonce!=='string'||!HEX.test(n.nonce)||typeof n.signature!=='string'||!SIG.test(n.signature)||!time(e.issuedAt)||!time(e.expiresAt)||!time(n.issuedAt)||!time(n.expiresAt)||e.expiresAt-e.issuedAt<=0||e.expiresAt-e.issuedAt>86400000||n.expiresAt-n.issuedAt<=0||n.expiresAt-n.issuedAt>120000||n.issuedAt<e.issuedAt||n.expiresAt>e.expiresAt)return false;
 const live=()=>{const at=clock();return time(at)&&at>=n.issuedAt&&at<n.expiresAt;};if(!live())return false;
 const key=await crypto.subtle.importKey('raw',bytes(e.publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,bytes(n.signature),wakeReconnectPayload(n))||!live())return false;
 // Caller MUST atomically confirm current pinned enrollment/revocation,
 // expiry, trusted clock high-water and durable nonce; no default store.
 if(await claim(Object.freeze({scope:e.scope,instance:e.instance,role:e.role,grantId:e.grantId,generation:e.generation,publicKey:e.publicKey,grantIssuedAt:e.issuedAt,grantExpiresAt:e.expiresAt,nonce:n.nonce,issuedAt:n.issuedAt,expiresAt:n.expiresAt}))!==true)return false;
 return live();
}catch{return false;}}
