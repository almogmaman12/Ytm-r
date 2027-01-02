'use strict';
// Staged closed typed named layout CAS. Existing legacy receipt intent is
// reused, not replaced. Signed accepted predecessor must be independently
// obtained by a qualified host; no signer or production configuration here.
const c=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {cleanLayout,LEGACY_LAYOUT_VERSION_MAX}=require('./phone-layout');
const {validLayoutIntent}=require('./cloud-native-layout-receipt');
const {isDurableRequestIdentity}=require('./cloud-native-request-identity');
const fail=()=>Error('Independent layout CAS unconfirmed');
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const max=BigInt(LEGACY_LAYOUT_VERSION_MAX);
const pinFields=['provider','namespace','generation','authorityDigest','resourceDigest','epoch','revision','index','headDigest','digest'];
const baseFields=['version','kind','scope','operationId','pin','acceptedAt','expectedVersion','expectedDigest','expectedLease','expectedRaw'];
function pinOf(p){
 if(!exact(p,pinFields)||!['Neon','Supabase','Cloudflare D1','Turso'].includes(p.provider)||!pinFields.filter(k=>!['provider','epoch','revision','index'].includes(k)).every(k=>hex(p[k]))||
 !['epoch','revision','index'].every(k=>dec(p[k]))||p.epoch==='0'||p.index==='0')throw fail();
 return Object.freeze(Object.fromEntries(pinFields.map(k=>[k,p[k]])));
}
function intentOf(value){
 if(!validLayoutIntent(value))throw fail();
 return {version:1,operationId:value.operationId,at:value.at,expectedVersion:value.expectedVersion,expectedDigest:value.expectedDigest,expectedLease:value.expectedLease,layout:cleanLayout(value.layout)};
}
function baseOf(scope,intent,base){
 const i=intentOf(intent);
 if(!hex(scope)||!exact(base,baseFields)||base.version!==1||base.kind!=='independent-native-layout-base-v1'||base.scope!==scope||base.operationId!==i.operationId||
  !Number.isSafeInteger(base.acceptedAt)||base.acceptedAt<=0||base.acceptedAt>253402300733999||i.at>base.acceptedAt+30000||
  ['expectedVersion','expectedDigest','expectedLease'].some(k=>base[k]!==i[k]))throw fail();
 const p=pinOf(base.pin);
 if(i.expectedVersion===null){if(base.expectedRaw!==null)throw fail();}
 else{
  if(typeof base.expectedRaw!=='string'||Buffer.byteLength(base.expectedRaw)>65536||sha(canonicalJson(base.expectedRaw))!==i.expectedDigest||
   canonicalJson(JSON.stringify(cleanLayout(JSON.parse(base.expectedRaw))))!==canonicalJson(base.expectedRaw)||BigInt(i.expectedVersion)>=max)throw fail();
 }
 const applied=String(i.expectedVersion===null?BigInt(base.acceptedAt):BigInt(base.acceptedAt)>BigInt(i.expectedVersion)+1n?BigInt(base.acceptedAt):BigInt(i.expectedVersion)+1n);
 if(BigInt(applied)>max)throw fail();
 return {base:Object.freeze({...base,pin:p}),applied,leaseUntil:new Date(base.acceptedAt+6000).toISOString().replace(/Z$/,'000Z'),layout:i.layout,intent:i};
}
function proofParts(scope,intent,base,proof){
 const i=intentOf(intent),x=baseOf(scope,i,base);
 if(!exact(proof,['body','signature'])||typeof proof.body!=='string'||Buffer.byteLength(proof.body)>100000||typeof proof.signature!=='string')throw fail();
 const sig=Buffer.from(proof.signature,'base64url');if(sig.length!==64||sig.toString('base64url')!==proof.signature)throw fail();
 const parsed=JSON.parse(proof.body),r=parsed?.challenge;
 if(!exact(parsed,['challenge','base'])||JSON.stringify(parsed)!==proof.body||!same(parsed.base,x.base)||
 !exact(r,['version','kind','scope','operationId','intentDigest','nonce','issuedAt','expiresAt'])||r.version!==1||r.kind!=='ytmr-independent-layout-base-request-v1'||r.scope!==scope||r.operationId!==i.operationId||
 r.intentDigest!==sha(JSON.stringify(i))||!hex(r.nonce)||![r.issuedAt,r.expiresAt].every(Number.isSafeInteger)||r.issuedAt<=0||r.expiresAt!==r.issuedAt+15000||
 x.base.acceptedAt<r.issuedAt||x.base.acceptedAt>=r.expiresAt)throw fail();
 return {sig,parsed,x};
}
const verifiers=new WeakSet();
function createIndependentLayoutBaseVerifier({verificationKey,verificationKeyDigest,readBaseProof,clock=Date.now}={}){
 let k;try{k=c.createPublicKey(verificationKey);}catch{throw fail();}
 if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==verificationKey||sha(k.export({type:'spki',format:'der'}))!==verificationKeyDigest||
 typeof readBaseProof!=='function'||typeof clock!=='function')throw fail();
 async function read(scope,input){
  const intent=intentOf(input),now=clock(),challenge=Object.freeze({version:1,kind:'ytmr-independent-layout-base-request-v1',scope,operationId:intent.operationId,
   intentDigest:sha(JSON.stringify(intent)),nonce:c.randomBytes(32).toString('hex'),issuedAt:now,expiresAt:now+15000});
  let timer;
  try{
   const proof=await Promise.race([Promise.resolve().then(()=>readBaseProof(challenge)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);
   const at=clock();if(!Number.isSafeInteger(now)||!Number.isSafeInteger(at)||at<now||at>=challenge.expiresAt||!exact(proof,['body','signature'])||typeof proof.body!=='string'||Buffer.byteLength(proof.body)>100000||typeof proof.signature!=='string')throw fail();
   const sig=Buffer.from(proof.signature,'base64url');if(sig.length!==64||sig.toString('base64url')!==proof.signature||!c.verify(null,Buffer.from(proof.body),k,sig))throw fail();
   const parsed=JSON.parse(proof.body);if(!exact(parsed,['challenge','base'])||!same(parsed.challenge,challenge)||JSON.stringify(parsed)!==proof.body)throw fail();
   const x=baseOf(scope,intent,parsed.base);
   // The original accepted time is fixed by signed base, not refreshed on a
   // retry. A first admission must fit the short deterministic edit lease.
   if(x.base.acceptedAt<challenge.issuedAt||x.base.acceptedAt>at||at>=x.base.acceptedAt+6000)throw fail();
   const saved=Object.freeze({body:proof.body,signature:proof.signature});
   verifyRetained(scope,intent,x.base,saved);
   return Object.freeze({base:x.base,proof:saved});
  }finally{clearTimeout(timer);}
 }
 function verifyRetained(scope,intent,base,proof){const {sig}=proofParts(scope,intent,base,proof);if(!c.verify(null,Buffer.from(proof.body),k,sig))throw fail();return true;}
 const api=Object.freeze({read,verifyRetained,productionEligible:false});verifiers.add(api);return api;
}
function namedArgs(scope,intent,base,baseProof){const {x}=proofParts(scope,intent,base,baseProof);return Object.freeze([scope,x.layout,x.intent.expectedVersion,Object.freeze({intent:x.intent,base:x.base,baseProof:Object.freeze({...baseProof})})]);}
function checkNamedLayoutEffect(scope,input,expected,typed){
 if(!exact(typed,['intent','base','baseProof']))throw fail();
 const {x}=proofParts(scope,typed.intent,typed.base,typed.baseProof);
 if(!same(cleanLayout(input),x.layout)||!same(input,x.layout)||expected!==x.intent.expectedVersion)throw fail();
 return x;
}
const pending=()=>Object.freeze({status:'pending',applicationAck:false,productionEligible:false});
function createOwnerIndependentLayoutRoute({requestIdentity,baseVerifier,runPrepared,verifyFleet,verifyCurrentBase}={}){
 if(!isDurableRequestIdentity(requestIdentity)||typeof requestIdentity.readPrepared!=='function'||typeof requestIdentity.prepareAbsent!=='function'||
 !verifiers.has(baseVerifier)||![runPrepared,verifyFleet,verifyCurrentBase].every(f=>typeof f==='function'))throw fail();
 async function save({roomScope,intent,stillOwner}={}){
  try{
   const original=intentOf(intent),check=async()=>typeof stillOwner==='function'&&await stillOwner()===true&&await verifyFleet()===true&&await stillOwner()===true;
   if(!hex(roomScope)||!await check())return pending();
   const retained=await requestIdentity.readPrepared({scope:roomScope,requestId:original.operationId,validateRetained:async({effects})=>{
    if(effects.length!==1||effects[0].name!=='saveLayoutIfCurrent'||!Array.isArray(effects[0].args)||effects[0].args.length!==4)return false;
    const [scope,layout,expected,typed]=effects[0].args;
    try{return scope===roomScope&&same(typed.intent,original)&&!!checkNamedLayoutEffect(scope,layout,expected,typed)&&baseVerifier.verifyRetained(scope,typed.intent,typed.base,typed.baseProof)&&await check();}catch{return false;}
   }});
   if(!await check())return pending();
   let plan,args;
   if(retained.status==='present'){plan=retained.plan;args=retained.effects[0].args;}
   else if(retained.status==='absent'){
    const {base,proof}=await baseVerifier.read(roomScope,original);
    if(!await check()||await verifyCurrentBase(base.pin)!==true||!await check())return pending();
    args=namedArgs(roomScope,original,base,proof);
    plan=await requestIdentity.prepareAbsent(retained,[{name:'saveLayoutIfCurrent',args}]);
   }else return pending();
   if(!await check())return pending();
   const result=await runPrepared(plan,async services=>{
    if(!await check()||typeof services?.phoneLayout?.saveIndependentLayout!=='function')throw fail();
    // Existing authenticated journal retry may resolve the original terminal
    // slot; do not require the old base still be current or re-read it.
    return services.phoneLayout.saveIndependentLayout(...args,check);
   });
   if(!await check()||result?.status!=='verified'||result.applicationAck!==false)return pending();
   return Object.freeze({status:'verified',operationId:original.operationId,applicationAck:false,productionEligible:false});
  }catch{return pending();}
 }
 return Object.freeze({save,productionEligible:false});
}
module.exports={isIndependentLayoutBaseVerifier:v=>verifiers.has(v),createIndependentLayoutBaseVerifier,createOwnerIndependentLayoutRoute,namedArgs,checkNamedLayoutEffect};
