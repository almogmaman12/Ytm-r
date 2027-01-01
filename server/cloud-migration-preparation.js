'use strict';
// Read-only preparation of an already verified legacy seal. No CAS,
// retirement, journal bootstrap, provider write or authority fallback API.
const {createPgBridgeCapture}=require('./cloud-pg-bridge-capture');
const {schemas,schemaVersion}=require('./cloud-portable');
const {isDeepStrictEqual}=require('node:util');
const TABLES=Object.keys(schemas).length;
const HOUR=3600000,hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>isDeepStrictEqual(a,b);
function createMigrationPreparation({db,loadLegacy,observedLegacyDigest,budget,now=Date.now,interval=6*HOUR,maxPages=192,maxDurationMs=10000}={}){
  if(typeof loadLegacy!=='function'||typeof observedLegacyDigest!=='function'||typeof budget!=='function'||!Number.isSafeInteger(interval)||interval<60000||
     !Number.isSafeInteger(maxPages)||maxPages<40||maxPages>256||!Number.isSafeInteger(maxDurationMs)||maxDurationMs<1000||maxDurationMs>15000)
    throw Error('Bounded preparation dependencies required');
  let lastAttempt=null,proof=null,inFlight=null;
  const hasBudget=()=>{try{return budget()===true;}catch{return false;}};
  const observed=legacy=>{try{const d=observedLegacyDigest(legacy);return hex(d)?d:null;}catch{return null;}};
  let report={status:'waiting_for_verified_pair',productionEligible:false};
  async function prepare(legacy){
    const start=now();
    // Caller must already be inside existing authority serialization after a
    // real checkpoint. This method never opens an idle or unknown provider.
    if(legacy?.ready!==true||legacy.tables!==TABLES||!hasBudget())return view(legacy);
    if(lastAttempt!==null&&(start<lastAttempt||start-lastAttempt<interval))return view(legacy);
    lastAttempt=start;proof=null;
    // Every expensive statement is budgeted; existing per-query timeouts apply.
    // The deadline stops further issuance, not an already-running SQL call.
    let remaining=maxPages;
    const allowed=()=>--remaining>=0&&now()>=start&&now()-start<=maxDurationMs&&hasBudget();
    // The existing primary witness reads are the only source of the raw
    // digest. Compare exact bytes (via SHA-256) at each existing locked
    // proof/readback; equal parsed state is insufficient. No extra D1 read.
    let rawDigest=null;
    async function exactRead(){
      const live=await loadLegacy(),digest=observed(live);
      if(!same(live,legacy)||!digest||rawDigest!==null&&digest!==rawDigest)throw Error('Exact legacy authority unconfirmed');
      rawDigest=digest;
      return live;
    }
    const capture=createPgBridgeCapture({db,loadLegacy:exactRead,budget:allowed});
    try{
      if(!allowed()||!same(await exactRead(),legacy))throw Error('Authority changed');
      const result=await capture.withSealedPair(legacy,async evidence=>{
        if(!allowed())throw Error('Budget reserved');
        const p=evidence.Neon.portable;
        if(!same(evidence.Neon.portable,evidence.Supabase.portable)||p.tables!==TABLES||
          p.schema!==schemaVersion||p.epoch!==String(legacy.epoch)||p.revision!==legacy.cursor||
          !hex(p.digest)||evidence.Neon.legacy.digest!==legacy.digest||evidence.Supabase.legacy.digest!==legacy.digest)
          throw Error('Pair mismatch');
        return structuredClone(p);
      });
      // Both PG commits must be acknowledged and the same exact witness
      // read back again. Proof is historical if the next generation changes.
      if(!allowed()||!same(await exactRead(),legacy)||!hex(rawDigest))throw Error('Authority changed');
      proof={legacy:structuredClone(legacy),portable:result,rawDigest};
      report={status:'pair_verified',checkedAt:now(),tables:TABLES,schema:schemaVersion,productionEligible:false};
    }catch{report={status:'pair_unconfirmed',checkedAt:now(),productionEligible:false};}
    return view(legacy);
  }
  function view(legacy){
    const rawDigest=observed(legacy);
    const current=!!proof&&same(proof.legacy,legacy)&&rawDigest===proof.rawDigest&&hasBudget()&&now()>=report.checkedAt&&now()-report.checkedAt<=60000;
    // Do not expose raw witnesses, data hashes, user data or writer grants.
    const at=now(),retryNotBefore=lastAttempt!==null&&Number.isSafeInteger(lastAttempt)&&Number.isSafeInteger(at)&&at>=lastAttempt&&at-lastAttempt<interval&&Number.isSafeInteger(lastAttempt+interval)?lastAttempt+interval:null;
    return {...report,status:report.status==='pair_verified'&&!current?'pair_historical':report.status,
      // Report only the passive existence/current binding, never raw bytes
      // or even the digest; a stale process observation is not authority.
      rawWitnessObserved:rawDigest!==null,rawWitnessSource:rawDigest!==null?legacy.source:null,exactPairWitnessVerified:current,
      ...(retryNotBefore!==null?{retryNotBefore}:{}),
      blockers:['remote_provider_qualification','independent_durable_journal','verified_legacy_fleet_retirement','verified_backup_and_runtime_cutover'],
      productionEligible:false};
  }
  return Object.freeze({prepare(input){
    if(!inFlight)inFlight=Promise.resolve().then(()=>prepare(structuredClone(input))).catch(()=>{proof=null;report={status:'pair_unconfirmed',productionEligible:false};return {...report};}).finally(()=>{inFlight=null;});
    return inFlight;
  },status:view});
}
module.exports={createMigrationPreparation};
