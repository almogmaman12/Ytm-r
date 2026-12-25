// Isolated migration preparation. A fixed independent marker never grants a
// legacy writer, provisions a witness, or authorizes production retirement.
import {createHash} from 'node:crypto';
import migration from './cloud-witness-migration.js';
import portable from './cloud-portable.js';
const {parseMigrationWitness}=migration,{schemaVersion,schemas}=portable;
const transport='isolated-strong-cas-durable-no-restore',names=['Neon','Supabase'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),sha=x=>createHash('sha256').update(x).digest('hex');
const ptr=raw=>({digest:sha(raw),raw});
function legacyShape(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>32768)throw Error('Legacy unavailable');const s=JSON.parse(raw);if(JSON.stringify(s)!==raw)throw Error('Legacy encoding');
 // Existing parser checks syntax. Placeholder portable digest is NOT proof.
 const fixture=JSON.stringify({version:2,mode:'migration_read_only',source:s.source,epoch:String(BigInt(s.epoch)+1n),ready:false,legacyBody:raw,
   portable:{epoch:String(s.epoch),revision:s.cursor,digest:s.digest,schema:schemaVersion,tables:Object.keys(schemas).length},migrationId:'0'.repeat(64),createdAt:1});
 return parseMigrationWitness(fixture).prior;
}
function candidate(raw,priorRaw){const p=parseMigrationWitness(raw);if(p.state.legacyBody!==priorRaw)throw Error('Candidate predecessor mismatch');return p;}
function pointer(p){if(!exact(p,['digest','raw'])||typeof p.raw!=='string'||!hex(p.digest)||sha(p.raw)!==p.digest)throw Error('Pointer mismatch');return p.raw;}
const phases=['legacy','pending','migration_committed'];
function record(raw,ns){if(typeof raw!=='string'||Buffer.byteLength(raw)>131072)throw Error('Journal unavailable');const s=JSON.parse(raw);
 if(JSON.stringify(s)!==raw||!exact(s,['version','namespace','sequence','phase','legacy','proposal'])||s.version!==1||s.namespace!==ns||!phases.includes(s.phase)||s.sequence!==String(phases.indexOf(s.phase)+1))throw Error('Journal malformed');
 const prior=pointer(s.legacy);legacyShape(prior);
 if(s.phase==='legacy'){if(s.proposal!==null)throw Error('Unexpected proposal');}else candidate(pointer(s.proposal),prior);
 return s;
}
export function createLegacyMigrationJournal({namespace,witness,journal,withSealedPair}={}){
 if(!hex(namespace)||witness?.namespace!==namespace||journal?.namespace!==namespace||witness.transport!==transport||journal.transport!==transport||
   typeof witness.failureDomain!=='string'||!witness.failureDomain||typeof journal.failureDomain!=='string'||!journal.failureDomain||witness.failureDomain===journal.failureDomain||
   typeof witness.loadRaw!=='function'||typeof witness.casRaw!=='function'||typeof journal.read!=='function'||typeof journal.cas!=='function'||typeof withSealedPair!=='function')throw Error('Isolated independent migration dependencies required');
 let seen=null,tail=Promise.resolve();const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 async function readJ(){const raw=await journal.read(),s=record(raw,namespace);if(seen&&(!same(seen.legacy,s.legacy)||Number(s.sequence)<Number(seen.sequence)||seen.sequence===s.sequence&&!same(seen,s)||seen.proposal&&!same(seen.proposal,s.proposal)))throw Error('Migration journal rollback');seen=s;return {raw,s};}
 async function stable(){const j1=await readJ(),raw=await witness.loadRaw(),j=await readJ();if(j.raw!==j1.raw)throw Error('Concurrent journal change');const prior=raw===j.s.legacy.raw,proposed=j.s.proposal!==null&&raw===j.s.proposal.raw;
  if(!(j.s.phase==='legacy'&&prior||j.s.phase==='pending'&&(prior||proposed)||j.s.phase==='migration_committed'&&proposed))throw Error('Authority/journal mismatch');return {j,raw,prior,proposed};}
 const report=(status,reason)=>({status,reason,legacyWriterAllowed:false,productionEligible:false});
 async function inspect(){try{const p=await stable();return p.j.s.phase==='legacy'?report('legacy_read_only','cutover_marker_only'):p.j.s.phase==='pending'?report('protected','exact_migration_pending'):report('migration_read_only','old_runtime_incompatible');}catch{return report('protected','authority_or_journal_unverified');}}
 function consent(input,j,p){return exact(input,['confirmation','legacyDigest','candidateDigest'])&&input.confirmation===true&&input.legacyDigest===j.legacy.digest&&input.candidateDigest===p.digest;}
 async function exactPair(priorRaw,proposalRaw,expectedAuthority,work){const p=candidate(proposalRaw,priorRaw);let called=false;
  const outcome=await withSealedPair(structuredClone(p.prior),async evidence=>{if(called)throw Error('Duplicated pair callback');called=true;if(!exact(evidence,names))throw Error('Both native guards required');
   for(const n of names){const a=evidence[n],r=a?.legacy;if(!exact(a,['legacy','portable'])||!exact(r,['epoch','revision','digest','phase'])||r.epoch!==String(p.prior.epoch)||r.revision!==p.prior.cursor||r.digest!==p.prior.digest||r.phase!==(n===p.prior.source?'frozen':'standby')||!same(a.portable,p.proof))throw Error('Sealed pair unverified');}
   if(await witness.loadRaw()!==expectedAuthority)throw Error('Authority changed');await work();return true;
  },{confirmAuthority:async()=>await witness.loadRaw()===expectedAuthority});if(!called||outcome!==true)throw Error('Pair callback unconfirmed');}
 async function advanceJ(old,next){const raw=JSON.stringify(next);record(raw,namespace);let ack;try{ack=await journal.cas(old.raw,raw);}catch{}const seen=await readJ();if(ack===false||seen.raw!==raw)throw Error('Journal CAS unconfirmed');return seen;}
 async function finalize(p){if(p.j.s.phase==='migration_committed'&&p.proposed)return report('migration_read_only','old_runtime_incompatible');if(p.j.s.phase!=='pending'||!p.proposed)throw Error('Exact candidate readback required');const prior=p.j.s.legacy.raw,proposal=p.j.s.proposal.raw;
  await exactPair(prior,proposal,proposal,async()=>{const live=await stable();if(live.j.raw!==p.j.raw||!live.proposed)throw Error('Pending proposal changed');await advanceJ(live.j,{...live.j.s,sequence:'3',phase:'migration_committed'});});
  const got=await stable();if(got.j.s.phase!=='migration_committed'||!got.proposed)throw Error('Finalisation unconfirmed');return report('migration_read_only','old_runtime_incompatible');}
 async function applyPending(p){if(p.j.s.phase!=='pending')throw Error('Durable preclaim required');if(p.proposed)return finalize(p);const prior=p.j.s.legacy.raw,proposal=p.j.s.proposal.raw;
  await exactPair(prior,proposal,prior,async()=>{const live=await stable();if(live.j.raw!==p.j.raw||!live.prior)throw Error('Pending proposal changed');try{await witness.casRaw(prior,proposal);}catch{}const got=await stable();if(got.j.raw!==p.j.raw||!got.proposed)throw Error('Authority CAS unconfirmed');});
  return finalize(await stable());}
 async function migrate(proposalRaw,input){try{const p=await stable();if(p.j.s.phase!=='legacy')return report('protected','explicit_pending_recovery_required');candidate(proposalRaw,p.raw);const proposed=ptr(proposalRaw);if(!consent(input,p.j.s,proposed))return report('protected','explicit_exact_confirmation_required');
  await exactPair(p.raw,proposalRaw,p.raw,async()=>{const live=await stable();if(live.j.raw!==p.j.raw||!live.prior)throw Error('Legacy changed');await advanceJ(live.j,{...live.j.s,sequence:'2',phase:'pending',proposal:proposed});});
  return await applyPending(await stable());}catch{return report('protected','migration_unconfirmed');}}
 async function recover(input){try{const p=await stable();if(!p.j.s.proposal||!consent(input,p.j.s,p.j.s.proposal))return report('protected','explicit_exact_confirmation_required');if(p.j.s.phase==='migration_committed')return report('migration_read_only','old_runtime_incompatible');return await applyPending(p);}catch{return report('protected','migration_unconfirmed');}}
 return Object.freeze({inspect:()=>serial(inspect),migrate:(raw,input)=>serial(()=>migrate(raw,input)),recoverPending:input=>serial(()=>recover(input)),productionEligible:false});
}
export const isolatedLegacyMigrationTransport=transport;
