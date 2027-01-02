// Source-only v2 independent remote deadline contract. No production signer
// or qualified clock/deadline policy is supplied. Never use this as an ACK.
import {createHash,verify} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const fail=()=>Error('Remote admission deadline unconfirmed');
const fields=['version','kind','grantSubjectDigest','appendSubjectDigest','acceptedAt','cutoffAt','issuedAt','expiresAt','uncertaintyMs','commitMarginMs'];
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const time=x=>Number.isSafeInteger(x)&&x>0;
export const DEADLINE_POLICY=Object.freeze({leaseMs:6000,uncertaintyMs:1000,commitMarginMs:1000});
export function verifyAdmissionDeadline(proof,key,grant,append,{at=null}={}){
 if(!hex(grant)||!hex(append)||!exact(proof,['body','signature'])||typeof proof.body!=='string'||Buffer.byteLength(proof.body)>4096||typeof proof.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(proof.signature))throw fail();
 const d=JSON.parse(proof.body),sig=Buffer.from(proof.signature,'base64url');
 if(!exact(d,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,d[k]])))!==proof.body||d.version!==2||d.kind!=='native-app-remote-admission-deadline-v2'||d.grantSubjectDigest!==grant||d.appendSubjectDigest!==append||
  ![d.acceptedAt,d.cutoffAt,d.issuedAt,d.expiresAt].every(time)||d.cutoffAt!==d.acceptedAt+DEADLINE_POLICY.leaseMs||d.issuedAt<d.acceptedAt||d.expiresAt<=d.issuedAt||d.expiresAt>d.cutoffAt||
  d.uncertaintyMs!==DEADLINE_POLICY.uncertaintyMs||d.commitMarginMs!==DEADLINE_POLICY.commitMarginMs||sig.length!==64||sig.toString('base64url')!==proof.signature||!verify(null,Buffer.from(proof.body),key,sig))throw fail();
 const deadline=Math.min(d.expiresAt,d.cutoffAt)-d.uncertaintyMs-d.commitMarginMs;
 if(at!==null&&(!time(at)||at<d.issuedAt||at>=deadline))throw fail();
 return Object.freeze({deadline,issuedAt:d.issuedAt,cutoffAt:d.cutoffAt,proofDigest:hash(proof.body)});
}
// Versioned remote admission clock sampled before and after the *actual*
// synchronous insert and before transaction return. A thrown exception must
// abort the real storage transaction. No callback or caller timestamp is
// trusted to approve the write. Test clock injection is not exposed by DO.
export function enforceAdmissionClock(verified,clock=Date.now,minimumAt=verified.issuedAt){
 if(!time(minimumAt))throw fail();
 let last=minimumAt,failed=false;
 return ()=>{
  const at=clock();
  if(failed||!time(at)||at<verified.issuedAt||at>=verified.deadline||last!==null&&at<last){failed=true;throw fail();}
  last=at;return at;
 };
}
// Existing generic SQL quorum voters have no remote clock/deadline proof at
// the insert. Explicitly refuse rather than treat a local timeout as fencing.
export function refuseUnqualifiedSqlQuorumAdmission(){throw fail();}
