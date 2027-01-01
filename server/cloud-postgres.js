'use strict';
const {Pool}=require('pg');
const {connection}=require('./supabase-postgres');
const crypto=require('node:crypto');
const origins=new WeakMap(),beforeCallback=new WeakSet(),endpoints=new WeakMap(),poolResources=new WeakMap(),activeQueries=new WeakMap();
const isEndpoint=value=>{const known=value&&endpoints.get(value);return !!known&&known.name===value.name&&known.transaction===value.transaction;};
const endpointResourceDigest=value=>isEndpoint(value)?endpoints.get(value).resourceDigest??null:null;
const ownsActiveQuery=(endpoint,q)=>isEndpoint(endpoint)&&activeQueries.get(q)===endpoint;
const endpointLastCommittedAt=value=>isEndpoint(value)?endpoints.get(value).lastCommittedAt??null:null;
const failedBeforeCallback=e=>!!e&&typeof e==='object'&&beforeCallback.has(e);
function originOf(error){return error&&typeof error==='object'?origins.get(error):undefined;}
function markOrigin(error,name){if(error&&typeof error==='object'&&!origins.has(error))origins.set(error,name);}
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const valid=/^ytmr_[a-z0-9_]+_v[0-9]+$/;
const ident=s=>{
  if(!/^[a-z_][a-z0-9_]*$/.test(s))throw Error('Unexpected identifier');
  return '"'+s+'"';
};
function poolFor(name,env){
  let config;
  if(name==='Neon'){
    const u=new URL(env.DATABASE_URL);
    if(!/^postgres(ql)?:$/.test(u.protocol)||!u.hostname.endsWith('.neon.tech')||u.port&&u.port!=='5432')throw Error('Invalid primary');
    config={host:u.hostname,user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),
      database:decodeURIComponent(u.pathname.slice(1)),ssl:{rejectUnauthorized:true}};
  }else{
    config=connection(env.SUPABASE_REPLICA_DATABASE_URL);
    if(!/^ytmr_live\.[a-z0-9]{20}$/.test(config.user))throw Error('Restricted replica role required');
  }
  const pool=new Pool({...config,max:2,idleTimeoutMillis:20000,connectionTimeoutMillis:6000,query_timeout:15000});
  pool.on('error',()=>{});
  // Pin actual configured endpoint and restricted principal without exposing
  // URL/password. Physical supplier/restore qualification remains external.
  if(['Neon','Supabase'].includes(name))poolResources.set(pool,Object.freeze({name,digest:hash(JSON.stringify([
    'ytmr-native-pg-endpoint-resource-v1',name,config.host.toLowerCase(),String(config.port||5432),config.database,config.user
  ]))}));
  return pool;
}
function endpoint(name,pool,observe,store,{existing=false}={}){
  let nextSize=0;
  const schema=name==='Neon'?'public':'ytmr_live';
  async function transaction(fn,observeTraffic){
    const start=Date.now();
    let c,failed=false,entered=false;
    try{
      c=await pool.connect();
      // Sample the checked-out connection only, including BEGIN and COMMIT.
      // Never let optional telemetry affect a database outcome.
      let stream,read,written;
      if(typeof observeTraffic==='function')try{
        stream=c.connection?.stream;read=stream?.bytesRead;written=stream?.bytesWritten;
      }catch{stream=null;}
      await c.query("BEGIN; SET LOCAL search_path="+schema+"; SET LOCAL timezone='UTC'; SET LOCAL lock_timeout='6s'; SET LOCAL statement_timeout='12s'; SET LOCAL idle_in_transaction_session_timeout='25s'");
      const rows=async(sql,p)=>{
        try{return (await c.query(sql,p)).rows;}
        catch(e){markOrigin(e,name);throw e;}
      };
      entered=true;
      activeQueries.set(rows,api);
      let result;try{result=await fn(rows,c);}finally{activeQueries.delete(rows);}
      await c.query('COMMIT');
      endpoints.get(api).lastCommittedAt=Date.now();
      if(stream)try{
        const endRead=stream.bytesRead,endWritten=stream.bytesWritten;
        if(c.connection.stream===stream&&[read,written,endRead,endWritten].every(n=>Number.isSafeInteger(n)&&n>=0)&&
            endRead>read&&endWritten>written)observeTraffic(endRead-read+endWritten-written);
      }catch{/* absent counters leave elective comparison unavailable */}
      // Sample only on an already active connection, outside the committed
      // transaction. Diagnostics must never turn a success into a retry.
      if(store&&Date.now()>=nextSize){
        nextSize=Date.now()+3600000;
        try{
          const {rows:[row]}=await c.query({text:'SELECT pg_database_size(current_database()) AS bytes',query_timeout:1000});
          if(Number(row.bytes)>0){store.bytes=Number(row.bytes);store.sizeAt=Date.now();}
        }catch{failed=true;/* discard this connection after a diagnostic timeout */}
      }
      store?.activity?.();
      return result;
    }catch(e){
      markOrigin(e,name);failed=true;
      if(e&&typeof e==='object'&&originOf(e)===name){
        if(entered)beforeCallback.delete(e);else beforeCallback.add(e);
      }
      if(c)await c.query('ROLLBACK').catch(()=>{});
      throw e;
    }finally{
      if(c)c.release(failed);
      observe(name.toLowerCase(),Date.now()-start);
    }
  }
  async function init(){
    return transaction(async q=>{
      if(existing){await guard(q);return;}
      await q("CREATE TABLE IF NOT EXISTS ytmr_writer_guard (id int PRIMARY KEY,epoch bigint NOT NULL,phase text NOT NULL,revision bigint NOT NULL,digest text NOT NULL)");
      await q("INSERT INTO ytmr_writer_guard VALUES (1,$1,$2,0,'') ON CONFLICT DO NOTHING",
        name==='Neon'?[1,'active']:[0,'standby']);
      await q(`CREATE OR REPLACE FUNCTION ytmr_guard_write() RETURNS trigger LANGUAGE plpgsql
        SET search_path=${schema},pg_catalog AS $guard$
        BEGIN
          IF EXISTS (SELECT FROM ytmr_writer_guard WHERE id=1 AND phase='copying') THEN RETURN NULL; END IF;
          UPDATE ytmr_writer_guard SET revision=revision+1,digest=''
            WHERE id=1 AND phase='active' AND epoch::text=current_setting('ytmr.writer_epoch',true);
          IF NOT FOUND THEN RAISE EXCEPTION 'fenced' USING ERRCODE='P0001'; END IF;
          RETURN NULL;
        END $guard$`);
    });
  }
  const api={name,transaction,init};const resource=poolResources.get(pool);endpoints.set(api,{name,transaction,resourceDigest:resource?.name===name?resource.digest:null});return api;
}
async function guard(q){
  const rows=await q('SELECT epoch::text,revision::text,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE');
  const r=rows?.[0];
  if(!r)throw Error('Missing guard');
  // Legacy witness epochs are JSON safe integers. Do not let NaN, rounded
  // wide epochs, unknown phases, duplicate rows or malformed revision/digest
  // become an implicitly fenced peer after a cold start.
  const int=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x);
  const epoch=int(r.epoch)?Number(r.epoch):NaN;
  const validDigest=typeof r.digest==='string'&&/^[a-f0-9]{64}$/.test(r.digest);
  if(rows.length!==1||!Number.isSafeInteger(epoch)||epoch<0||!int(r.revision)||BigInt(r.revision)>9223372036854775807n||
    !['active','standby','frozen','copying'].includes(r.phase)||
    (epoch===0&&(r.phase!=='standby'||r.revision!=='0'||r.digest!==''))||
    (epoch>0&&(r.phase==='active'||r.phase==='copying'?r.digest!==''&&!validDigest:!validDigest)))
    throw Error('Conflicting database fence');
  return {...r,epoch};
}
async function schemaOf(q){
  const tables=await q(`SELECT c.relname AS name,
    (SELECT string_agg(quote_ident(a.attname)||' '||format_type(a.atttypid,a.atttypmod)||
      CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END||
      coalesce(' DEFAULT '||pg_get_expr(d.adbin,d.adrelid),''),', ' ORDER BY a.attnum)
     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
     WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
    (SELECT string_agg(pg_get_constraintdef(k.oid),', ' ORDER BY pg_get_constraintdef(k.oid))
     FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype IN ('p','u','c','f')) AS constraints,
    (SELECT string_agg(a.attname,',' ORDER BY x.pos)
     FROM pg_constraint k CROSS JOIN LATERAL unnest(k.conkey) WITH ORDINALITY x(num,pos)
     JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=x.num
     LEFT JOIN pg_collation coll ON coll.oid=a.attcollation
     WHERE k.conrelid=c.oid AND k.contype='p'
     HAVING bool_and(a.attname ~ '^[a-z_][a-z0-9_]*$'
       AND a.atttypid IN ('text'::regtype,'uuid'::regtype,'date'::regtype,'smallint'::regtype,'integer'::regtype,'bigint'::regtype)
       AND coalesce(coll.collisdeterministic,true))) AS key_columns,
    EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='ytmr_fence' AND t.tgenabled='O'
      AND t.tgfoid='ytmr_guard_write()'::regprocedure) AS guarded
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND c.relkind='r' AND c.relname ~ '^ytmr_[a-z0-9_]+_v[0-9]+$' ORDER BY c.relname COLLATE "C"`);
  for(const t of tables){
    if(!valid.test(t.name)||!t.constraints?.includes('PRIMARY KEY')||/;|--|\/\*|FOREIGN KEY/.test(t.columns+' '+t.constraints))throw Error('Unsupported schema');
  }
  return tables;
}
async function install(q,tables){
  for(const t of tables)if(!t.guarded){
    await q('CREATE TRIGGER ytmr_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON '+ident(t.name)+' FOR EACH STATEMENT EXECUTE FUNCTION ytmr_guard_write()');
  }
}
async function hashes(q,tables){
  if(!tables.length)throw Error('No application tables');
  const [r]=await q('SELECT '+tables.map(t=>`(SELECT encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h COLLATE "C"),''),'UTF8')),'hex')
    FROM (SELECT encode(sha256(convert_to(to_jsonb(x)::text,'UTF8')),'hex') h FROM ${ident(t.name)} x) a) AS ${ident(t.name)}`).join(','));
  return r;
}
const signature=tables=>JSON.stringify(tables.map(({name,columns,constraints})=>[name,columns,constraints]));
const fingerprint=(tables,rows)=>hash(signature(tables)+JSON.stringify(tables.map(t=>rows[t.name])));
async function verify(q,state){
  const tables=await schemaOf(q);
  if(tables.some(t=>!t.guarded)||fingerprint(tables,await hashes(q,tables))!==state.digest)throw Error('Verification failed');
}

