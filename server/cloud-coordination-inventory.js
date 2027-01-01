'use strict';
// Explicit, bounded read-only coordination catalog inventory. No app rows,
// raw witness, DDL, storage provision, credential access, automatic probe,
// election or authority grant. Call from authenticated owner report only.
const {isEndpoint,endpointResourceDigest,endpointLastCommittedAt}=require('./cloud-postgres');
const {d1EndpointIdentity}=require('./cloudflare-d1');
const PG_SQL=`WITH n AS (
 SELECT oid,nspowner,nspacl FROM pg_namespace WHERE nspname='ytmr_coordination_private'
), a AS (
 SELECT c.oid,c.relowner,c.relkind FROM pg_class c JOIN n ON c.relnamespace=n.oid WHERE c.relname='acceptor_state'
), l AS (
 SELECT c.oid,c.relowner,c.relkind FROM pg_class c JOIN n ON c.relnamespace=n.oid WHERE c.relname='accepted_head_log'
), r AS (
 SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls AS elevated FROM pg_roles WHERE rolname=current_user
)
SELECT pg_is_in_recovery() AS recovering,current_setting('transaction_read_only') AS read_only,
 (SELECT elevated FROM r) AS role_elevated,
 EXISTS(SELECT 1 FROM n) AS schema_present,
 COALESCE((SELECT pg_has_role(current_user,nspowner,'MEMBER') FROM n),false) AS schema_owner_member,
 COALESCE((SELECT has_schema_privilege(current_user,oid,'USAGE') FROM n),false) AS schema_usage,
 COALESCE((SELECT has_schema_privilege(current_user,oid,'CREATE,USAGE WITH GRANT OPTION') FROM n),false) AS schema_create,
 EXISTS(SELECT 1 FROM a) AS acceptor_present,
 COALESCE((SELECT relkind='r' FROM a),false) AS acceptor_table,
 COALESCE((SELECT pg_has_role(current_user,relowner,'MEMBER') FROM a),false) AS acceptor_owner_member,
 COALESCE((SELECT has_table_privilege(current_user,oid,'SELECT') FROM a),false) AS acceptor_select,
 COALESCE((SELECT EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=a.oid AND x.attnum>0 AND NOT x.attisdropped AND x.attname='state_raw' AND has_column_privilege(current_user,a.oid,x.attnum,'UPDATE')) FROM a),false) AS state_update,
 COALESCE((SELECT has_table_privilege(current_user,oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,SELECT WITH GRANT OPTION') OR EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=a.oid AND x.attnum>0 AND NOT x.attisdropped AND has_column_privilege(current_user,a.oid,x.attnum,'UPDATE WITH GRANT OPTION')) FROM a),false) AS acceptor_broad,
 COALESCE((SELECT EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=a.oid AND x.attnum>0 AND NOT x.attisdropped AND x.attname<>'state_raw' AND has_column_privilege(current_user,a.oid,x.attnum,'UPDATE')) FROM a),false) AS other_column_update,
 EXISTS(SELECT 1 FROM l) AS log_present,
 COALESCE((SELECT relkind='r' FROM l),false) AS log_table,
 COALESCE((SELECT pg_has_role(current_user,relowner,'MEMBER') FROM l),false) AS log_owner_member,
 COALESCE((SELECT has_table_privilege(current_user,oid,'SELECT') FROM l),false) AS log_select,
 COALESCE((SELECT has_table_privilege(current_user,oid,'INSERT') FROM l),false) AS log_insert,
 COALESCE((SELECT has_table_privilege(current_user,oid,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION') OR EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=l.oid AND x.attnum>0 AND NOT x.attisdropped AND has_column_privilege(current_user,l.oid,x.attnum,'UPDATE')) FROM l),false) AS log_broad,
 pg_database_size(current_database())::text AS database_bytes`;
