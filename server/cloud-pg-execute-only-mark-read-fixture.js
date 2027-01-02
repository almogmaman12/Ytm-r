'use strict';
// LOCAL SYNTHETIC ONLY. Fixed role/schema; no network, runtime import, provider
// connection, signer or production admission. Fixture-only privileged insertion
// represents an already verified grant; it is NOT a proof protocol or a way
// for the application role to issue authority.
const crypto=require('node:crypto');
const schema='ytmr_pg_exec_fixture_v1',owner='ytmr_pg_exec_owner_v1',app='ytmr_pg_exec_app_v1';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const decimal=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const fields=['namespace','generation','authorityDigest','epoch','revision','headDigest','operationId','scope','readAt','receiptHandle','receiptDigest','nextHeadDigest','expiresAt'];
function grantDigest(g){
 if(!g||!fields.every(k=>Object.hasOwn(g,k))||!['namespace','generation','authorityDigest','headDigest','scope','receiptHandle','receiptDigest','nextHeadDigest'].every(k=>hex(g[k]))||
 !['epoch','revision'].every(k=>decimal(g[k]))||g.epoch==='0'||!uuid(g.operationId)||!Number.isSafeInteger(g.readAt)||g.readAt<=0||g.readAt>253402300739999||
 !Number.isSafeInteger(g.expiresAt)||g.expiresAt<=0||g.headDigest===g.nextHeadDigest)throw Error('Invalid synthetic grant');
 return sha(['ytmr-pg-execute-only-mark-read-v1',...fields.map(k=>String(g[k]))].join('|'));
}
const ddl=[
 "CREATE ROLE "+owner+" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS",
 "CREATE ROLE "+app+" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS",
 "CREATE SCHEMA "+schema+" AUTHORIZATION "+owner,
 "REVOKE ALL ON SCHEMA "+schema+" FROM PUBLIC",
 "SET ROLE "+owner,
 "CREATE TABLE "+schema+".guard (id integer PRIMARY KEY CHECK(id=1), namespace text NOT NULL,generation text NOT NULL,authority_digest text NOT NULL,phase text NOT NULL CHECK(phase IN ('active','frozen')),epoch bigint NOT NULL CHECK(epoch>0),revision bigint NOT NULL CHECK(revision>=0),head_digest text NOT NULL)",
 "CREATE TABLE "+schema+".ytmr_ops_prefs_v1 (scope text PRIMARY KEY,data jsonb NOT NULL)",
 "CREATE TABLE "+schema+".synthetic_grant (operation_id uuid PRIMARY KEY,namespace text NOT NULL,generation text NOT NULL,authority_digest text NOT NULL,epoch bigint NOT NULL,revision bigint NOT NULL,head_digest text NOT NULL,scope text NOT NULL,read_at bigint NOT NULL,receipt_handle text NOT NULL,receipt_digest text NOT NULL,next_head_digest text NOT NULL,expires_at bigint NOT NULL,grant_digest text NOT NULL)",
 "CREATE TABLE "+schema+".receipt (operation_id uuid PRIMARY KEY,grant_digest text NOT NULL,handle text UNIQUE NOT NULL,ciphertext text NOT NULL,result_revision bigint UNIQUE NOT NULL,result_head_digest text NOT NULL,result_digest text NOT NULL)",
 `CREATE FUNCTION ${schema}.mark_read(p_namespace text,p_generation text,p_authority text,p_epoch bigint,p_revision bigint,p_head text,p_operation uuid,p_scope text,p_read_at bigint,p_handle text,p_ciphertext text,p_next_head text,p_expires bigint)
 RETURNS TABLE(status text,operation_id uuid,revision text,head_digest text,receipt_handle text,result_digest text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,pg_temp
 AS $fn$
 DECLARE g ${schema}.guard%ROWTYPE; a ${schema}.synthetic_grant%ROWTYPE; r ${schema}.receipt%ROWTYPE;
 receipt_hash text; auth_hash text; out_data jsonb; changed int; at_ms bigint; result_hash text;
 BEGIN
  IF p_epoch IS NULL OR p_epoch<=0 OR p_revision IS NULL OR p_revision<0 OR p_revision=9223372036854775807
   OR p_operation IS NULL OR p_operation::text !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
   OR p_read_at IS NULL OR p_read_at<=0 OR p_read_at>253402300739999
   OR p_expires IS NULL OR p_expires<=0
   OR p_namespace IS NULL OR p_generation IS NULL OR p_authority IS NULL OR p_head IS NULL OR p_scope IS NULL OR p_handle IS NULL OR p_next_head IS NULL
   OR p_namespace !~ '^[a-f0-9]{64}$' OR p_generation !~ '^[a-f0-9]{64}$' OR p_authority !~ '^[a-f0-9]{64}$' OR p_head !~ '^[a-f0-9]{64}$'
   OR p_scope !~ '^[a-f0-9]{64}$' OR p_handle !~ '^[a-f0-9]{64}$' OR p_next_head !~ '^[a-f0-9]{64}$' OR p_head=p_next_head
   OR p_ciphertext IS NULL OR length(p_ciphertext)<40 OR length(p_ciphertext)>65576 OR p_ciphertext !~ '^[A-Za-z0-9+/]+={0,2}$'
   OR replace(encode(decode(p_ciphertext,'base64'),'base64'),E'\\n','')<>p_ciphertext THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  at_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
  IF at_ms>=p_expires OR p_expires-at_ms>30000 THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  receipt_hash:=encode(sha256(convert_to(p_ciphertext,'UTF8')),'hex');
  auth_hash:=encode(sha256(convert_to(concat_ws('|','ytmr-pg-execute-only-mark-read-v1',p_namespace,p_generation,p_authority,p_epoch::text,p_revision::text,p_head,p_operation::text,p_scope,p_read_at::text,p_handle,receipt_hash,p_next_head,p_expires::text),'UTF8')),'hex');
  SELECT * INTO STRICT g FROM ${schema}.guard WHERE id=1 FOR UPDATE;
  SELECT * INTO STRICT a FROM ${schema}.synthetic_grant x WHERE x.operation_id=p_operation FOR UPDATE;
  IF a.grant_digest<>auth_hash OR a.namespace<>p_namespace OR a.generation<>p_generation OR a.authority_digest<>p_authority OR a.epoch<>p_epoch OR a.revision<>p_revision OR a.head_digest<>p_head
   OR a.scope<>p_scope OR a.read_at<>p_read_at OR a.receipt_handle<>p_handle OR a.receipt_digest<>receipt_hash OR a.next_head_digest<>p_next_head OR a.expires_at<>p_expires
   OR g.namespace<>p_namespace OR g.generation<>p_generation OR g.authority_digest<>p_authority OR g.epoch<>p_epoch OR g.phase<>'active'
   THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  SELECT * INTO r FROM ${schema}.receipt x WHERE x.operation_id=p_operation;
  IF FOUND THEN
   IF r.grant_digest<>auth_hash OR r.handle<>p_handle OR r.ciphertext<>p_ciphertext OR r.result_revision<>p_revision+1 OR r.result_head_digest<>p_next_head
    OR g.revision<r.result_revision OR (g.revision=r.result_revision AND g.head_digest<>r.result_head_digest)
    OR floor(extract(epoch FROM clock_timestamp())*1000)>=p_expires THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
   RETURN QUERY SELECT 'synthetic_exact_historical_receipt'::text,p_operation,r.result_revision::text,r.result_head_digest,r.handle,r.result_digest;
   RETURN;
  END IF;
  IF g.revision<>p_revision OR g.head_digest<>p_head OR floor(extract(epoch FROM clock_timestamp())*1000)>=p_expires THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  INSERT INTO ${schema}.ytmr_ops_prefs_v1 AS pref(scope,data)
   VALUES(p_scope,jsonb_build_object('push',false,'documents',true,'calendar',true,'readAt',p_read_at))
   ON CONFLICT(scope) DO UPDATE SET data=jsonb_set(pref.data,'{readAt}',to_jsonb(GREATEST(COALESCE((pref.data->>'readAt')::bigint,0),p_read_at)))
   WHERE jsonb_typeof(pref.data)='object' AND COALESCE(jsonb_typeof(pref.data->'cloud'),'null') IN ('null','object')
    AND (CASE WHEN NOT (pref.data ? 'readAt') THEN true WHEN jsonb_typeof(pref.data->'readAt')='number' AND (pref.data->>'readAt') ~ '^[0-9]+$' THEN (pref.data->>'readAt')::numeric<=253402300739999 ELSE false END)
   RETURNING data INTO out_data;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 OR out_data IS NULL OR (out_data->>'readAt')::bigint<p_read_at THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  result_hash:=encode(sha256(convert_to(out_data::text,'UTF8')),'hex');
  INSERT INTO ${schema}.receipt(operation_id,grant_digest,handle,ciphertext,result_revision,result_head_digest,result_digest)
   VALUES(p_operation,auth_hash,p_handle,p_ciphertext,p_revision+1,p_next_head,result_hash);
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  UPDATE ${schema}.guard SET revision=p_revision+1,head_digest=p_next_head
   WHERE id=1 AND namespace=p_namespace AND generation=p_generation AND authority_digest=p_authority AND phase='active' AND epoch=p_epoch AND ${schema}.guard.revision=p_revision AND ${schema}.guard.head_digest=p_head;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 OR floor(extract(epoch FROM clock_timestamp())*1000)>=p_expires THEN RAISE EXCEPTION 'synthetic guarded operation unconfirmed'; END IF;
  RETURN QUERY SELECT 'synthetic_native_materialized'::text,p_operation,(p_revision+1)::text,p_next_head,p_handle,result_hash;
 END
 $fn$`,
 "REVOKE ALL ON ALL TABLES IN SCHEMA "+schema+" FROM PUBLIC",
 "REVOKE ALL ON FUNCTION "+schema+".mark_read(text,text,text,bigint,bigint,text,uuid,text,bigint,text,text,text,bigint) FROM PUBLIC",
 "GRANT USAGE ON SCHEMA "+schema+" TO "+app,
 "GRANT SELECT ON "+schema+".guard,"+schema+".ytmr_ops_prefs_v1 TO "+app,
 "GRANT EXECUTE ON FUNCTION "+schema+".mark_read(text,text,text,bigint,bigint,text,uuid,text,bigint,text,text,text,bigint) TO "+app,
 "RESET ROLE"
];
const prepareSql='INSERT INTO '+schema+'.synthetic_grant(operation_id,namespace,generation,authority_digest,epoch,revision,head_digest,scope,read_at,receipt_handle,receipt_digest,next_head_digest,expires_at,grant_digest) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)';
function syntheticGrantInsert(g){return Object.freeze({sql:prepareSql,params:[g.operationId,g.namespace,g.generation,g.authorityDigest,g.epoch,g.revision,g.headDigest,g.scope,String(g.readAt),g.receiptHandle,g.receiptDigest,g.nextHeadDigest,String(g.expiresAt),grantDigest(g)]});}
function markReadInvocation(g,ciphertext){if(typeof ciphertext!=='string'||sha(ciphertext)!==g.receiptDigest)throw Error('Invalid synthetic receipt');grantDigest(g);return Object.freeze({sql:'SELECT * FROM '+schema+'.mark_read($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',params:[g.namespace,g.generation,g.authorityDigest,g.epoch,g.revision,g.headDigest,g.operationId,g.scope,String(g.readAt),g.receiptHandle,ciphertext,g.nextHeadDigest,String(g.expiresAt)]});}
module.exports={ddl:Object.freeze(ddl),schema,owner,app,syntheticGrantInsert,markReadInvocation,grantDigest,productionEligible:false};
