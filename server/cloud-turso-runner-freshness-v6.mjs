// Versioned runner-final proof: an owner's short-lived presigned metadata
// capability only, never a reusable request signer, management token or
// provider grant. No network or production route here. Existing v6 strict
// path is unchanged. A future native review and direct Render TLS transport
// must authenticate the exact digest before using this codec.
import {createHash,createPublicKey,createPrivateKey,verify,diffieHellman,hkdfSync,createDecipheriv} from 'node:crypto';
import {validateFinalEvidenceV6,resourceIdentityV6,validateFreshRunnerQuotaV6,validatePriorRunnerQuotaV6} from './cloud-turso-native-evidence-v6.mjs';
const must=x=>{if(x!==true)throw Error('Turso runner-final metadata proof unconfirmed');};
const H=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const bytes=(v,max)=>{must(typeof v==='string'&&v.length<=max*2&&/^[A-Za-z0-9_-]+$/.test(v));const b=Buffer.from(v,'base64url');must(b.length>0&&b.length<=max&&b.toString('base64url')===v);return b;};
const canonical=(raw,fields,max)=>{must(typeof raw==='string'&&Buffer.byteLength(raw)<=max);const x=JSON.parse(raw);must(exact(x,fields)&&JSON.stringify(Object.fromEntries(fields.map(k=>[k,x[k]])))===raw);return x;};
const pub=(v,type)=>{const b=bytes(v,128),k=createPublicKey({key:b,type:'spki',format:'der'});must(k.asymmetricKeyType===type&&Buffer.from(k.export({type:'spki',format:'der'})).equals(b));return k;};
const receiver=v=>{
 const b=bytes(v,128);try{const k=createPrivateKey({key:b,type:'pkcs8',format:'der'});must(k.asymmetricKeyType==='x25519');return k;}finally{b.fill(0);}
};
const proofFields=['version','kind','configRaw','requestRaw','admissionBase64','priorReceiptRaw'];
const configFields=['version','kind','activationId','purpose','sourceSha','claimMainSha','claimDigest','targetRunId','accountDigest','pairDigest','baselineInventoryDigest','candidateIdDigests','creationAckDigests','org','candidateNames','notBefore','expiresAt','requestPublicKey','recipientPublicKey'];
const requestFields=['version','kind','activationId','purpose','sourceSha','claimMainSha','claimDigest','targetRunId','accountDigest','pairDigest','configDigest','phase','bootId','knownCandidateIds','creationAckDigests','priorReceiptDigest','issuedAt','expiresAt','nonce'];
const headerFields=['version','kind','activationId','configDigest','requestDigest','contentLength','phase','bootId','issuedAt','expiresAt','nonce'];
const names=['ytmr-scope-a-270102','ytmr-scope-b-270102'];
const validatedPriors=new WeakMap(),validatedBindings=new WeakMap();
export const runnerFreshnessProvenanceV6=value=>validatedBindings.get(value)||null;
export const runnerFinalMetadataEndpointV6='https://ytm-r-1.onrender.com/internal/turso-owner-metadata-v6';
export const runnerFinalMetadataAdmissionHeaderV6='x-ytmr-turso-metadata-admission';
// Strict prior owner evidence is validated at its actual issued time;
// this is explicitly historical and not a current quota/floor claim. The
// unchanged strict path still requires freshness at the actual runner time.
export function validatePriorRunnerOwnerEvidenceV6({pre,plan,finalRaw,protectionRaw,tokenA,tokenB,at}){
 must(typeof finalRaw==='string'&&Buffer.byteLength(finalRaw)<=128*1024);
 const raw=JSON.parse(finalRaw);
 must(pos(raw?.issuedAt)&&pos(at)&&raw.issuedAt<=at&&at-raw.issuedAt<300000);
 const prior=validateFinalEvidenceV6({pre,plan,finalRaw,protectionRaw,tokenA,tokenB,at:raw.issuedAt});
 must(prior.record.tokens.every(t=>t.tokenExpiresAt-at>=10000));
 validatedPriors.set(prior,Object.freeze({pre,plan,protectionRaw}));return prior;
}
export function validateRunnerFreshnessBindingV6({raw,pre,plan,prior,claim,at}={}){
 must(validatedPriors.get(prior)?.pre===pre&&validatedPriors.get(prior)?.plan===plan);
 const top=canonical(raw,proofFields,128*1024);
 must(top.version===1&&top.kind==='ytmr-turso-runner-freshness-binding-v6');
 const c=canonical(top.configRaw,configFields,4096),cd=H(top.configRaw);
 const candidateIds=pre.record.candidates.map(x=>H(x.id)),acks=pre.record.candidates.map(x=>x.creationReceiptDigest);
 const baseline=[...pre.record.before].sort((a,b)=>a.resourceDigest.localeCompare(b.resourceDigest));
 must(c.version===2&&c.kind==='ytmr-turso-operator-metadata-v6'&&c.purpose==='runner-final'&&hex(c.activationId)&&c.org==='almogmaman12'&&
  same(c.candidateNames,names)&&same(pre.record.candidates.map(x=>x.name),names)&&c.sourceSha===plan.record.sourceSha&&c.claimMainSha===prior.record.claimMainSha&&
  c.claimDigest===prior.record.claimDigest&&c.claimDigest===claim.digest&&c.targetRunId===claim.targetRunId&&pos(c.targetRunId)&&
  c.accountDigest===pre.accountDigest&&c.pairDigest===pre.resourcePairDigest&&c.baselineInventoryDigest===H(JSON.stringify(baseline))&&
  same(c.candidateIdDigests,candidateIds)&&same(c.creationAckDigests,acks)&&pos(c.notBefore)&&pos(c.expiresAt)&&
  c.notBefore<=at&&at<c.expiresAt&&c.expiresAt-c.notBefore<=15*60*1000);
 // The signed final request must name the digest of the actual same-boot
 // earlier owner-only prior receipt. A prior quota from a separate boot,
 // rounded dashboard or invented observation cannot satisfy this contract.
 const pr=canonical(top.priorReceiptRaw,['version','kind','activationId','sourceSha','claimMainSha','claimDigest','targetRunId','bootId','requestDigest','nonce','priorReceiptDigest','creationAckDigests','observation','providerPermit'],96*1024);
 const prd=H(top.priorReceiptRaw);
 must(pr.version===2&&pr.kind==='ytmr-turso-operator-metadata-receipt-v6'&&pr.activationId===c.activationId&&pr.sourceSha===c.sourceSha&&
  pr.claimMainSha===c.claimMainSha&&pr.claimDigest===c.claimDigest&&pr.targetRunId===c.targetRunId&&hex(pr.bootId)&&hex(pr.requestDigest)&&hex(pr.nonce)&&
  pr.priorReceiptDigest===null&&same(pr.creationAckDigests,acks)&&pr.providerPermit===false);
 validatePriorRunnerQuotaV6({pre,observation:pr.observation,requestStartedAt:pr.observation.observedAt,receivedAt:prior.record.issuedAt});
 must(pr.observation.completedAt<Math.min(...prior.record.tokens.map(t=>t.tokenIssuedAt))&&
  same(pr.observation.quota,prior.record.quota)&&same(pr.observation.inventory,prior.record.after)&&
  pr.observation.inventoryReceiptDigest===prior.record.inventoryReceiptDigest&&pr.observation.groupReceiptDigest===prior.record.groupReceiptDigest);
 const key=pub(c.requestPublicKey,'ed25519');pub(c.recipientPublicKey,'x25519');
 const rb=canonical(top.requestRaw,['request','signature'],2048),r=rb.request;
 must(exact(r,requestFields)&&JSON.stringify(Object.fromEntries(requestFields.map(k=>[k,r[k]])))===JSON.stringify(r)&&
  r.version===2&&r.kind==='ytmr-turso-operator-metadata-request-v6'&&r.activationId===c.activationId&&r.purpose===c.purpose&&
  r.sourceSha===c.sourceSha&&r.claimMainSha===c.claimMainSha&&r.claimDigest===c.claimDigest&&r.targetRunId===c.targetRunId&&
  r.accountDigest===c.accountDigest&&r.pairDigest===c.pairDigest&&r.configDigest===cd&&r.phase==='final'&&r.bootId===pr.bootId&&r.priorReceiptDigest===prd&&r.nonce!==pr.nonce&&
  same(r.knownCandidateIds,candidateIds)&&same(r.creationAckDigests,acks)&&pos(r.issuedAt)&&r.issuedAt>=c.notBefore&&r.issuedAt<=at&&r.issuedAt>=Math.max(...prior.record.tokens.map(t=>t.tokenIssuedAt))&&
  Math.abs(prior.record.issuedAt-r.issuedAt)<=60000&&pos(r.expiresAt)&&r.expiresAt<=c.expiresAt&&r.expiresAt-r.issuedAt<=300000&&r.expiresAt===Math.min(c.expiresAt,...prior.record.tokens.map(t=>t.tokenExpiresAt))&&
  r.expiresAt-at>=10000&&hex(r.nonce));
 const rs=bytes(rb.signature,64);must(rs.length===64&&verify(null,Buffer.from(JSON.stringify(r)),key,rs));
 const adRaw=new TextDecoder('utf-8',{fatal:true}).decode(bytes(top.admissionBase64,768));
 const ab=canonical(adRaw,['admission','signature'],768),a=ab.admission,rd=H(top.requestRaw);
 must(exact(a,headerFields)&&JSON.stringify(Object.fromEntries(headerFields.map(k=>[k,a[k]])))===JSON.stringify(a)&&a.version===2&&
  a.kind==='ytmr-turso-operator-metadata-http-admission-v6'&&a.activationId===c.activationId&&a.configDigest===cd&&a.requestDigest===rd&&
  a.contentLength===Buffer.byteLength(top.requestRaw)&&a.phase===r.phase&&a.bootId===r.bootId&&a.issuedAt===r.issuedAt&&a.expiresAt===r.expiresAt&&a.nonce===r.nonce);
 const as=bytes(ab.signature,64);must(as.length===64&&verify(null,Buffer.from(JSON.stringify(a)),key,as));
 // Bind these hashes in the exact native owner approval, not raw signature,
 // receiver private key, provider token, or a reusably signing credential.
 const value=Object.freeze({config:Object.freeze(c),request:Object.freeze(r),requestRaw:top.requestRaw,admissionBase64:top.admissionBase64,proofDigest:H(raw),configDigest:cd,
  requestDigest:rd,admissionDigest:H(adRaw),priorReceiptDigest:prd,bootId:r.bootId,nonce:r.nonce,expiresAt:r.expiresAt});
 for(const a of [c.candidateIdDigests,c.creationAckDigests,c.candidateNames,r.knownCandidateIds,r.creationAckDigests])Object.freeze(a);
 validatedBindings.set(value,Object.freeze({prior,pre,plan,protectionRaw:validatedPriors.get(prior).protectionRaw}));return value;
}
export function validateRunnerReceiverV6(binding,privateKey){
 must(!!validatedBindings.get(binding));
 const k=receiver(privateKey),p=Buffer.from(createPublicKey(k).export({type:'spki',format:'der'})).toString('base64url');
 must(p===binding.config.recipientPublicKey);return k;
}
// Only the exact direct Render TLS response may be given to this codec by
// a future native-provenance transport. AEAD authenticates the complete
// immutable request binding, not the remote server identity by itself.
export function openRunnerFinalMetadataV6({binding,recipientPrivateKey,sealed,pre,prior,requestStartedAt,receivedAt}={}){
 must(validatedBindings.get(binding)?.prior===prior&&validatedBindings.get(binding)?.pre===pre);
 must(pos(requestStartedAt)&&pos(receivedAt)&&requestStartedAt<=receivedAt&&receivedAt-requestStartedAt<=20000&&receivedAt<binding.expiresAt);
 must(exact(sealed,['version','kind','requestDigest','ephemeralKey','salt','iv','ciphertext','tag'])&&sealed.version===2&&
  sealed.kind==='ytmr-turso-operator-metadata-sealed-v6'&&sealed.requestDigest===binding.requestDigest);
 const k=validateRunnerReceiverV6(binding,recipientPrivateKey),ephemeral=pub(sealed.ephemeralKey,'x25519');
 const salt=bytes(sealed.salt,32),iv=bytes(sealed.iv,12),tag=bytes(sealed.tag,16),ciphertext=bytes(sealed.ciphertext,96*1024);
 must(salt.length===32&&iv.length===12&&tag.length===16);
 const c=binding.config,r=binding.request;
 const aad=JSON.stringify(['ytmr-turso-operator-metadata-runner-final-response-v6',c.activationId,c.purpose,c.sourceSha,c.claimMainSha,c.claimDigest,c.targetRunId,binding.requestDigest,r.bootId,r.nonce,sealed.ephemeralKey]);
 const shared=diffieHellman({privateKey:k,publicKey:ephemeral}),key=Buffer.from(hkdfSync('sha256',shared,salt,aad,32));
 let plaintext;
 try{
  const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from(aad));d.setAuthTag(tag);plaintext=Buffer.concat([d.update(ciphertext),d.final()]);
  must(plaintext.length<=96*1024);
  const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plaintext));
  must(exact(x,['version','kind','activationId','sourceSha','claimMainSha','claimDigest','targetRunId','bootId','requestDigest','nonce','priorReceiptDigest','creationAckDigests','observation','providerPermit'])&&
   x.version===2&&x.kind==='ytmr-turso-operator-metadata-receipt-v6'&&x.activationId===c.activationId&&x.sourceSha===c.sourceSha&&
   x.claimMainSha===c.claimMainSha&&x.claimDigest===c.claimDigest&&x.targetRunId===c.targetRunId&&x.bootId===r.bootId&&
   x.requestDigest===binding.requestDigest&&x.nonce===r.nonce&&x.priorReceiptDigest===binding.priorReceiptDigest&&same(x.creationAckDigests,c.creationAckDigests)&&x.providerPermit===false);
  const fresh=validateFreshRunnerQuotaV6({pre,prior,observation:x.observation,requestStartedAt,receivedAt});
  return Object.freeze({receiptDigest:H(plaintext),observedAt:fresh.observedAt,validUntil:Math.min(fresh.validUntil,binding.expiresAt,...prior.record.tokens.map(t=>t.tokenExpiresAt)),providerPermit:false});
 }finally{plaintext?.fill(0);shared.fill(0);key.fill(0);}
}