const D1_DDL='CREATE TABLE coordination_private_acceptor_state (slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL) WITHOUT ROWID';
const D1_SQL=`SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_writer_v1') AS legacy_witness_table,
 EXISTS(SELECT 1 FROM sqlite_schema WHERE lower(name)='coordination_private_acceptor_state') AS coordination_present,
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='coordination_private_acceptor_state' AND tbl_name=name AND sql=?) AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE lower(tbl_name)='coordination_private_acceptor_state' AND (type='trigger' OR (type='index' AND sql IS NOT NULL))) AS coordination_exact`;
const PG_BOOL=['recovering','role_elevated','schema_present','schema_owner_member','schema_usage','schema_create','acceptor_present','acceptor_table','acceptor_owner_member','acceptor_select','state_update','acceptor_broad','other_column_update','log_present','log_table','log_owner_member','log_select','log_insert','log_broad'];
const DOMAINS=['Neon','Supabase','Cloudflare D1'];
const fresh=(status,reason)=>Object.freeze({status,reason,productionEligible:false});
function pgReport(rows){
 const r=rows?.[0];if(!Array.isArray(rows)||rows.length!==1||!r||PG_BOOL.some(k=>typeof r[k]!=='boolean')||typeof r.database_bytes!=='string'||!/^\d{1,20}$/.test(r.database_bytes)||r.recovering||r.read_only!=='off')return fresh('unconfirmed','native_primary_unconfirmed');
 const narrow=r.schema_present&&r.schema_usage&&!r.schema_create&&!r.schema_owner_member&&!r.role_elevated&&r.acceptor_present&&r.acceptor_table&&!r.acceptor_owner_member&&r.acceptor_select&&r.state_update&&!r.acceptor_broad&&!r.other_column_update&&r.log_present&&r.log_table&&!r.log_owner_member&&r.log_select&&r.log_insert&&!r.log_broad;
 return Object.freeze({status:'observed',nativePrimary:true,schema:r.schema_present?'present':'absent',
  acceptor:r.acceptor_present?r.acceptor_table?'table_present':'conflict':'absent',
  acceptedHeadLog:r.log_present?r.log_table?'table_present':'conflict':'absent',
  runtimeRole:r.role_elevated||r.schema_owner_member||r.acceptor_owner_member||r.log_owner_member||r.schema_create?'elevated_or_owner_member':'no_elevated_flags_observed',
  narrowEffectivePrivilegesObserved:narrow,publicAclAuditConfirmed:false,roleQualificationConfirmed:false,
  // Catalog/privilege observation is NOT a qualified native role, DDL,
  // account entitlement, immutable membership or hosted authority proof.
  databaseBytes:Number(r.database_bytes)<=Number.MAX_SAFE_INTEGER?Number(r.database_bytes):null,
  completeAccountEntitlementVerified:false,productionEligible:false});
}
function d1Report(rows){
 const r=rows?.[0];if(!Array.isArray(rows)||rows.length!==1||!r||!['legacy_witness_table','coordination_present','coordination_exact'].every(k=>[0,1].includes(r[k]))||r.coordination_exact&&!r.coordination_present)return fresh('unconfirmed','native_primary_unconfirmed');
 return Object.freeze({status:'observed',nativePrimary:true,legacyWitnessTable:r.legacy_witness_table?'present':'absent',
  acceptor:r.coordination_present?r.coordination_exact?'exact_table_present':'conflict':'absent',
  scope:'existing_account_role_not_qualified',productionEligible:false});
}
function createCoordinationInventory({db,d1,admit,meterD1,now=Date.now}={}){
 if(typeof admit!=='function'||typeof now!=='function')throw Error('Coordination inventory admission required');
 let lastAttempt=null,busy=false;
 const blocked=reason=>Object.freeze({status:'blocked',reason,providers:Object.freeze(Object.fromEntries(DOMAINS.map(x=>[x,fresh('not_checked',reason)]))),productionEligible:false,authorityGranted:false});
 // The caller supplies router-owned current provider and an owner verifier;
 // user requests cannot supply provider choice, SQL, credentials or quota.
 async function inspect(activeProvider,verifyOwner){
  if(busy||typeof verifyOwner!=='function'||verifyOwner()!==true||!['Neon','Supabase'].includes(activeProvider))return blocked('owner_or_router_unavailable');
  const at=now();if(!Number.isSafeInteger(at)||at<=0||lastAttempt!==null&&(at<lastAttempt||at-lastAttempt<300000))return blocked('cooldown');
  busy=true;
  const providers={Neon:fresh('not_checked','no_neon_wake'),Supabase:fresh('not_checked','standby_not_probed'),'Cloudflare D1':fresh('not_checked','reserve_or_readiness_unconfirmed')};
  const allowed=provider=>verifyOwner()===true&&admit(provider,activeProvider)===true;
  try{
   // Current scope explicitly forbids waking/probing Neon. Only the
   // already recently used current Supabase endpoint may be inspected.
   const pg=db?.Supabase,last=endpointLastCommittedAt(pg);
   const pgAllowed=activeProvider==='Supabase'&&isEndpoint(pg)&&!!endpointResourceDigest(pg)&&Number.isSafeInteger(last)&&at>=last&&at-last<=30000&&allowed('Supabase');
   const d1Allowed=!!d1EndpointIdentity(d1)&&typeof meterD1==='function'&&allowed('Cloudflare D1');
   if(!pgAllowed&&!d1Allowed)return blocked('reserve_or_readiness_unconfirmed');
   lastAttempt=at; // relay-wide, not reset by reconnect/phone change
   if(pgAllowed&&allowed('Supabase')){
    try{providers.Supabase=pgReport(await pg.transaction(async q=>{await q("SET LOCAL statement_timeout='2s'");return q(PG_SQL);}));}
    catch{providers.Supabase=fresh('unconfirmed','metadata_unavailable');}
   }else if(activeProvider==='Supabase')providers.Supabase=fresh('not_checked','recent_activity_or_reserve_unconfirmed');
   if(d1Allowed&&allowed('Cloudflare D1')){
    // Exactly one native primary metadata SELECT; no dummy write fallback.
    try{providers['Cloudflare D1']=d1Report(await meterD1(()=>d1(D1_SQL,[D1_DDL],true)));}
    catch{providers['Cloudflare D1']=fresh('unconfirmed','metadata_unavailable');}
   }
   if(verifyOwner()!==true)return blocked('owner_unavailable');
   for(const provider of ['Supabase','Cloudflare D1'])if(providers[provider].status==='observed'&&!allowed(provider))
    providers[provider]=fresh('not_checked','readiness_changed');
   return Object.freeze({status:'partial_metadata',checkedAt:at,providers:Object.freeze(providers),productionEligible:false,authorityGranted:false,hostedQualificationComplete:false});
  }finally{busy=false;}
 }
 return Object.freeze({inspect});
}
module.exports={createCoordinationInventory};
