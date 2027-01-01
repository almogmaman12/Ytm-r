// Isolated statement-time native admission only. DOES NOT prove commit deadline,
// cross-provider ownership, durable journal or an application acknowledgement.
import {createHash,createPublicKey,verify} from 'node:crypto';
import atomic from './cloud-atomic.js';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const ms=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const fail=()=>Error('Native timed admission unconfirmed');
const fields=['version','kind','leaseId','owner','epoch','notBefore','expiresAt','uncertaintyMs','operationBoundMs','operationId','payloadDigest'];
const owners={postgres:['Neon','Supabase'],d1:['Cloudflare D1'],turso:['Turso']};
const flags=Object.freeze({commitTimeFenceVerified:false,applicationAck:false,authorityGranted:false,productionEligible:false});
const status=(state,extra={})=>Object.freeze({status:state,...extra,...flags});
export function nativeTimedFixtureClock(provider){
 if(provider==='postgres')return 'floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint';
 if(provider==='d1'||provider==='turso')return "(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))";
 throw fail();
}
function signedLease(provider,envelope,publicKey,fingerprint){
 if(!Object.hasOwn(owners,provider)||!exact(envelope,['body','signature'])||typeof envelope.body!=='string'||Buffer.byteLength(envelope.body)>4096||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)||!hex(fingerprint)||typeof publicKey!=='string'||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(publicKey))throw fail();
 let x;try{
  const key=createPublicKey(publicKey),sig=Buffer.from(envelope.signature,'base64url');
  if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({format:'pem',type:'spki'})!==publicKey||sha(key.export({format:'der',type:'spki'}))!==fingerprint||sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig))throw fail();
  x=JSON.parse(envelope.body);
 }catch{throw fail();}
 if(!exact(x,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,x[k]])))!==envelope.body||x.version!==1||x.kind!=='isolated-native-timed-admission'||!owners[provider].includes(x.owner)||![x.leaseId,x.operationId,x.payloadDigest].every(hex)||!dec(x.epoch)||!ms(x.notBefore)||!ms(x.expiresAt)||x.expiresAt<=x.notBefore||x.expiresAt-x.notBefore>30000||!Number.isSafeInteger(x.uncertaintyMs)||x.uncertaintyMs<1||x.uncertaintyMs>250||!Number.isSafeInteger(x.operationBoundMs)||x.operationBoundMs<1||x.operationBoundMs>5000||x.operationBoundMs<=2*x.uncertaintyMs)throw fail();
 return Object.freeze({...x,authorityDigest:sha(envelope.body)});
}
export async function createNativeTimedAdmissionFixture({mode,provider,runAtomic,envelope,publicKey,fingerprint,initialize=false}={}){
 if(mode!=='fixture'||typeof runAtomic!=='function'||typeof initialize!=='boolean')throw fail();
 const l=signedLease(provider,envelope,publicKey,fingerprint),clock=nativeTimedFixtureClock(provider);
 const pg=provider==='postgres',mark=n=>pg?'$'+n+([4,5,6,7].includes(n)?'::bigint':'::text'):'?'+n;
 const op=(sql,params=[])=>({sql,params});
 async function run(batch){const rows=await runAtomic(atomic.checked(batch));if(!atomic.batchResults(rows,batch.length))throw fail();return rows;}
 const leaseCols='lease_id,owner,epoch,not_before,expires_at,uncertainty_ms,operation_bound_ms,operation_id,payload_digest,authority_digest';
 const leaseParams=[l.leaseId,l.owner,l.epoch,String(l.notBefore),String(l.expiresAt),String(l.uncertaintyMs),String(l.operationBoundMs),l.operationId,l.payloadDigest,l.authorityDigest];
 const expected={lease_id:l.leaseId,owner:l.owner,epoch:l.epoch,not_before:String(l.notBefore),expires_at:String(l.expiresAt),uncertainty_ms:String(l.uncertaintyMs),operation_bound_ms:String(l.operationBoundMs),operation_id:l.operationId,payload_digest:l.payloadDigest,authority_digest:l.authorityDigest};
 const leaseProjection='lease_id,owner,epoch,CAST(not_before AS TEXT) AS not_before,CAST(expires_at AS TEXT) AS expires_at,CAST(uncertainty_ms AS TEXT) AS uncertainty_ms,CAST(operation_bound_ms AS TEXT) AS operation_bound_ms,operation_id,payload_digest,authority_digest';
 const matches=(row,want)=>exact(row,Object.keys(want))&&Object.keys(want).every(k=>row[k]===want[k]);
 if(initialize){
  const result=await run([op('CREATE TABLE fixture_timed_owner(id INTEGER PRIMARY KEY CHECK(id=1),lease_id TEXT NOT NULL,owner TEXT NOT NULL,epoch TEXT NOT NULL,not_before BIGINT NOT NULL,expires_at BIGINT NOT NULL,uncertainty_ms BIGINT NOT NULL,operation_bound_ms BIGINT NOT NULL,operation_id TEXT NOT NULL,payload_digest TEXT NOT NULL,authority_digest TEXT NOT NULL)'),op('CREATE TABLE fixture_timed_attempt(operation_id TEXT PRIMARY KEY,lease_id TEXT NOT NULL,owner TEXT NOT NULL,epoch TEXT NOT NULL,payload_digest TEXT NOT NULL,authority_digest TEXT NOT NULL,observed_ms BIGINT NOT NULL)'),op('INSERT INTO fixture_timed_owner(id,'+leaseCols+') VALUES (1,'+Array.from({length:10},(_,i)=>mark(i+1)).join(',')+') RETURNING '+leaseProjection,leaseParams)]);
  if(result[0].length||result[1].length||result[2].length!==1||!matches(result[2][0],expected))throw fail();
 }
 async function checkLease(){const [rows]=await run([op('SELECT '+leaseProjection+' FROM fixture_timed_owner WHERE id=1')]);if(rows.length!==1||!matches(rows[0],expected))throw fail();}
 const attemptProjection='operation_id,lease_id,owner,epoch,payload_digest,authority_digest,CAST(observed_ms AS TEXT) AS observed_ms';
 function observed(row){
  const want={operation_id:l.operationId,lease_id:l.leaseId,owner:l.owner,epoch:l.epoch,payload_digest:l.payloadDigest,authority_digest:l.authorityDigest};
  if(!exact(row,[...Object.keys(want),'observed_ms'])||!Object.keys(want).every(k=>row[k]===want[k])||!dec(row.observed_ms))throw fail();
  const at=BigInt(row.observed_ms);
  if(at-BigInt(l.uncertaintyMs)<BigInt(l.notBefore)||at+BigInt(l.uncertaintyMs+l.operationBoundMs)>=BigInt(l.expiresAt))throw fail();
  return status('statement_admission_observed_fixture',{observedAt:row.observed_ms});
 }
 async function readback(){
  await checkLease();const [rows]=await run([op('SELECT '+attemptProjection+' FROM fixture_timed_attempt WHERE operation_id='+(pg?'$1::text':'?1'),[l.operationId])]);
  if(!rows.length)return status('no_admission_receipt_fixture');if(rows.length!==1)throw fail();return observed(rows[0]);
 }
 await checkLease();let attempted=!initialize;
 async function admit(operation){
  if(attempted)return status('fresh_explicit_fixture_required');
  attempted=true;
  if(!exact(operation,['operationId','payloadDigest','owner','epoch'])||operation.operationId!==l.operationId||operation.payloadDigest!==l.payloadDigest||operation.owner!==l.owner||operation.epoch!==l.epoch)return status('invalid_admission_fixture');
  const checks=leaseCols.split(',').map((k,i)=>'o.'+k+'='+mark(i+1)).join(' AND ');
  const sql='WITH clock AS MATERIALIZED (SELECT '+clock+' AS now_ms) INSERT INTO fixture_timed_attempt(operation_id,lease_id,owner,epoch,payload_digest,authority_digest,observed_ms) SELECT o.operation_id,o.lease_id,o.owner,o.epoch,o.payload_digest,o.authority_digest,clock.now_ms FROM fixture_timed_owner o CROSS JOIN clock WHERE o.id=1 AND '+checks+' AND clock.now_ms-o.uncertainty_ms>=o.not_before AND clock.now_ms+o.uncertainty_ms+o.operation_bound_ms<o.expires_at ON CONFLICT(operation_id) DO NOTHING RETURNING '+attemptProjection;
  const [rows]=await run([op(sql,leaseParams)]);if(!rows.length)return status('native_window_or_lease_denied_fixture');if(rows.length!==1)throw fail();const first=observed(rows[0]),confirmed=await readback();if(confirmed.status!==first.status||confirmed.observedAt!==first.observedAt)throw fail();return confirmed;
 }
 return Object.freeze({admit,readback,...flags});
}
