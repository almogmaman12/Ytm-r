// Real hosted PostgreSQL baseline capture for one approved disposable
// survivor resource. This is deliberately narrower than full certification:
// no provider creation, DDL, raw mutation, owner issuance, app ACK or claim
// that server/server.js has completed 68 operations. No production imports.
import crypto from 'node:crypto';
import {Pool} from 'pg';
import supabase from './supabase-postgres.js';
import native from './cloud-native-provider.js';
import portable from './cloud-portable.js';
import {validateSingleSurvivorPlan} from './cloud-single-survivor-certification.mjs';
const fail=()=>Object.assign(Error('Isolated hosted PG capture unconfirmed'),{code:'HOSTED_PG_CAPTURE_UNCONFIRMED'});
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const int=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const tables=Object.keys(portable.schemas).sort();
const certName=x=>typeof x==='string'&&/^ytmr_cert_[a-f0-9]{16}$/.test(x);
function parseEndpoint(provider,url){
 try{
  const u=new URL(url);
  if(!['postgresql:','postgres:'].includes(u.protocol)||!u.username||!u.password||u.search||u.hash||!['','5432'].includes(u.port))throw fail();
  const user=decodeURIComponent(u.username),database=decodeURIComponent(u.pathname.slice(1));
  if(!/^[a-z0-9_]{1,63}$/.test(database))throw fail();
  if(provider==='Neon'){
   if(!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.neon\.tech$/.test(u.hostname)||!certName(user))throw fail();
   return {host:u.hostname,port:5432,user,password:decodeURIComponent(u.password),database,ssl:{rejectUnauthorized:true}};
  }
  if(provider==='Supabase'){
   // Dedicated role only, never postgres, ytmr_live, a production service
   // role or the transaction-pool endpoint. The selected project is pinned
   // independently below; a syntactically valid name does not prove isolation.
   const parts=user.split('.');
   if(parts.length>2||!certName(parts[0])||(parts.length===2&&!/^[a-z0-9]{20}$/.test(parts[1])))throw fail();
   return supabase.connection(url);
  }
  throw fail();
 }catch{throw fail();}
}
function publicKey(pem,digest){
 try{
  const k=crypto.createPublicKey(pem);
  if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==pem||
   sha(k.export({type:'spki',format:'der'}))!==digest)throw fail();
  return k;
 }catch{throw fail();}
}
export function createHostedPgSurvivorCapture({provider,plan,pins,connectionUrl,schema,expectedEndpointDigest,expectedRoleDigest,
 ownerPin,verificationKey,verificationKeyDigest,readScopeProof,reserve,clock=Date.now,elapsed=()=>performance.now()}={}){
 const p=validateSingleSurvivorPlan(plan,pins),planDigest=pins.expectedPlanDigest;
 const s=p.scenarios.find(x=>x.provider===provider);
 if(!['Neon','Supabase'].includes(provider)||!s||!certName(schema)||!hex(expectedEndpointDigest)||!hex(expectedRoleDigest)||
   ![readScopeProof,reserve,clock,elapsed].every(x=>typeof x==='function'))throw fail();
 const config=parseEndpoint(provider,connectionUrl);
 const endpointDigest=sha(JSON.stringify(['ytmr-hosted-pg-isolated-endpoint-v1',provider,config.host,String(config.port||5432),config.database,config.user,schema]));
 const principalName=config.user.split('.')[0];
 if(endpointDigest!==expectedEndpointDigest||sha(principalName)!==expectedRoleDigest||
    p.excludedResourceDigests.includes(endpointDigest)||p.excludedResourceDigests.includes(expectedRoleDigest))throw fail();
 const key=publicKey(verificationKey,verificationKeyDigest);
 const fields=['provider','namespace','resourceDigest','epoch','revision','validFrom','validThrough','digest'];
 if(!exact(ownerPin,fields)||ownerPin.provider!==provider||ownerPin.resourceDigest!==s.resources.appDatabase||
   ![ownerPin.namespace,ownerPin.digest].every(hex)||!int(ownerPin.epoch)||ownerPin.epoch==='0'||!int(ownerPin.revision)||
   !Number.isSafeInteger(ownerPin.validFrom)||!Number.isSafeInteger(ownerPin.validThrough)||ownerPin.validFrom>=ownerPin.validThrough||
   ownerPin.validThrough-ownerPin.validFrom>60000)throw fail();
 const owner=Object.freeze(Object.fromEntries(fields.map(k=>[k,ownerPin[k]])));
 let started=false,closed=false,high=0,mono=0;
 function time(){
  const at=clock(),m=elapsed();
  if(closed||!Number.isSafeInteger(at)||at<high||!Number.isFinite(m)||m<mono||at<p.windowStart||at>=p.windowEnd||
    at<owner.validFrom||at>=owner.validThrough){closed=true;throw fail();}
  high=at;mono=m;return at;
 }
 async function attest(){
  const issuedAt=time(),deadline=mono+30000;
  const request=Object.freeze({version:1,kind:'ytmr-hosted-pg-survivor-capture-v1',planDigest,
   provider,resources:s.resources,endpointDigest,roleDigest:expectedRoleDigest,schema,
   ownerDigest:sha(JSON.stringify(owner)),deniedProviders:['Neon','Supabase','Cloudflare D1','Turso'].filter(x=>x!==provider),
   nonce:crypto.randomBytes(32).toString('hex'),issuedAt,expiresAt:Math.min(issuedAt+30000,p.windowEnd,owner.validThrough)});
  const valid=()=>{if(time()>=request.expiresAt||mono>=deadline)throw fail();};
  // The signer independently checks exact provider project/database/role
  // metadata, no production resource alias, free-plan quota, denied-provider
  // credential removal AND actual egress enforcement, and native owner proof.
  // The signed challenge is NOT issued by the test runner.
  let timer;const ctl=new AbortController();
  try{
   const proof=await Promise.race([readScopeProof(request,{signal:ctl.signal}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);
   valid();
   if(!exact(proof,['body','signature'])||proof.body!==JSON.stringify(request)||typeof proof.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(proof.signature))throw fail();
   const sig=Buffer.from(proof.signature,'base64url');
   if(sig.length!==64||sig.toString('base64url')!==proof.signature||!crypto.verify(null,Buffer.from(proof.body),key,sig))throw fail();
   return valid;
  }finally{clearTimeout(timer);ctl.abort();}
 }
 async function capture(){
  if(started)throw fail();started=true;
  let pool,transactions=0;
  try{
   const initialValid=await attest();
   initialValid();
   if(await reserve({provider,resourceDigest:owner.resourceDigest,kind:'connection',connections:1})!==true)throw fail();
   // No caller-supplied pool, driver, arbitrary transport or default env
   // config. No connection to any other application database is constructed.
   pool=new Pool({...config,max:1,idleTimeoutMillis:1000,connectionTimeoutMillis:5000,query_timeout:8000});
   pool.on('error',()=>{});
   const transaction=async fn=>{
    const valid=initialValid;valid();
    if(++transactions>64||await reserve({provider,resourceDigest:owner.resourceDigest,kind:'native_capture_transaction',transactions:1,maxControlStatements:10})!==true)throw fail();
    valid();let c,failed=true;
    try{
     c=await pool.connect();valid();
     await c.query("BEGIN; SET LOCAL search_path="+schema+"; SET LOCAL timezone='UTC'; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='3s'");
     const {rows}=await c.query(`SELECT current_user AS role,current_schema() AS schema,current_database() AS database,
      pg_is_in_recovery() AS recovering,
      NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
      AND r.rolcanlogin AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
      AND has_schema_privilege(r.oid,current_schema(),'USAGE') AND NOT has_schema_privilege(r.oid,current_schema(),'CREATE')
      AND NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=ANY($1::text[])
        AND (pg_has_role(r.oid,c.relowner,'MEMBER') OR has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        OR has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES'))) AS narrow
      FROM pg_roles r WHERE r.rolname=current_user`,[tables]);
     const actual=rows[0];
     if(rows.length!==1||actual.role!==principalName||actual.schema!==schema||actual.database!==config.database||actual.recovering!==false||actual.narrow!==true)throw fail();
     // Only existing createNativeProvider.capture() receives this private
     // transaction. Reject any non-SELECT, multiple statement, or DML-like
     // string even if a future compiler changes. Native guard locks require
     // narrowly scoped lock privileges; the ordinary app tables are read-only.
     const result=await fn(async(sql,params)=>{
      valid();
      if(typeof sql!=='string'||!/^\s*SELECT\b/i.test(sql)||/;|--|\/\*|\b(?:INSERT|UPDATE|DELETE|TRUNCATE|COPY|ALTER|DROP|CREATE|INTO)\b/i.test(sql.replace(/FOR UPDATE/g,'')))throw fail();
      if(await reserve({provider,resourceDigest:owner.resourceDigest,kind:'native_capture_statement',statements:1})!==true)throw fail();
      valid();const r=await c.query(sql,params);valid();return r.rows;
     });
     valid();await c.query('COMMIT');failed=false;return result;
    }catch{if(c)await c.query('ROLLBACK').catch(()=>{});throw fail();}
    finally{if(c)c.release(failed);}
   };
   // Existing actual 18-table native inventory, exact guard and canonical
   // digest. No schema initialization or synthetic adapter substituted.
   const {digest,digests,count}=await native.createNativeProvider({provider,transaction}).capture(owner,()=>!closed&&transactions<64);
   time();
   if(digest!==owner.digest||Object.keys(digests).length!==18||!tables.every(t=>hex(digests[t])))throw fail();
   return Object.freeze({status:'isolated_hosted_native_baseline_verified',provider,digest,tableDigests:Object.freeze({...digests}),count,
    hostedSingleSurvivorCertified:false,productionEligible:false,authorityGranted:false,applicationAck:false});
  }catch{throw fail();}
  finally{closed=true;if(pool)await pool.end().catch(()=>{});}
 }
 return Object.freeze({capture,productionEligible:false});
}
