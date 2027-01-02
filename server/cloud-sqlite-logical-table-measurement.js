'use strict';
// Source-only distinct metric, NOT the existing measureTableStorage physical
// relation-byte operation. No automatic provider wake, production caller,
// unbounded scan, physical/quotas claim, or provider configuration.
const c=require('node:crypto');
const {schemas}=require('./cloud-portable');
const {validateCaptured}=require('./cloud-checkpoints');
const {createNativeProvider}=require('./cloud-native-provider');
const LIMIT=65,MAX_TABLES=18,TTL=15000;
const fail=()=>Object.assign(Error('Logical table measurement unconfirmed'),{code:'LOGICAL_MEASUREMENT_UNCONFIRMED'});
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
function tableNames(names){
 if(!Array.isArray(names)||!names.length||names.length>MAX_TABLES||Object.keys(names).length!==names.length||
    new Set(names).size!==names.length||!Array.from({length:names.length},(_,i)=>Object.hasOwn(names,i)&&typeof names[i]==='string'&&Object.hasOwn(schemas,names[i])).every(Boolean))throw fail();
 return Object.freeze([...names]);
}
const q=x=>'"'+x+'"'; // fixed schema identifiers only
const projection=name=>Object.keys(schemas[name].columns).map(k=>'COALESCE(length(CAST('+q(k)+' AS BLOB)),0)').join('+');
const batchFor=names=>names.map(name=>({sql:'SELECT CAST(count(*) AS TEXT) AS rows_sampled,CAST(COALESCE(sum(logical_bytes),0) AS TEXT) AS logical_bytes FROM (SELECT '+projection(name)+' AS logical_bytes FROM '+q(name)+' LIMIT ?1)',params:[String(LIMIT)]}));
// Passive alternative: logical portable serialized bytes from an ALREADY
// retained snapshot. Never call inventory/capture or fetch a provider here.
// The caller supplies an independently pinned expected digest. Integrity
// validation is not an authority/owner proof; explicitly label historical.
function measureRetainedLogicalTableBytes({captured,expectedDigest,names}={}){
 const list=tableNames(names);
 if(!hex(expectedDigest))throw fail();
 let snapshot;try{snapshot=validateCaptured(captured);}catch{throw fail();}
 if(snapshot.digest!==expectedDigest)throw fail();
 return Object.freeze({metric:'portable_canonical_row_utf8_bytes',quality:'integrity_checked_snapshot_only',checkpointDigest:expectedDigest,physicalBytes:null,
  nativeMeasurement:false,tables:Object.freeze(list.map(name=>{
   let count=0,total=0n;for(const {value} of snapshot.rows.get(name).values()){count++;total+=BigInt(Buffer.byteLength(JSON.stringify(value),'utf8'));}
   return Object.freeze({name,logicalBytes:total.toString(),quality:'exact_snapshot_logical',rows:count,physicalBytes:null});
  })),productionEligible:false});
}
function parseResult(rows,names){
 if(!Array.isArray(rows)||rows.length!==names.length)throw fail();
 return Object.freeze(names.map((name,i)=>{
  const r=rows[i];if(!Array.isArray(r)||r.length!==1||!exact(r[0],['rows_sampled','logical_bytes'])||!dec(r[0].rows_sampled)||!dec(r[0].logical_bytes))throw fail();
  const count=Number(r[0].rows_sampled);if(count>LIMIT||count===0&&r[0].logical_bytes!=='0')throw fail();
  // At the cap we deliberately do NOT claim exact total even if this table
  // happens to contain exactly 65 rows. It is a measured lower bound, never
  // extrapolated and never physical storage or a quota meter.
  return Object.freeze({name,logicalBytes:r[0].logical_bytes,rowsSampled:count,quality:count<LIMIT?'exact_bounded_logical':'measured_logical_lower_bound',physicalBytes:null});
 }));
}
function key(pem,digest){try{const k=c.createPublicKey(pem);if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==pem||sha(k.export({type:'spki',format:'der'}))!==digest)throw fail();return k;}catch{throw fail();}}
const pinFields=['provider','namespace','generation','authorityDigest','resourceDigest','qualificationPlanDigest','exclusionInventoryDigest','schemaDigest','admissionDigest','epoch','revision','validFrom','validThrough'];
// Separate *isolated-only* native measurement operator. The independent
// signer MUST verify an already active disposable exact binding, fixed native
// schema, approved synthetic data/value-size cap, no production/unrelated
// scope, authenticated quota reserves and that this call does not wake a
// sleeping provider. A signature test fixture is not real hosted evidence.
function createIsolatedSqliteLogicalMeasurement({pin,verificationKey,verificationKeyDigest,readAdmission,reserve,openTransport,clock=Date.now}={}){
 if(!exact(pin,pinFields)||!['Cloudflare D1','Turso'].includes(pin.provider)||!['namespace','generation','authorityDigest','resourceDigest','qualificationPlanDigest','exclusionInventoryDigest','schemaDigest','admissionDigest'].every(k=>hex(pin[k]))||pin.namespace===pin.generation||
 !dec(pin.epoch)||pin.epoch==='0'||!dec(pin.revision)||![pin.validFrom,pin.validThrough].every(Number.isSafeInteger)||pin.validFrom<=0||pin.validThrough<=pin.validFrom||pin.validThrough-pin.validFrom>60000||
 ![readAdmission,reserve,openTransport,clock].every(f=>typeof f==='function'))throw fail();
 const p=Object.freeze(Object.fromEntries(pinFields.map(k=>[k,pin[k]]))),pub=key(verificationKey,verificationKeyDigest);
 let started=false,high=0;const time=()=>{const now=clock();if(!Number.isSafeInteger(now)||now<high||now<p.validFrom||now>=p.validThrough)throw fail();high=now;return now;};
 const bounded=async fn=>{let timer;try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);}finally{clearTimeout(timer);}};
 async function measure(names){
  if(started)throw fail();
  const list=tableNames(names);started=true;
  try{
   const at=time(),challenge=Object.freeze({version:1,kind:'ytmr-isolated-sqlite-logical-measurement-v1',pin:p,names:list,metric:'sqlite_cast_blob_payload_bytes',
    rowsPerTable:LIMIT,scope:'already_active_disposable_only',nativeRequests:1,appStatements:list.length,nonce:c.randomBytes(32).toString('hex'),issuedAt:at,expiresAt:Math.min(at+TTL,p.validThrough)});
   const check=()=>{if(time()>=challenge.expiresAt)throw fail();};
   const proof=await bounded(()=>readAdmission(challenge));check();
   if(!exact(proof,['body','signature'])||proof.body!==JSON.stringify(challenge)||typeof proof.signature!=='string')throw fail();
   const sig=Buffer.from(proof.signature,'base64url');
   if(sig.length!==64||sig.toString('base64url')!==proof.signature||!c.verify(null,Buffer.from(proof.body),pub,sig))throw fail();
   // SQL row cap is a logical bound, NOT a promise of billing/native I/O
   // units. The separate provider-aware reserve includes native fence/control
   // statements, data size and actual provider meters before creating transport.
   if(await bounded(()=>reserve({provider:p.provider,resourceDigest:p.resourceDigest,requests:1,appStatements:list.length,
    maxLogicalSampleRows:LIMIT*list.length,maxControlStatements:10,requiresProviderSpecificMeterReservation:true}))!==true)throw fail();
   check();const cfg=await bounded(()=>openTransport(p));check();
   if(!cfg||cfg.provider!==p.provider||cfg.resourceDigest!==p.resourceDigest)throw fail();
   // No caller-supplied query strings. Native guard verifies exact lease
   // before and after the single fixed read batch, using the existing adapter.
   const native=createNativeProvider({provider:p.provider,...(p.provider==='Cloudflare D1'?{binding:cfg.binding}:{env:cfg.env,fetchImpl:cfg.fetchImpl})});
   const result=await native.read(p,batchFor(list));check();
   const tables=parseResult(result,list);
   return Object.freeze({metric:'sqlite_cast_blob_payload_bytes',physicalBytes:null,tables,scope:'isolated_native_read_only',nativeReadBatch:true,
    provider:p.provider,revision:p.revision,hostedQualificationComplete:false,productionEligible:false,authorityGranted:false,applicationAck:false});
  }catch{throw fail();}
 }
 return Object.freeze({measure,productionEligible:false});
}
// The actual retained runtime owns this current native adapter and lease;
 // there is no transport opening, grant renewal or generic SQL callback.
 // The caller must separately consume the signed fixed one-shot grant.
const retainedNativeResults=new WeakSet();
async function measureCurrentRetainedLogicalStorage({native,lease,names,verifyCurrent}={}){
 const list=tableNames(names);
 if(!lease||!['Cloudflare D1','Turso'].includes(lease.provider)||list.length!==1||list[0]!=='ytmr_devices_v1'||
   !require('./cloud-native-provider').isNativeRuntimeProvider(native,lease.provider)||typeof verifyCurrent!=='function'||verifyCurrent()!==true)throw fail();
 const tables=parseResult(await native.read(lease,batchFor(list)),list);
 if(verifyCurrent()!==true)throw fail();
 const out=Object.freeze({metric:'sqlite_cast_blob_payload_bytes',physicalBytes:null,tables,scope:'isolated_native_read_only',nativeReadBatch:true,
  provider:lease.provider,revision:lease.revision,hostedQualificationComplete:false,productionEligible:false,authorityGranted:false,applicationAck:false});
 retainedNativeResults.add(out);return out;
}
module.exports={createIsolatedSqliteLogicalMeasurement,measureRetainedLogicalTableBytes,measureCurrentRetainedLogicalStorage,
 isCurrentRetainedLogicalStorage:x=>retainedNativeResults.has(x)};
