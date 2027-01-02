// External memory-only owner operator. No network, files, environment
// mutation, secret transfer or key creation at import. The actual operator
// must obtain explicit approval BEFORE calling the one-time protected
// bundle handoff, and send it only to the verified exact protected env.
// The request signing key is NEVER exported.
import {createHash,generateKeyPairSync,sign,randomBytes,createPublicKey,diffieHellman,hkdfSync,createDecipheriv} from 'node:crypto';
import {parseNativeClaimV6,nativeRunnerFinalReviewCommentV6} from './cloud-turso-native-claim-v6.mjs';
import {validatePreTokenEvidenceV6,validateStaticPlanV6,validatePriorRunnerQuotaV6} from './cloud-turso-native-evidence-v6.mjs';
import {validatePriorRunnerOwnerEvidenceV6,validateRunnerFreshnessBindingV6,validateRunnerReceiverV6} from './cloud-turso-runner-freshness-v6.mjs';
const must=x=>{if(x!==true)throw Error('Turso runner-final operator stopped');};
const H=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const bytes=(v,n)=>{must(typeof v==='string'&&v.length<=n*2&&/^[A-Za-z0-9_-]+$/.test(v));const b=Buffer.from(v,'base64url');must(b.length>0&&b.length<=n&&b.toString('base64url')===v);return b;};
const pub=k=>k.export({type:'spki',format:'der'}).toString('base64url');
export function createRunnerFinalOperatorV6({preTokenRaw,staticPlanRaw,claimRaw,claimMainSha,durationMs=900000,clock=Date.now,elapsed=()=>performance.now()}={}){
 const pre=validatePreTokenEvidenceV6(preTokenRaw),plan=validateStaticPlanV6(staticPlanRaw,pre),claim=parseNativeClaimV6(claimRaw);
 must(hex(claimMainSha,40)&&claimMainSha!==claim.sourceSha&&plan.record.sourceSha===claim.sourceSha&&plan.staticPlanDigest===claim.staticPlanDigest&&
  pre.resourcePairDigest===claim.resourcePairDigest&&pre.preTokenEvidenceDigest===claim.preTokenEvidenceDigest&&pre.record.candidates.map(x=>x.name).join(',')==='ytmr-scope-a-270102,ytmr-scope-b-270102'&&
  pos(durationMs)&&durationMs<=900000);
 let signer=generateKeyPairSync('ed25519'),receiver=generateKeyPairSync('x25519');
 const started=clock(),monoStart=elapsed();must(pos(started)&&Number.isFinite(monoStart));
 let high=started,mono=monoStart,bootId=null,pending=null,ended=false,prepared=null,priorReceiptRaw=null,priorReceiptDigest=null;
 const c={version:2,kind:'ytmr-turso-operator-metadata-v6',activationId:randomBytes(32).toString('hex'),purpose:'runner-final',sourceSha:claim.sourceSha,
  claimMainSha,claimDigest:claim.digest,targetRunId:claim.targetRunId,accountDigest:pre.accountDigest,pairDigest:pre.resourcePairDigest,
  baselineInventoryDigest:H(JSON.stringify([...pre.record.before].sort((a,b)=>a.resourceDigest.localeCompare(b.resourceDigest)))),
  candidateIdDigests:pre.record.candidates.map(x=>H(x.id)),creationAckDigests:pre.record.candidates.map(x=>x.creationReceiptDigest),org:'almogmaman12',
  candidateNames:pre.record.candidates.map(x=>x.name),notBefore:started,expiresAt:started+durationMs,requestPublicKey:pub(signer.publicKey),recipientPublicKey:pub(receiver.publicKey)};
 const publicConfig=JSON.stringify(c),configDigest=H(publicConfig);
 function stop(){ended=true;pending=null;prepared=null;priorReceiptRaw=null;priorReceiptDigest=null;signer=null;receiver=null;}
 function current(){const at=clock(),m=elapsed();must(!ended&&pos(at)&&at>=high&&at<c.expiresAt&&Number.isFinite(m)&&m>=mono&&m-monoStart<durationMs);high=at;mono=m;return at;}
 function request(phase,issuedAt,expiresAt){
  must(!!signer&&expiresAt>issuedAt&&expiresAt<=c.expiresAt&&expiresAt-issuedAt<=300000);
  const r={version:2,kind:'ytmr-turso-operator-metadata-request-v6',activationId:c.activationId,purpose:c.purpose,sourceSha:c.sourceSha,claimMainSha:c.claimMainSha,
   claimDigest:c.claimDigest,targetRunId:c.targetRunId,accountDigest:c.accountDigest,pairDigest:c.pairDigest,configDigest,phase,bootId:phase==='challenge'?null:bootId,
   knownCandidateIds:phase==='challenge'?[]:c.candidateIdDigests,creationAckDigests:phase==='challenge'?[]:c.creationAckDigests,priorReceiptDigest:phase==='final'?priorReceiptDigest:null,issuedAt,expiresAt,nonce:randomBytes(32).toString('hex')};
  const requestRaw=JSON.stringify({request:r,signature:sign(null,Buffer.from(JSON.stringify(r)),signer.privateKey).toString('base64url')});
  const a={version:2,kind:'ytmr-turso-operator-metadata-http-admission-v6',activationId:c.activationId,configDigest,requestDigest:H(requestRaw),contentLength:Buffer.byteLength(requestRaw),phase,
   bootId:r.bootId,issuedAt,expiresAt,nonce:r.nonce};
  const admissionBase64=Buffer.from(JSON.stringify({admission:a,signature:sign(null,Buffer.from(JSON.stringify(a)),signer.privateKey).toString('base64url')})).toString('base64url');
  must(Buffer.byteLength(requestRaw)<=2048&&Buffer.from(admissionBase64,'base64url').length<=768);
  return {r,requestRaw,admissionBase64};
 }
 function challenge(){
  try{const at=current();must(!pending&&!bootId&&!prepared);pending=request('challenge',at,Math.min(c.expiresAt,at+30000));
   return Object.freeze({requestRaw:pending.requestRaw,admissionBase64:pending.admissionBase64});}catch{stop();throw Error('Turso runner-final operator stopped');}
 }
 function openPending(sealed,phase){
   const at=current();must(!!pending&&pending.r.phase===phase&&at<pending.r.expiresAt&&exact(sealed,['version','kind','requestDigest','ephemeralKey','salt','iv','ciphertext','tag'])&&sealed.version===2&&
    sealed.kind==='ytmr-turso-operator-metadata-sealed-v6'&&sealed.requestDigest===H(pending.requestRaw));
   const der=bytes(sealed.ephemeralKey,128),ephemeral=createPublicKey({key:der,format:'der',type:'spki'});
   must(ephemeral.asymmetricKeyType==='x25519'&&Buffer.from(ephemeral.export({type:'spki',format:'der'})).equals(der));
   const aad=JSON.stringify(['ytmr-turso-operator-metadata-runner-final-response-v6',c.activationId,c.purpose,c.sourceSha,c.claimMainSha,c.claimDigest,c.targetRunId,sealed.requestDigest,pending.r.bootId,pending.r.nonce,sealed.ephemeralKey]);
   const shared=diffieHellman({privateKey:receiver.privateKey,publicKey:ephemeral}),salt=bytes(sealed.salt,32),iv=bytes(sealed.iv,12),tag=bytes(sealed.tag,16);
   must(salt.length===32&&iv.length===12&&tag.length===16);
   const key=Buffer.from(hkdfSync('sha256',shared,salt,aad,32));let plaintext;
   try{
    const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from(aad));d.setAuthTag(tag);plaintext=Buffer.concat([d.update(bytes(sealed.ciphertext,96*1024)),d.final()]);
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(plaintext),b=JSON.parse(raw);
    must(b.version===2&&b.activationId===c.activationId&&b.sourceSha===c.sourceSha&&b.claimMainSha===c.claimMainSha&&b.claimDigest===c.claimDigest&&b.targetRunId===c.targetRunId&&
     b.requestDigest===sealed.requestDigest&&b.nonce===pending.r.nonce&&hex(b.bootId)&&b.providerPermit===false&&JSON.stringify(b)===raw);
    return {raw,b,at};
   }finally{plaintext?.fill(0);key.fill(0);shared.fill(0);}
 }
 function acceptChallenge(sealed){
  try{
   must(!bootId);const {b}=openPending(sealed,'challenge');
   must(exact(b,['version','kind','activationId','sourceSha','claimMainSha','claimDigest','targetRunId','requestDigest','nonce','bootId','expiresAt','providerPermit'])&&
    b.kind==='ytmr-turso-operator-metadata-challenge-v6'&&b.expiresAt===c.expiresAt);
   bootId=b.bootId;pending=null;return Object.freeze({bootId,providerPermit:false});
  }catch{stop();throw Error('Turso runner-final operator stopped');}
 }
 // Owner-only prior phase; not transferred to the hosted runner. Actual
 // unrounded quota is read before reader tokens are minted, same boot.
 function prior(){
  try{
   const at=current();must(!!bootId&&!pending&&!prepared&&!priorReceiptDigest);
   pending=request('prior',at,Math.min(c.expiresAt,at+30000));
   return Object.freeze({requestRaw:pending.requestRaw,admissionBase64:pending.admissionBase64});
  }catch{stop();throw Error('Turso runner-final operator stopped');}
 }
 function acceptPrior(sealed){
  try{
   must(!!bootId&&!priorReceiptDigest);const {raw,b,at}=openPending(sealed,'prior');
   must(exact(b,['version','kind','activationId','sourceSha','claimMainSha','claimDigest','targetRunId','bootId','requestDigest','nonce','priorReceiptDigest','creationAckDigests','observation','providerPermit'])&&
    b.kind==='ytmr-turso-operator-metadata-receipt-v6'&&b.bootId===bootId&&b.priorReceiptDigest===null&&JSON.stringify(b.creationAckDigests)===JSON.stringify(c.creationAckDigests));
   validatePriorRunnerQuotaV6({pre,observation:b.observation,requestStartedAt:pending.r.issuedAt,receivedAt:at});
   priorReceiptRaw=raw;priorReceiptDigest=H(raw);pending=null;
   return Object.freeze({priorReceiptDigest,observation:b.observation,providerPermit:false});
  }catch{stop();throw Error('Turso runner-final operator stopped');}
 }
 // Returns public hashes and proof binding for native review; retains the
 // one ephemeral receiver key privately until explicitly authorized handoff.
 function prepare({finalRaw,protectionRaw,tokenA,tokenB}={}){
  try{
   const at=current();must(!!bootId&&!pending&&!prepared&&hex(priorReceiptDigest));
   const prior=validatePriorRunnerOwnerEvidenceV6({pre,plan,finalRaw,protectionRaw,tokenA,tokenB,at});
   const expiresAt=Math.min(c.expiresAt,...prior.record.tokens.map(t=>t.tokenExpiresAt));must(expiresAt-at>=10000);
   const m=request('final',at,expiresAt);signer=null; // cannot sign again
   const freshnessRaw=JSON.stringify({version:1,kind:'ytmr-turso-runner-freshness-binding-v6',configRaw:publicConfig,requestRaw:m.requestRaw,admissionBase64:m.admissionBase64,priorReceiptRaw});
   const binding=validateRunnerFreshnessBindingV6({raw:freshnessRaw,pre,plan,prior,claim,at});
   prepared={finalRaw,protectionRaw,freshnessRaw,binding,expiresAt,monoDeadline:mono+expiresAt-at};
   // Native approval receives only the exact hash-bound comment. The
   // signed body/header capability remains private until one-shot bundle.
   return Object.freeze({proofDigest:binding.proofDigest,configDigest:binding.configDigest,requestDigest:binding.requestDigest,admissionDigest:binding.admissionDigest,priorReceiptDigest:binding.priorReceiptDigest,expiresAt,
    nativeReviewComment:nativeRunnerFinalReviewCommentV6({claimRaw,claimMainSha,binding})});
  }catch{stop();throw Error('Turso runner-final operator stopped');}
 }
 // This explicit one-shot method is local preparation, not approval or a
 // transfer mechanism. Caller must have real user authorization before
 // invoking, then deposit ONLY returned bundle in exact protected secret.
 function takeProtectedBundle(expectedProofDigest){
  try{
   const at=current();must(!!prepared&&expectedProofDigest===prepared.binding.proofDigest&&at<prepared.expiresAt&&mono<prepared.monoDeadline&&!!receiver);
   const der=receiver.privateKey.export({type:'pkcs8',format:'der'});
   try{
    const recipientPrivateKey=der.toString('base64url');validateRunnerReceiverV6(prepared.binding,recipientPrivateKey);
    const bundle=JSON.stringify({preTokenRaw,staticPlanRaw,finalRaw:prepared.finalRaw,protectionRaw:prepared.protectionRaw,freshnessRaw:prepared.freshnessRaw,recipientPrivateKey});
    must(Buffer.byteLength(bundle)<=48*1024);stop();return bundle;
   }finally{der.fill(0);}
  }catch{stop();throw Error('Turso runner-final operator stopped');}
 }
 return Object.freeze({publicConfig,challenge,acceptChallenge,prior,acceptPrior,prepare,takeProtectedBundle,stop});
}
