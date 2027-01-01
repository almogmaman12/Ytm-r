// Native PG final-fence integration seam. It never issues or renews a lease,
// accepts pending election as active, executes app mutations, ACKs, or changes
// any current router. The caller must still install the reviewed native
// commit barrier and establish the real clock/commit latency bounds.
import {createHash,createPublicKey,verify} from 'node:crypto';
import postgres from './cloud-postgres.js';
import {checkTransition} from './cloud-witness-journal.mjs';
const H=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const ms=x=>Number.isSafeInteger(x)&&x>0;
const fail=()=>Object.assign(Error('Native owner continuity unconfirmed'),{code:'NATIVE_CONTINUITY_UNCONFIRMED'});
const canonical=(raw,max)=>{if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let v;try{v=JSON.parse(raw);}catch{throw fail();}if(JSON.stringify(v)!==raw)throw fail();return v;};
const fields=['version','kind','namespace','generation','membershipDigest','pendingHeadDigest','pendingAuthorityDigest','activeHeadDigest','activeAuthorityDigest','owner','ownerResourceDigest','roleDigest','epoch','leaseId','notBefore','expiresAt','authorizationExpiresAt','clockFloorMs','uncertaintyMs','maxCommitLatencyMs','clockEvidenceDigest','fenceEvidenceDigest','journalEvidenceDigest','qualificationDigest'];
const headFields=['version','kind','namespace','generation','membershipDigest','priorHeadDigest','priorAuthorityDigest','authorityRaw','authorityDigest','index','logDomain','logResourceDigest'];
const pinFields=['namespace','generation','membershipDigest','pendingHeadDigest','pendingAuthorityDigest','pendingAuthorityRaw','activeHeadDigest','activeAuthorityDigest','logDomain','logResourceDigest'];
const flags=Object.freeze({commitTimeFenceVerified:false,applicationAck:false,authorityGranted:false,productionEligible:false});
function signature(envelope,pem,fingerprint){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)||!hex(fingerprint)||typeof pem!=='string'||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(pem))throw fail();
 const grant=canonical(envelope.body,16384);
 try{
  const key=createPublicKey(pem),sig=Buffer.from(envelope.signature,'base64url');
  if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({format:'pem',type:'spki'})!==pem||H(key.export({format:'der',type:'spki'}))!==fingerprint||sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig))throw fail();
 }catch{throw fail();}
 if(!exact(grant,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,grant[k]])))!==envelope.body||grant.version!==1||grant.kind!=='native-current-owner-continuity-grant-v1')throw fail();
 return grant;
}
// Pin comes ONLY from trusted externally retained durable active-head
// evidence, never from an incoming operation or an active legacy checkpoint.
// The existing accepted-head store currently persists PENDING only: this
// format is the explicit missing ACTIVE-finalization handoff, not a shortcut.
export function createNativeCurrentOwnerContinuity({endpoint,pin,activeHeadRaw,envelope,verificationKey,verificationKeyDigest}={}){
 if(!postgres.isEndpoint(endpoint)||!['Neon','Supabase'].includes(endpoint.name)||!exact(pin,pinFields)||!['Neon','Supabase'].includes(pin.logDomain)||pin.logDomain===endpoint.name||
 !['namespace','generation','membershipDigest','pendingHeadDigest','pendingAuthorityDigest','activeHeadDigest','activeAuthorityDigest','logResourceDigest'].every(k=>hex(pin[k]))||!hex(postgres.endpointResourceDigest(endpoint)))throw fail();
 const p=Object.freeze({...pin}),head=canonical(activeHeadRaw,32768);
 if(!exact(head,headFields)||head.version!==1||head.kind!=='native-accepted-active-head-v1'||head.namespace!==p.namespace||head.generation!==p.generation||head.membershipDigest!==p.membershipDigest||head.priorHeadDigest!==p.pendingHeadDigest||head.priorAuthorityDigest!==p.pendingAuthorityDigest||typeof p.pendingAuthorityRaw!=='string'||H(p.pendingAuthorityRaw)!==p.pendingAuthorityDigest||head.authorityDigest!==p.activeAuthorityDigest||head.logDomain!==p.logDomain||head.logResourceDigest!==p.logResourceDigest||p.logResourceDigest===postgres.endpointResourceDigest(endpoint)||H(activeHeadRaw)!==p.activeHeadDigest||typeof head.authorityRaw!=='string'||H(head.authorityRaw)!==head.authorityDigest)throw fail();
 let transition;try{transition=checkTransition(p.pendingAuthorityRaw,head.authorityRaw,p.namespace);}catch{throw fail();}
 const {old,next}=transition;
 if(old.phase!=='pending'||next.phase!=='active'||next.owner!==endpoint.name||next.index!==head.index)throw fail();
 const signed=Object.freeze({...envelope}),g=Object.freeze(signature(signed,verificationKey,verificationKeyDigest));
 if(!['namespace','generation','membershipDigest','pendingHeadDigest','pendingAuthorityDigest','activeHeadDigest','activeAuthorityDigest'].every(k=>g[k]===p[k])||g.owner!==endpoint.name||g.ownerResourceDigest!==postgres.endpointResourceDigest(endpoint)||g.epoch!==next.epoch||
 !['roleDigest','leaseId','clockEvidenceDigest','fenceEvidenceDigest','journalEvidenceDigest','qualificationDigest'].every(k=>hex(g[k]))||
 ![g.notBefore,g.expiresAt,g.authorizationExpiresAt,g.clockFloorMs,g.uncertaintyMs,g.maxCommitLatencyMs].every(ms)||g.expiresAt<=g.notBefore||g.expiresAt-g.notBefore>30000||g.authorizationExpiresAt<g.expiresAt||g.clockFloorMs>g.notBefore||g.uncertaintyMs>250||g.maxCommitLatencyMs>5000||g.maxCommitLatencyMs<=2*g.uncertaintyMs||g.notBefore+g.maxCommitLatencyMs+2*g.uncertaintyMs>=g.expiresAt)throw fail();
 const expectedRaw=JSON.stringify(signed);
 // DB owner/admin must enforce the same xact lock on every revocation,
 // replacement, seal and activation. The runtime gets SELECT-only on grant.
 const lock=BigInt.asIntN(64,BigInt('0x'+H(JSON.stringify(['ytmr-current-owner-fence-v1',p.namespace,p.generation])).slice(0,16))).toString();
 let seenClock=BigInt(g.clockFloorMs),poison=false;
 // This is a final native pre-COMMIT fence inside the actual endpoint's
 // existing transaction, not an absolute COMMIT/WAL deadline. Call only
 // from a reviewed future adapter, after operation's atomic journal write.
 async function checkInsideTransaction(q){
  if(poison||!postgres.ownsActiveQuery(endpoint,q))throw fail();
  const run=async(sql,params)=>{if(!postgres.ownsActiveQuery(endpoint,q))throw fail();const result=await q(sql,params);if(!postgres.ownsActiveQuery(endpoint,q))throw fail();return result;};
  try{
   const [mode,...extra]=await run("SELECT pg_is_in_recovery() AS recovering,current_setting('transaction_read_only') AS read_only,current_setting('synchronous_commit') AS sync");
   if(extra.length||mode?.recovering!==false||mode.read_only!=='off'||mode.sync!=='on')throw fail();
   const [role,...otherRole]=await run(`SELECT encode(sha256(convert_to(current_user,'UTF8')),'hex') AS role_digest,
    (NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls) AND r.rolcanlogin
      AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
      AND NOT pg_has_role(r.oid,c.relowner,'MEMBER')
      AND NOT pg_has_role(r.oid,n.nspowner,'MEMBER')
      AND has_schema_privilege(r.oid,n.oid,'USAGE') AND NOT has_schema_privilege(r.oid,n.oid,'CREATE,USAGE WITH GRANT OPTION')
      AND has_table_privilege(r.oid,c.oid,'SELECT')
      AND NOT has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,SELECT WITH GRANT OPTION')
      AND CASE WHEN current_setting('server_version_num')::integer>=170000 THEN NOT has_table_privilege(r.oid,c.oid,'MAINTAIN') ELSE TRUE END
      AND NOT has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')) AS narrow
    FROM pg_catalog.pg_roles r CROSS JOIN pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE r.rolname=current_user AND n.nspname='ytmr_coordination_private' AND c.relname='current_owner_grant' AND c.relkind='r' AND c.relpersistence='p'`);
   if(otherRole.length||role?.role_digest!==g.roleDigest||role.narrow!==true)throw fail();
   await run('SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)',[lock]);
   const rows=await run("SELECT CASE WHEN octet_length(grant_raw)<=32768 THEN grant_raw END AS grant_raw,revoked,head_digest,epoch::text, floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint::text AS now_ms FROM ytmr_coordination_private.current_owner_grant WHERE namespace=$1 AND generation=$2",[p.namespace,p.generation]);
   if(!Array.isArray(rows)||rows.length!==1){poison=true;throw fail();}
   const row=rows[0];
   if(!exact(row,['grant_raw','revoked','head_digest','epoch','now_ms'])||row.grant_raw!==expectedRaw||row.revoked!==false||row.head_digest!==p.activeHeadDigest||row.epoch!==g.epoch||typeof row.now_ms!=='string'||!/^[1-9][0-9]{0,15}$/.test(row.now_ms)){poison=true;throw fail();}
   const now=BigInt(row.now_ms);
   if(now<seenClock){poison=true;throw fail();}seenClock=now;
   if(now-BigInt(g.uncertaintyMs)<BigInt(g.notBefore)||now+BigInt(g.uncertaintyMs+g.maxCommitLatencyMs)>=BigInt(g.expiresAt)||now+BigInt(g.uncertaintyMs+g.maxCommitLatencyMs)>=BigInt(g.authorizationExpiresAt))throw fail();
   return Object.freeze({status:'native_precommit_fence_observed',activeHeadDigest:p.activeHeadDigest,leaseId:g.leaseId,epoch:g.epoch,observedAt:row.now_ms,...flags});
  }catch{throw fail();}
 }
 // An explicit read-only native diagnostic transaction; no voter, mutation,
 // schema initialization, auto election or renewal.
 const inspect=()=>endpoint.transaction(checkInsideTransaction);
 return Object.freeze({inspect,checkInsideTransaction,...flags});
}
