// Native Web Push: encrypted category-only payload; legacy subscriptions use an empty body.
const crypto = require('node:crypto');
const b64 = x => Buffer.from(x).toString('base64url');
function makeKeys() {
  if (process.env.VAPID_PRIVATE_JWK) {
    const privateKey = crypto.createPrivateKey({ key: JSON.parse(process.env.VAPID_PRIVATE_JWK), format: 'jwk' });
    return { privateKey, publicKey: crypto.createPublicKey(privateKey) };
  }
  return crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
}
let keys=makeKeys();
function publicKey(){
  const pub=keys.publicKey.export({format:'jwk'});
  return b64(Buffer.concat([Buffer.from([4]),Buffer.from(pub.x,'base64url'),Buffer.from(pub.y,'base64url')]));
}
async function initPersistent(cloud){
  if(!cloud||process.env.VAPID_PRIVATE_JWK)return;
  const jwk=await cloud.vapid(keys.privateKey.export({format:'jwk'}));
  const privateKey=crypto.createPrivateKey({key:jwk,format:'jwk'});
  if(privateKey.asymmetricKeyType!=='ec'||privateKey.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw Error('Invalid persistent notification key');
  keys={privateKey,publicKey:crypto.createPublicKey(privateKey)};
}
function endpoint(value) {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash || u.search) return null;
    if (u.hostname === 'fcm.googleapis.com' && /^\/fcm\/send\/[A-Za-z0-9_:-]+$/.test(u.pathname)) return u;
    if (u.hostname === 'updates.push.services.mozilla.com' && /^\/wpush\/v[12]\/[A-Za-z0-9_-]+$/.test(u.pathname)) return u;
    if (u.hostname === 'web.push.apple.com' && /^\/[A-Za-z0-9_./-]+$/.test(u.pathname)) return u;
  } catch {}
  return null;
}
// RFC 8291: one aes128gcm record with a category and no personal content.
function subscriptionKeys(value){
  if(!value||typeof value.p256dh!=='string'||typeof value.auth!=='string'||!/^[A-Za-z0-9_-]{87}$/.test(value.p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(value.auth))return null;
  try{
    const p=Buffer.from(value.p256dh,'base64url'),a=Buffer.from(value.auth,'base64url');
    if(p.length!==65||p[0]!==4||a.length!==16||b64(p)!==value.p256dh||b64(a)!==value.auth)return null;
    crypto.ECDH.convertKey(p,'prime256v1',undefined,undefined,'uncompressed');
    return {p256dh:value.p256dh,auth:value.auth};
  }catch{return null;}
}
function encryptCategory(value,category){
  const k=subscriptionKeys(value);
  if(!k||!['calendar','documents','system','test'].includes(category))return null;
  const receiver=Buffer.from(k.p256dh,'base64url'),auth=Buffer.from(k.auth,'base64url');
  const sender=crypto.createECDH('prime256v1');sender.generateKeys();
  const pub=sender.getPublicKey(),secret=sender.computeSecret(receiver),salt=crypto.randomBytes(16);
  const derive=(input,s,info,n)=>Buffer.from(crypto.hkdfSync('sha256',input,s,info,n));
  const ikm=derive(secret,auth,Buffer.concat([Buffer.from('WebPush: info\0'),receiver,pub]),32);
  const cek=derive(ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16),nonce=derive(ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12);
  const cipher=crypto.createCipheriv('aes-128-gcm',cek,nonce);
  const record=Buffer.concat([cipher.update(Buffer.concat([Buffer.from(JSON.stringify({category})),Buffer.from([2])])),cipher.final(),cipher.getAuthTag()]);
  const header=Buffer.alloc(21);salt.copy(header);header.writeUInt32BE(4096,16);header[20]=pub.length;
  return Buffer.concat([header,pub,record]);
}
async function sendPush(value,subscription,category) {
  const u = endpoint(value);
  if (!u) return 410;
  const head = b64(JSON.stringify({ typ:'JWT', alg:'ES256' }));
  const body = b64(JSON.stringify({ aud:u.origin, exp: Math.floor(Date.now()/1000)+3600, sub: process.env.VAPID_SUBJECT || 'mailto:admin@example.com' }));
  const msg = head + '.' + body;
  const sig = crypto.sign('sha256', Buffer.from(msg), { key:keys.privateKey, dsaEncoding:'ieee-p1363' }).toString('base64url');
  const payload=encryptCategory(subscription,category);
  const response = await fetch(u, { method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{ Authorization:'vapid t='+msg+'.'+sig+', k='+publicKey(), TTL:'60', Urgency:'normal', 'Content-Length':String(payload?.length||0),...(payload?{'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream'}:{}) },...(payload?{body:payload}:{}) });
  return response.status;
}
module.exports = { get publicKey(){return publicKey();}, endpoint, sendPush, initPersistent, subscriptionKeys, encryptCategory };
if (require.main === module) console.log(JSON.stringify(crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'})));