const BATCH_ROWS=512;
const MAX_PAYLOAD=16*1024*1024;
const MAX_MANIFEST_ROWS=8192;
const MAX_MANIFEST_BYTES=2*1024*1024;
const EMPTY_TABLE=hash('');
const digestSql=expression=>"encode(sha256(convert_to("+expression+",'UTF8')),'hex')";
const batches=(rows,size)=>Array.from({length:Math.ceil(rows.length/size)},(_,i)=>rows.slice(i*size,(i+1)*size));

function manifestSql(table,keys){
  // Keep key JSON as text in Node. Parsing a key through JavaScript numbers
  // would change bigint values before the typed PostgreSQL join.
  const key='jsonb_build_object('+keys.flatMap(k=>["'"+k+"'",'r.'+ident(k)]).join(',')+')::text';
  return 'SELECT key, left('+digestSql('key')+',2) AS bucket, digest FROM (SELECT '+key+
    ' AS key, '+digestSql('to_jsonb(r)::text')+' AS digest FROM '+table+' r) entries';
}

async function buckets(query,manifest){
  return query(`SELECT bucket, ${digestSql("string_agg(digest,'' ORDER BY key COLLATE \"C\")")} AS digest
    FROM (${manifest}) records GROUP BY bucket`);
}

// The two guarded connections can scan in parallel. Exchange compact bucket
// hashes first and send key inventories only for mismatched buckets.
async function delta(source,target,table,keys,stats){
  const manifest=manifestSql(table,keys);
  const [left,right]=await Promise.all([buckets(source,manifest),buckets(target,manifest)]);
  // Initial copy or complete deletion has no rows to preserve.
  if(!left.length||!right.length)return null;
  const a=new Map(left.map(({bucket,digest})=>[bucket,digest]));
  const b=new Map(right.map(({bucket,digest})=>[bucket,digest]));
  const differing=[...new Set([...a.keys(),...b.keys()])].filter(k=>a.get(k)!==b.get(k));
  if(!differing.length)return null;
  const sql=`SELECT CASE WHEN count(*)<=${MAX_MANIFEST_ROWS}
      AND coalesce(sum(octet_length(row_to_json(entries)::text)),0)+count(*)+2<=${MAX_MANIFEST_BYTES}
      AND coalesce(max(octet_length(key)),0)<=16384
    THEN coalesce(json_agg(entries),'[]'::json)::text END AS payload
    FROM (SELECT key,digest FROM (${manifest}) records
      WHERE bucket=ANY($1::text[]) LIMIT ${MAX_MANIFEST_ROWS+1}) entries`;
  const [from,to]=await Promise.all([source(sql,[differing]),target(sql,[differing])].map(async result=>{
    const [{payload}]=await result;
    if(!payload||Buffer.byteLength(payload)>MAX_MANIFEST_BYTES)return null;
    stats.manifestPayloadBytes+=Buffer.byteLength(payload);
    return JSON.parse(payload);
  }));
  if(!from||!to)return null;
  const outgoing=new Map(to.map(({key,digest})=>[key,digest]));
  const incoming=new Map(from.map(({key,digest})=>[key,digest]));
  return {
    remove:to.map(x=>x.key).filter(key=>incoming.get(key)!==outgoing.get(key)),
    insert:from.map(x=>x.key).filter(key=>incoming.get(key)!==outgoing.get(key))
  };
}

