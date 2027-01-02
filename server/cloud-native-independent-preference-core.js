'use strict';
// Pure typed preference CAS/independent signed predecessor verification.
// Named operations can import this leaf without importing host/runtime code.
const c=require('node:crypto'),{canonicalJson}=require('./cloud-portable'),{preferenceDocument}=require('./cloud-preference-document');
const {validWarningIntent,validNotificationIntent}=require('./cloud-native-preference-toggle-intent');
const fail=()=>Error('Independent preference CAS unconfirmed'),sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pinFields=['provider','namespace','generation','authorityDigest','resourceDigest','epoch','revision','index','headDigest','digest'];
const baseFields=['version','kind','scope','operationId','pin','acceptedAt','expectedDigest','expectedRevision','expectedEnabled','expectedRaw'];
function pinOf(p){
 if(!exact(p,pinFields)||!['Neon','Supabase','Cloudflare D1','Turso'].includes(p.provider)||!pinFields.filter(k=>!['provider','epoch','revision','index'].includes(k)).every(k=>hex(p[k]))||
 !['epoch','revision','index'].every(k=>dec(p[k]))||p.epoch==='0'||p.index==='0')throw fail();
 return Object.freeze(Object.fromEntries(pinFields.map(k=>[k,p[k]])));
}
function intentOf(i){
 if(!validWarningIntent(i)&&!validNotificationIntent(i))throw fail();
 return Object.freeze({version:1,operationId:i.operationId,at:i.at,category:i.category,enabled:i.enabled,expectedDigest:i.expectedDigest,expectedRevision:i.expectedRevision,expectedEnabled:i.expectedEnabled});
}
function canonicalObject(m){return canonicalJson('{'+[...m].map(([k,v])=>JSON.stringify(k)+':'+v).join(',')+'}');}
function toggleEffect(raw,i){
 const doc=preferenceDocument(raw),notification=validNotificationIntent(i);
 if(((notification?doc.fields:doc.cloud).get(i.category)!=='false')!==i.expectedEnabled)throw fail();
 if(raw===null){doc.fields.set('push','false');doc.fields.set('documents','true');doc.fields.set('calendar','true');doc.fields.set('readAt','0');}
 if(notification)doc.fields.set(i.category,JSON.stringify(i.enabled));
 else {doc.cloud.set(i.category,JSON.stringify(i.enabled));doc.fields.set('cloud',canonicalObject(doc.cloud));}
 const value=canonicalObject(doc.fields),next=preferenceDocument(value),read=next.fields.has('readAt')?JSON.parse(next.fields.get('readAt')):0;
 if(Buffer.byteLength(value)>65536||!Number.isSafeInteger(read)||read<0||read>253402300739999||(notification?next.fields:next.cloud).get(i.category)!==JSON.stringify(i.enabled))throw fail();
 return value;
}
function baseOf(scope,intent,base){
 const i=intentOf(intent);
 if(!hex(scope)||!exact(base,baseFields)||base.version!==1||base.kind!=='independent-native-preference-base-v1'||base.scope!==scope||base.operationId!==i.operationId||
 !clock(base.acceptedAt)||i.at>base.acceptedAt+30000||['expectedDigest','expectedRevision','expectedEnabled'].some(k=>i[k]!==base[k]))throw fail();
 const p=pinOf(base.pin);
 if(p.revision!==i.expectedRevision||BigInt(p.revision)>=9223372036854775807n||
   base.expectedRaw!==null&&(typeof base.expectedRaw!=='string'||Buffer.byteLength(base.expectedRaw)>65536)||
   sha(base.expectedRaw===null?'absent':canonicalJson(base.expectedRaw))!==i.expectedDigest)throw fail();
 return {base:Object.freeze({...base,pin:p}),intent:i,effect:toggleEffect(base.expectedRaw,i)};
}
function proofParts(scope,intent,base,proof){
 const i=intentOf(intent),x=baseOf(scope,i,base);
 if(!exact(proof,['body','signature'])||typeof proof.body!=='string'||Buffer.byteLength(proof.body)>100000||typeof proof.signature!=='string')throw fail();
 const sig=Buffer.from(proof.signature,'base64url');if(sig.length!==64||sig.toString('base64url')!==proof.signature)throw fail();
 const parsed=JSON.parse(proof.body),r=parsed?.challenge;
 if(!exact(parsed,['challenge','base'])||JSON.stringify(parsed)!==proof.body||!same(parsed.base,x.base)||
 !exact(r,['version','kind','scope','operationId','intentDigest','nonce','issuedAt','expiresAt'])||r.version!==1||r.kind!=='ytmr-independent-preference-base-request-v1'||r.scope!==scope||r.operationId!==i.operationId||
 r.intentDigest!==sha(JSON.stringify(i))||!hex(r.nonce)||!clock(r.issuedAt)||!clock(r.expiresAt)||r.expiresAt!==r.issuedAt+15000||x.base.acceptedAt<r.issuedAt||x.base.acceptedAt>=r.expiresAt)throw fail();
 return {sig,parsed,x};
}
const verifiers=new WeakSet();
function createIndependentPreferenceBaseVerifier({verificationKey,verificationKeyDigest,readBaseProof,now=Date.now}={}){
 let k;try{k=c.createPublicKey(verificationKey);}catch{throw fail();}
 if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==verificationKey||sha(k.export({type:'spki',format:'der'}))!==verificationKeyDigest||typeof readBaseProof!=='function'||typeof now!=='function')throw fail();
 let high=0,closed=false;
 function time(){const at=now();if(closed||!clock(at)||at<high){closed=true;throw fail();}high=at;return at;}
 function verifyRetained(scope,intent,base,proof){const {sig}=proofParts(scope,intent,base,proof);if(!c.verify(null,Buffer.from(proof.body),k,sig))throw fail();return true;}
 async function read(scope,input){
  const i=intentOf(input),at=time(),challenge=Object.freeze({version:1,kind:'ytmr-independent-preference-base-request-v1',scope,operationId:i.operationId,intentDigest:sha(JSON.stringify(i)),nonce:c.randomBytes(32).toString('hex'),issuedAt:at,expiresAt:at+15000});
  let timer;try{
   const proof=structuredClone(await Promise.race([Promise.resolve().then(()=>readBaseProof(challenge)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]));
   const observed=time();
   if(observed>=challenge.expiresAt||!exact(proof,['body','signature'])||typeof proof.body!=='string'||Buffer.byteLength(proof.body)>100000)throw fail();
   const parsed=JSON.parse(proof.body);if(!same(parsed?.challenge,challenge)||parsed?.base?.acceptedAt>observed)throw fail();
   if(verifyRetained(scope,i,parsed.base,proof)!==true)throw fail();
   return Object.freeze({base:baseOf(scope,i,parsed.base).base,proof:Object.freeze({...proof})});
  }finally{clearTimeout(timer);}
 }
 const api=Object.freeze({read,verifyRetained,verificationKeyDigest,productionEligible:false});verifiers.add(api);return api;
}
function namedArgs(scope,intent,base,baseProof){
 const {x}=proofParts(scope,intent,base,baseProof);
 return Object.freeze([Object.freeze({scope,data:x.effect}),false,Object.freeze({intent:x.intent,base:x.base,baseProof:Object.freeze({...baseProof})})]);
}
function checkNamedPreferenceEffect(value,markReadOnly,typed){
 if(!exact(value,['scope','data'])||markReadOnly!==false||!exact(typed,['intent','base','baseProof']))throw fail();
 const {x}=proofParts(value.scope,typed.intent,typed.base,typed.baseProof);
 if(value.data!==x.effect)throw fail();return x;
}
module.exports={normalizeIndependentPreferenceIntent:intentOf,createIndependentPreferenceBaseVerifier,isIndependentPreferenceBaseVerifier:v=>verifiers.has(v),namedArgs,checkNamedPreferenceEffect};
