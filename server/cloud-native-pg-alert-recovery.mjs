// Private native PostgreSQL recovery-only materializer. No legacy router,
// witness, old DB, DDL, transfer, ordinary operation, production ACK or
// automatic activation. Requires previously prepared native recovery fence.
import crypto from 'node:crypto';
import postgres from './cloud-postgres.js';
import portable from './cloud-portable.js';
import protocol from './cloud-native-write-log-protocol.js';
import reference from './cloud-native-alert-recovery-design.js';
import reservation from './cloud-native-recovery-reservation.js';
import {isNativeDoRecoveryReader,nativeDoRecoveryAdmission} from './cloud-native-do-recovery-reader.mjs';
const {canonicalJson,canonicalRow,schemas,schemaVersion,statements}=portable;
const {nativeWriteLogKeyDigest}=protocol;
const {isNativeAlertRecoverySlot,createNativeAlertRecoveryReference,nativeRecoveryResultHead,nativeRecoveryAppendSubject}=reference;
const {buildNativeRecoveryReservation,nativeRecoveryEffectCommitment}=reservation;
const names=Object.keys(schemas).sort(),MAX=9223372036854775807n,MAX_PREF=65536,MAX_RECEIPT=4096,CAP=512;
const PREF='ytmr_ops_prefs_v1',RECEIPT='ytmr_private_config_v1',PREFIX='native-alert-receipt-v1:';
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=MAX;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pick=(v,k)=>Object.fromEntries(k.map(n=>[n,v[n]]));
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const fail=()=>Error('Native alert recovery materialization unconfirmed');
const capacity=()=>Object.assign(Error('Native recovery receipt capacity reached'),{code:'NATIVE_RECOVERY_CAPACITY'});
const adapterBrand=new WeakSet(),resultBrand=new WeakMap();
export const isNativePgAlertRecovery=x=>adapterBrand.has(x),nativePgAlertRecoveryResult=x=>resultBrand.get(x)??null;
const cpFields=['headIndex','headDigest','revision','digest','schema','tables'];
const cpOK=c=>exact(c,cpFields)&&dec(c.headIndex)&&c.headIndex!=='0'&&hex(c.headDigest)&&dec(c.revision)&&hex(c.digest)&&c.schema===schemaVersion&&c.tables===names.length;
const guardEvidenceFields=['version','kind','provider','resourceDigest','epoch','revision','phase','digest','checkpointDigest','schemaDigest'];
const nativeReceiptFields=['version','kind','scope','operationId','readAt','acceptedAt','appliedReadAt','priorPreferenceDigest','effectPreferenceDigest','provider','resourceDigest','epoch','targetAuthorityDigest','baseRevision','effectRevision','revisionModel','createdAt','originalIntentHeadDigest','originalGrantSubjectDigest','operationDigest','recoverySubjectDigest','sourceCheckpointDigest','sourceCheckpointHeadDigest'];
const pgTypes={text:'text',int16:'smallint',int32:'integer',int64:'bigint',json:'jsonb',uuid:'uuid',date:'date',timestamp:'timestamp with time zone',bytea:'bytea'};
function privateKey(slot,key){
 if(!isNativeAlertRecoverySlot(slot)||nativeWriteLogKeyDigest(key)!==slot.binding.journalKeyDigest)throw fail();
 return /^[0-9a-f]{64}$/.test(key)?Buffer.from(key,'hex'):Buffer.from(key,'base64');
}
function canonical(raw,max){if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let v;try{v=JSON.parse(raw);}catch{throw fail();}if(JSON.stringify(v)!==raw)throw fail();return v;}
function one(rows,fields){if(!Array.isArray(rows)||rows.length!==1||!exact(rows[0],fields))throw fail();return rows[0];}
function endpointOK(endpoint){return postgres.isEndpoint(endpoint)&&['Neon','Supabase'].includes(endpoint.name)&&hex(postgres.endpointResourceDigest(endpoint));}
function scoped(endpoint,q){if(!postgres.ownsActiveQuery(endpoint,q))throw fail();}
async function nativeGuard(endpoint,q){
 scoped(endpoint,q);
 const mode=one(await q("SELECT pg_is_in_recovery() AS recovering,current_setting('transaction_read_only') AS read_only,current_schema() AS schema"),['recovering','read_only','schema']);
 if(mode.recovering!==false||mode.read_only!=='off'||mode.schema!==(endpoint.name==='Neon'?'public':'ytmr_live'))throw fail();
 const g=one(await q('SELECT epoch::text,revision::text,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE'),['epoch','revision','phase','digest']);
 if(!dec(g.epoch)||g.epoch==='0'||!dec(g.revision)||!['standby','frozen','active'].includes(g.phase)||!(g.digest===''||hex(g.digest))||g.phase!=='active'&&!hex(g.digest))throw fail();
 return g;
}
async function schemaEvidence(endpoint,q){
 scoped(endpoint,q);
 const tables=await postgres.schemaOf(q);
 if(tables.length!==names.length||!same(tables.map(t=>t.name),names)||tables.some(t=>!t.guarded))throw fail();
 const rows=await q("SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name ~ '^ytmr_[a-z0-9_]+_v[0-9]+$' ORDER BY table_name COLLATE \"C\",ordinal_position");
 const expected=names.flatMap(n=>Object.entries(schemas[n].columns).map(([column,type])=>({table_name:n,column_name:column,data_type:pgTypes[type.replace(/\?$/,'')],is_nullable:type.endsWith('?')?'YES':'NO'})));
 if(!same(rows,expected))throw fail();
 // Every portable app relation must have the existing exact statement
 // fence enabled and no extra trigger. Native fence/function/role and
 // physical deadline qualification remain external reviewed prerequisites.
 const schema=endpoint.name==='Neon'?'public':'ytmr_live';
 const fn=one(await q("SELECT p.oid::text AS oid,p.prosrc,p.prosecdef,p.proconfig,l.lanname AS language,p.prorettype::regtype::text AS return_type,p.prokind::text AS kind,p.provolatile::text AS volatility,p.proparallel::text AS parallel FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname=current_schema() AND p.proname='ytmr_guard_write' AND p.pronargs=0"),['oid','prosrc','prosecdef','proconfig','language','return_type','kind','volatility','parallel']);
 const expectedBody="BEGIN IF EXISTS (SELECT FROM ytmr_writer_guard WHERE id=1 AND phase='copying') THEN RETURN NULL; END IF; UPDATE ytmr_writer_guard SET revision=revision+1,digest='' WHERE id=1 AND phase='active' AND epoch::text=current_setting('ytmr.writer_epoch',true); IF NOT FOUND THEN RAISE EXCEPTION 'fenced' USING ERRCODE='P0001'; END IF; RETURN NULL; END";
 if(!dec(fn.oid)||fn.oid==='0'||typeof fn.prosrc!=='string'||fn.prosrc.replace(/\s+/g,' ').trim()!==expectedBody||fn.prosecdef!==false||
    fn.language!=='plpgsql'||fn.return_type!=='trigger'||fn.kind!=='f'||fn.volatility!=='v'||fn.parallel!=='u'||
    !Array.isArray(fn.proconfig)||fn.proconfig.length!==1||!['search_path='+schema+', pg_catalog','search_path='+schema+',pg_catalog'].includes(fn.proconfig[0]))throw fail();
 const triggers=await q("SELECT c.relname AS name,t.tgname AS trigger,t.tgenabled AS enabled,t.tgtype::text AS type,t.tgfoid::text AS function_oid,pn.nspname AS function_schema,p.proname AS function_name,t.tgqual IS NULL AS unconditional,t.tgnargs::text AS argument_count,t.tgattr::text AS update_columns FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname=current_schema() AND c.relname=ANY($1::text[]) AND NOT t.tgisinternal ORDER BY c.relname COLLATE \"C\",t.tgname COLLATE \"C\"",[names]);
 // BEFORE STATEMENT INSERT/UPDATE/DELETE/TRUNCATE = 2+4+8+16+32.
 // Check every attached function OID, not an unused valid function.
 // Even a genuine attached fence with WHEN(false), arguments or filtered
 // UPDATE columns is not the fixed unconditional statement guard.
 if(!same(triggers,names.map(name=>({name,trigger:'ytmr_fence',enabled:'O',type:'62',function_oid:fn.oid,function_schema:schema,function_name:'ytmr_guard_write',unconditional:true,argument_count:'0',update_columns:''}))))throw fail();
 return sha(JSON.stringify({tables,columns:rows,triggers,fn}));
}
async function capture(endpoint,q,guard,head){
 const schemaDigest=await schemaEvidence(endpoint,q),start=performance.now();
 let rowCount=0,pages=0,bytes=0;const digests={};
 const check=()=>{const t=performance.now();if(!Number.isFinite(t)||t<start||t-start>30000)throw fail();};
 for(const n of names){
  const table=statements('postgres',n),keys=schemas[n].keys,records=[];let last=null;
  if(keys.some(k=>!['text','uuid','date'].includes(schemas[n].columns[k])))throw fail();
  const compare=(a,b)=>{for(const k of keys){const c=Buffer.compare(Buffer.from(a[k]),Buffer.from(b[k]));if(c)return c;}return 0;};
  for(;;){
   check();if(++pages>512)throw fail();const op=table.page(last,128),rows=await q(op.sql,op.params);check();if(!Array.isArray(rows)||rows.length>128)throw fail();
   for(const raw of rows){
    const row=canonicalRow(n,raw),body=JSON.stringify(row),key=Object.fromEntries(keys.map(k=>[k,row[k]]));
    if(++rowCount>32768||(bytes+=Buffer.byteLength(body))>16*1024*1024||last&&compare(last,key)>=0)throw fail();
    records.push([JSON.stringify(key),sha(body)]);last=key;
   }
   if(rows.length<128)break;
  }
  records.sort(([a],[b])=>a<b?-1:a>b?1:0);digests[n]=sha(JSON.stringify(records));
 }
 check();if(await schemaEvidence(endpoint,q)!==schemaDigest||!same(await nativeGuard(endpoint,q),guard))throw fail();
 return freeze({checkpoint:{headIndex:head.index,headDigest:head.headDigest,revision:guard.revision,digest:sha(JSON.stringify([schemaVersion,digests])),schema:schemaVersion,tables:names.length},schemaDigest});
}
async function scopedRows(q,scope,name){
 const row=one(await q("SELECT p.scope,CASE WHEN octet_length(p.data::text)<=$3::int THEN p.data::text END AS preference,r.name,CASE WHEN octet_length(r.data::text)<=$4::int THEN r.data::text END AS receipt,(SELECT count(*)::text FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT 513) n) AS receipt_count FROM (SELECT 1) a LEFT JOIN ytmr_ops_prefs_v1 p ON p.scope=$1 LEFT JOIN ytmr_private_config_v1 r ON r.name=$2",[scope,name,MAX_PREF,MAX_RECEIPT]),['scope','preference','name','receipt','receipt_count']);
 if(!(row.scope===null&&row.preference===null||row.scope===scope&&typeof row.preference==='string')||!(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||!dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(CAP))throw fail();
 return row;
}
async function budget(reserve,kind,endpoint){
 // Fixed conservative reservation, not a provider-billed quota estimate.
 if(await reserve(Object.freeze({kind,provider:endpoint.name,resourceDigest:postgres.endpointResourceDigest(endpoint),maxTransactions:kind==='recovery_materialize'?2:1,maxCapturePages:kind==='recovery_materialize'?1536:512,maxRows:kind==='recovery_materialize'?98304:32768,maxBytes:kind==='recovery_materialize'?48*1024*1024:16*1024*1024,maxMutations:kind==='recovery_materialize'?2:0}))!==true)throw fail();
}
// Native target-ready evidence. No authority or checkpoint is self-issued:
// exact independently retained checkpoint is supplied and compared to an
// actual full guarded target capture. Read only; no seed or activation.
export async function inspectNativePgRecoveryPredecessor({endpoint,expectedCheckpoint,reserve}={}){
 if(!endpointOK(endpoint)||!cpOK(expectedCheckpoint)||typeof reserve!=='function')throw fail();
 await budget(reserve,'recovery_predecessor',endpoint);
 return endpoint.transaction(async q=>{
  const g=await nativeGuard(endpoint,q);if(!['standby','frozen'].includes(g.phase)||g.revision!==expectedCheckpoint.revision)throw fail();
  const observed=await capture(endpoint,q,g,{index:expectedCheckpoint.headIndex,headDigest:expectedCheckpoint.headDigest});
  if(!same(observed.checkpoint,expectedCheckpoint))throw fail();
  const guardEvidence={version:1,kind:'native-target-recovery-predecessor-v1',provider:endpoint.name,resourceDigest:postgres.endpointResourceDigest(endpoint),epoch:g.epoch,revision:g.revision,phase:g.phase,digest:g.digest,checkpointDigest:expectedCheckpoint.digest,schemaDigest:observed.schemaDigest};
  return freeze({checkpoint:observed.checkpoint,guardEvidence,guardEvidenceDigest:sha(JSON.stringify(guardEvidence)),authorityGranted:false,applicationAck:false,productionEligible:false});
 });
}
// Real original-owner native capacity/predecessor observation, independent
// signer must attest the reservation BEFORE DO acceptance. No ordinary app
// effect or receipt is inserted here. This is not a native grant.
export async function prepareNativePgRecoveryReservation({endpoint,slot,key,baseCheckpoint,authorizationEvidenceDigest,reserve}={}){
 if(!endpointOK(endpoint)||!isNativeAlertRecoverySlot(slot)||!slot.current()||slot.binding.ownerProvider!==endpoint.name||slot.binding.ownerResourceDigest!==postgres.endpointResourceDigest(endpoint)||!cpOK(baseCheckpoint)||typeof reserve!=='function')throw fail();
 privateKey(slot,key);await budget(reserve,'recovery_reserve',endpoint);
 return endpoint.transaction(async q=>{
  const g=await nativeGuard(endpoint,q);if(g.phase!=='active'||g.epoch!==slot.binding.ownerEpoch||g.revision!==baseCheckpoint.revision||!slot.current())throw fail();
  const observed=await capture(endpoint,q,g,slot.floor);if(!same(observed.checkpoint,baseCheckpoint))throw fail();
  const row=await scopedRows(q,slot.binding.scope,PREFIX+slot.binding.operationId);
  if(row.name!==null||!slot.current())throw fail();
  // Diagnostic only for exactly known full capacity after full checkpoint
  // and UUID-absence verification. No scoped/internal values in the error.
  if(BigInt(row.receipt_count)===BigInt(CAP))throw capacity();
  const guardEvidence={provider:endpoint.name,resourceDigest:postgres.endpointResourceDigest(endpoint),epoch:g.epoch,revision:g.revision,phase:g.phase,digest:g.digest,schemaDigest:observed.schemaDigest};
  const value=buildNativeRecoveryReservation({slot,key,baseCheckpoint,priorRaw:row.preference,receiptCount:Number(row.receipt_count),nativeGuardEvidence:guardEvidence,authorizationEvidenceDigest});
  if(!slot.current()||!same(await nativeGuard(endpoint,q),g))throw fail();
  return freeze({reservation:value,authorityGranted:false,applicationAck:false,productionEligible:false});
 });
}
function codec(secret,domain,info){
 const key=crypto.hkdfSync('sha256',secret,domain,info,32);
 return {
  seal(body,aad){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));return Buffer.concat([iv,c.update(JSON.stringify(body),'utf8'),c.final(),c.getAuthTag()]).toString('base64');},
  open(ciphertext,aad,max){const bytes=Buffer.from(ciphertext,'base64');if(bytes.length<29||bytes.toString('base64')!==ciphertext)throw fail();
   const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(bytes.subarray(-16));
   return canonical(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()])),max);}
 };
}
// Exact preexisting private marker contract; no runtime provisioning.
// Future native activation must install this marker under an independently
// qualified restrictive role/fence and revoke earlier logical writers.
export const NATIVE_PG_RECOVERY_GRANT_DDL='CREATE TABLE ytmr_coordination_private.native_alert_recovery_grant(namespace text NOT NULL,generation text NOT NULL,marker_digest text NOT NULL,authority_head_digest text NOT NULL,epoch bigint NOT NULL,resource_digest text NOT NULL,grant_raw text NOT NULL,revoked boolean NOT NULL,source_guard_raw text NOT NULL,PRIMARY KEY(namespace,generation))';
export function createNativePgAlertRecovery({endpoint,reader,key,reserve,now=Date.now}={}){
 if(!endpointOK(endpoint)||!isNativeDoRecoveryReader(reader)||typeof reserve!=='function'||typeof now!=='function')throw fail();
 let tail=Promise.resolve(),last=now(),poison=false,cached=null;
 if(!clock(last))throw fail();
 const time=()=>{const t=now();if(poison||!clock(t)||t<last){poison=true;throw fail();}last=t;return t;};
 const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 async function materialize(admitted){
  return serial(async()=>{
   const a=nativeDoRecoveryAdmission(admitted);
   if(!a||a.reader!==reader||a.recoveryBinding.target.provider!==endpoint.name||a.recoveryBinding.target.resourceDigest!==postgres.endpointResourceDigest(endpoint)||time()>=a.expiresAt)throw fail();
   const b=a.recoveryBinding,slot=a.originalSlot,secret=privateKey(slot,key),op=slot.operation,name=PREFIX+op.operationId;
   const receiptCodec=codec(secret,'ytmr-native-alert-recovery-receipt-v1','legacy-native-receipts'),aad=PREFIX+'recovery-alert-v1:'+op.operationId;
   const resultCodec=codec(secret,'ytmr-native-independent-recovery-write-log-v1','typed-alert-recovery-result'),subject=a.recoveryBinding&&reference.nativeWriteLogRecoveryGrantSubject(b);
   const proof=JSON.parse(a.recoveryGrantProof.body);
   const lock=BigInt.asIntN(64,BigInt('0x'+sha(JSON.stringify(['ytmr-native-alert-recovery-fence-v1',a.recoveryPin.namespace,b.generation])).slice(0,16))).toString();
   const current=async()=>{if(time()>=a.expiresAt||await reader.verifyCurrent(admitted)!==true||time()>=a.expiresAt)throw fail();};
   const marker=async(q,schemaDigest)=>{
    await q('SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)',[lock]);
    // The marker is exact, private, read-only to the runtime. Existing
    // native guard/revocation qualification is not inferred by this read.
    const access=one(await q(`SELECT (NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
      AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
      AND NOT EXISTS(SELECT FROM pg_catalog.pg_roles m WHERE m.oid<>r.oid AND pg_has_role(r.oid,m.oid,'MEMBER'))
      AND NOT pg_has_role(r.oid,c.relowner,'MEMBER') AND NOT pg_has_role(r.oid,n.nspowner,'MEMBER')
      AND has_schema_privilege(r.oid,n.oid,'USAGE') AND NOT has_schema_privilege(r.oid,n.oid,'CREATE,USAGE WITH GRANT OPTION')
      AND has_table_privilege(r.oid,c.oid,'SELECT') AND NOT has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,SELECT WITH GRANT OPTION')
      AND CASE WHEN current_setting('server_version_num')::integer>=170000 THEN NOT has_table_privilege(r.oid,c.oid,'MAINTAIN') ELSE TRUE END
      AND NOT has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')) AS narrow
      FROM pg_catalog.pg_roles r CROSS JOIN pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE r.rolname=current_user AND n.nspname='ytmr_coordination_private' AND c.relname='native_alert_recovery_grant' AND c.relkind='r' AND c.relpersistence='p'`),['narrow']);
    if(access.narrow!==true)throw fail();
    const r=one(await q("SELECT marker_digest,authority_head_digest,epoch::text,resource_digest,CASE WHEN octet_length(grant_raw)<=8192 THEN grant_raw END AS grant_raw,revoked,CASE WHEN octet_length(source_guard_raw)<=8192 THEN source_guard_raw END AS source_guard_raw FROM ytmr_coordination_private.native_alert_recovery_grant WHERE namespace=$1 AND generation=$2",[a.recoveryPin.namespace,b.generation]),['marker_digest','authority_head_digest','epoch','resource_digest','grant_raw','revoked','source_guard_raw']);
    if(r.marker_digest!==b.recoveryMarkerDigest||r.authority_head_digest!==a.authorityHeadDigest||r.epoch!==b.target.epoch||r.resource_digest!==b.target.resourceDigest||r.grant_raw!==JSON.stringify(a.recoveryGrantProof)||r.revoked!==false||typeof r.source_guard_raw!=='string'||sha(r.source_guard_raw)!==b.source.guardEvidenceDigest)throw fail();
    const e=canonical(r.source_guard_raw,8192);
    if(!exact(e,guardEvidenceFields)||e.version!==1||e.kind!=='native-target-recovery-predecessor-v1'||e.provider!==endpoint.name||e.resourceDigest!==b.target.resourceDigest||!dec(e.epoch)||BigInt(e.epoch)>=BigInt(b.target.epoch)||e.revision!==b.source.checkpoint.revision||!['standby','frozen'].includes(e.phase)||!hex(e.digest)||e.checkpointDigest!==b.source.checkpoint.digest||e.schemaDigest!==schemaDigest)throw fail();
   };
   const checkReceipt=(row,g)=>{
    if(row.name!==name||row.scope!==op.scope||g.revision!==String(BigInt(b.source.checkpoint.revision)+2n)||g.phase!=='active'||g.epoch!==b.target.epoch||g.digest!=='')throw fail();
    const envelope=canonicalJson(row.receipt),r=JSON.parse(envelope);
    if(!exact(r,['version','ciphertext'])||r.version!==1||typeof r.ciphertext!=='string')throw fail();
    const body=receiptCodec.open(r.ciphertext,aad,MAX_RECEIPT);
    if(!exact(body,nativeReceiptFields)||body.version!==1||body.kind!=='native-alert-mark-read-recovered-v1'||body.scope!==op.scope||body.operationId!==op.operationId||body.readAt!==op.readAt||body.acceptedAt!==op.acceptedAt||
       body.provider!==endpoint.name||body.resourceDigest!==b.target.resourceDigest||body.epoch!==b.target.epoch||body.targetAuthorityDigest!==b.target.authorityDigest||
       body.baseRevision!==b.source.checkpoint.revision||body.effectRevision!==g.revision||body.revisionModel!=='pg-row-trigger-v1'||!clock(body.createdAt)||body.createdAt<proof.issuedAt||body.createdAt>=proof.expiresAt||
       body.originalIntentHeadDigest!==b.intentHead.headDigest||body.originalGrantSubjectDigest!==b.originalGrantSubjectDigest||body.operationDigest!==slot.operationDigest||body.recoverySubjectDigest!==subject||
       body.sourceCheckpointDigest!==b.source.checkpoint.digest||body.sourceCheckpointHeadDigest!==b.source.checkpoint.headDigest||
       sha(canonicalJson(row.preference))!==body.effectPreferenceDigest||nativeRecoveryEffectCommitment({slot,key,baseCheckpoint:b.source.checkpoint,priorPreferenceDigest:body.priorPreferenceDigest,effectPreferenceDigest:body.effectPreferenceDigest,appliedReadAt:body.appliedReadAt})!==a.reservation.deterministicEffectCommitment)throw fail();
    return {body,envelope};
   };
   const capturePost=async(q,g,row)=>{
    const receipt=checkReceipt(row,g),post=await capture(endpoint,q,g,{index:String(BigInt(b.intentHead.index)+1n),headDigest:'0'.repeat(64)});
    await marker(q,post.schemaDigest);return {receipt,post:post.checkpoint};
   };
   await current();await budget(reserve,'recovery_materialize',endpoint);
   let staged,predecessorCaptured=false;
   // Every DML is in actual native endpoint transaction. No auto retry!
   // A lost COMMIT response returns pending; later exact receipt resolves.
   await endpoint.transaction(async q=>{
    await q("SET LOCAL synchronous_commit='on'");
    if(one(await q("SELECT current_setting('synchronous_commit') AS sync"),['sync']).sync!=='on')throw fail();
    const g=await nativeGuard(endpoint,q);
    if(g.phase!=='active'||g.epoch!==b.target.epoch||g.digest!=='')throw fail();
    const schemaDigest=await schemaEvidence(endpoint,q);await marker(q,schemaDigest);
    const row=await scopedRows(q,op.scope,name);
    if(row.name!==null){staged=await capturePost(q,g,row);await current();return;}
    if(g.revision!==b.source.checkpoint.revision||BigInt(row.receipt_count)>=BigInt(CAP)||BigInt(g.revision)>MAX-2n)throw fail();
    const before=await capture(endpoint,q,g,slot.floor);if(!same(before.checkpoint,b.source.checkpoint)||before.schemaDigest!==schemaDigest)throw fail();predecessorCaptured=true;
    const ref=createNativeAlertRecoveryReference({originalSlot:slot,intentHead:a.intentHead,recoveryBinding:b,recoveryGrantProof:a.recoveryGrantProof,verificationKey:a.appVerificationKey,priorRaw:row.preference,now});
    if(nativeRecoveryEffectCommitment({slot,key,baseCheckpoint:b.source.checkpoint,...ref.effect})!==a.reservation.deterministicEffectCommitment)throw fail();
    await current();await marker(q,schemaDigest);
    const body=ref.referenceReceipt({baseRevision:g.revision,effectRevision:String(BigInt(g.revision)+2n),revisionModel:'pg-row-trigger-v1',createdAt:time()});
    const envelope=canonicalJson(JSON.stringify({version:1,ciphertext:receiptCodec.seal(body,aad)}));if(Buffer.byteLength(envelope)>MAX_RECEIPT)throw fail();
    await q("SELECT set_config('ytmr.writer_epoch',$1,true)",[b.target.epoch]);
    const room="NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$4) AND (SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT 512) n)<512";
    const change=row.preference===null?"INSERT INTO ytmr_ops_prefs_v1(scope,data) SELECT $1,$2::jsonb WHERE $3::text IS NULL AND "+room+" AND NOT EXISTS(SELECT 1 FROM ytmr_ops_prefs_v1 WHERE scope=$1)":"UPDATE ytmr_ops_prefs_v1 SET data=$2::jsonb WHERE scope=$1 AND CAST(data AS TEXT) COLLATE \"C\"=$3 AND "+room;
    const changed=one(await q("WITH changed AS ("+change+" RETURNING scope,CAST(data AS TEXT) AS data), recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $4,$5::jsonb FROM changed RETURNING name,CAST(data AS TEXT) AS receipt) SELECT changed.scope,changed.data,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",[op.scope,ref.effect.canonical,row.preference,name,envelope]),['scope','data','name','receipt']);
    if(changed.scope!==op.scope||changed.name!==name||canonicalJson(changed.data)!==ref.effect.canonical||canonicalJson(changed.receipt)!==envelope)throw fail();
    const after=await nativeGuard(endpoint,q);staged=await capturePost(q,after,await scopedRows(q,op.scope,name));
    if(staged.receipt.envelope!==envelope||!same(staged.receipt.body,body))throw fail();
    await current();
   });
   await current();
   const actual=await endpoint.transaction(async q=>{
    const g=await nativeGuard(endpoint,q),row=await scopedRows(q,op.scope,name),value=await capturePost(q,g,row);await current();return value;
   });
   if(!staged||!same(staged,actual))throw fail();
   const cacheKey=sha(JSON.stringify({subject,receipt:sha(actual.receipt.envelope),post:actual.post}));
   if(cached?.key===cacheKey)return cached.result;
   // Distinct private recovered result: no original authority relabeling.
   const index=String(BigInt(b.intentHead.index)+1n),authorityDigest=b.target.authorityDigest;
   const outerAAD=JSON.stringify(['ytmr-native-app-recovery-result-v1',slot.namespace,b.generation,index,authorityDigest,b.intentHead.headDigest,b.originalGrantSubjectDigest,subject]);
   const inner={version:1,kind:'recovered-result',originalOperationDigest:slot.operationDigest,originalIntentHeadDigest:b.intentHead.headDigest,originalGrantSubjectDigest:b.originalGrantSubjectDigest,recoverySubjectDigest:subject,
    nativeReceiptEnvelope:actual.receipt.envelope,nativeReceiptDigest:sha(actual.receipt.envelope)};
   const raw=JSON.stringify({version:1,kind:'native-independent-write-recovery-result-v1',namespace:slot.namespace,generation:b.generation,index,authorityDigest,priorHeadDigest:b.intentHead.headDigest,recoverySubjectDigest:subject,ciphertext:resultCodec.seal(inner,outerAAD)});
   const resultHead=nativeRecoveryResultHead(b,{index,authorityDigest,headDigest:sha(raw),raw});
   const postCheckpoint={...actual.post,headDigest:resultHead.headDigest};
   const result=Object.freeze({mode:'staged_native_recovery_result_verified',resultHead,postCheckpoint:Object.freeze(postCheckpoint),
     nativeResultEvidenceDigest:sha(JSON.stringify({version:1,kind:'native-recovery-result-evidence-v1',recoverySubjectDigest:subject,nativeReceiptDigest:inner.nativeReceiptDigest,postCheckpoint})),
     appendSubjectDigest:nativeRecoveryAppendSubject(b,a.authorityHeadDigest,a.intentHead,resultHead),sourceCheckpointVerified:predecessorCaptured,priorCheckpointBound:true,nativeReceiptReadbackVerified:true,
     authorityGranted:false,applicationAck:false,productionEligible:false,commitTimeFenceVerified:false});
   resultBrand.set(result,freeze({adapter:api,admission:admitted,result}));cached={key:cacheKey,result};return result;
  });
 }
 const api=Object.freeze({materialize,authorityGranted:false,applicationAck:false,productionEligible:false,commitTimeFenceVerified:false});
 adapterBrand.add(api);return api;
}