async function applyDelta(source,target,table,keys,{remove,insert},stats){
  const typedKeys='jsonb_populate_recordset(NULL::'+table+',$1::jsonb) k';
  const match=keys.map(k=>'r.'+ident(k)+'=k.'+ident(k)).join(' AND ');
  const encode=rows=>'['+rows.join(',')+']';
  // Clear every changed old key before inserting. This lets two source rows
  // exchange a UNIQUE value across batches without touching unchanged rows.
  for(const rows of batches(remove,BATCH_ROWS)){
    const keyPayload=encode(rows);
    await target('DELETE FROM '+table+' r USING '+typedKeys+' WHERE '+match,[keyPayload]);
    stats.deleteKeyPayloadBytes+=Buffer.byteLength(keyPayload);
  }
  async function insertBatch(rows){
    const lookup=encode(rows);
    const [{payload,count}]=await source(`SELECT CASE WHEN coalesce(sum(octet_length(row)),0)+count(*)+2<=${MAX_PAYLOAD}
      THEN '['||coalesce(string_agg(row,','),'')||']' END AS payload,count(*)
      FROM (SELECT row_to_json(r)::text AS row FROM ${table} r JOIN ${typedKeys} ON ${match}) batch`,[lookup]);
    // Count each successful lookup, including a lookup that must split.
    // These are logical request JSON bytes, not provider-billed transfer.
    stats.sourceLookupKeyPayloadBytes+=Buffer.byteLength(lookup);
    if(Number(count)!==rows.length)throw Error('Missing incremental rows');
    if(!payload||Buffer.byteLength(payload)>MAX_PAYLOAD){
      if(rows.length===1)throw Error('Copy limit');
      const middle=Math.ceil(rows.length/2);
      await insertBatch(rows.slice(0,middle));
      await insertBatch(rows.slice(middle));
      return;
    }
    await target('INSERT INTO '+table+' SELECT * FROM json_populate_recordset(NULL::'+table+',$1::json)',[payload]);
    stats.rowPayloadBytes+=Buffer.byteLength(payload);
  }
  for(const rows of batches(insert,BATCH_ROWS))await insertBatch(rows);
}

async function replaceTable(source,target,table,stats){
  const [{payload}]=await source(`SELECT CASE WHEN coalesce(sum(octet_length(row)),0)+count(*)+2<=${MAX_PAYLOAD}
    THEN '['||coalesce(string_agg(row,','),'')||']' END AS payload
    FROM (SELECT row_to_json(r)::text AS row FROM ${table} r) records`);
  if(!payload||Buffer.byteLength(payload)>MAX_PAYLOAD)throw Error('Copy limit');
  await target('DELETE FROM '+table);
  await target('INSERT INTO '+table+' SELECT * FROM json_populate_recordset(NULL::'+table+',$1::json)',[payload]);
  stats.rowPayloadBytes+=Buffer.byteLength(payload);
}

// Both guard rows stay locked throughout copy. Only changed relations move.
// The destination transaction rolls back in full on any missing or extra row.
async function copy(source,target,epoch,revision,allowCreate,stats={}){
  stats.incremental=stats.full=0;
  // Explicit logical JSON payload sizes only. No provider wire protocol,
  // connection/TLS, hash/schema scans, result framing, or billing estimate.
  stats.rowPayloadBytes=stats.deleteKeyPayloadBytes=stats.manifestPayloadBytes=stats.sourceLookupKeyPayloadBytes=0;
  const tables=await schemaOf(source);
  await install(source,tables);
  const before=await schemaOf(target);
  for(const t of tables)if(!before.some(x=>x.name===t.name)){
    if(!allowCreate)throw Error('Missing original table');
    await target('CREATE TABLE '+ident(t.name)+' ('+t.columns+', '+t.constraints+')');
    await target('ALTER TABLE '+ident(t.name)+' ENABLE ROW LEVEL SECURITY');
  }
  const dest=await schemaOf(target);
  if(signature(dest)!==signature(tables))throw Error('Schema mismatch');
  await install(target,dest);
  const [a,b]=await Promise.all([hashes(source,tables),hashes(target,tables)]);
  const changed=tables.filter(t=>a[t.name]!==b[t.name]);
  await target("UPDATE ytmr_writer_guard SET phase='copying' WHERE id=1");
  for(const t of changed){
    const table=ident(t.name);
    const keys=t.key_columns?.split(',');
    const diff=a[t.name]!==EMPTY_TABLE&&b[t.name]!==EMPTY_TABLE&&
      keys?.every(k=>/^[a-z_][a-z0-9_]*$/.test(k))&&dest.find(x=>x.name===t.name)?.key_columns===t.key_columns
      ?await delta(source,target,table,keys,stats):null;
    stats[diff?'incremental':'full']++;
    if(diff)await applyDelta(source,target,table,keys,diff,stats);
    else await replaceTable(source,target,table,stats);
  }
  const digest=fingerprint(tables,a);
  if(fingerprint(dest,await hashes(target,tables))!==digest)throw Error('Verification failed');
  await target("UPDATE ytmr_writer_guard SET phase='standby',epoch=$1,revision=$2,digest=$3 WHERE id=1",[epoch,revision,digest]);
  return {digest,tables:tables.length,cursor:revision};
}
module.exports={originOf,failedBeforeCallback,poolFor,endpoint,isEndpoint,endpointResourceDigest,endpointLastCommittedAt,ownsActiveQuery,guard,schemaOf,install,copy,verify};
