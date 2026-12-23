'use strict';
const {Pool}=require('pg');
const {connection}=require('./supabase-postgres');
const crypto=require('node:crypto');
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
  return pool;
}
function endpoint(name,pool,observe){
  const schema=name==='Neon'?'public':'ytmr_live';
  async function transaction(fn){
    const start=Date.now();
    let c,failed=false;
    try{
      c=await pool.connect();
      await c.query("BEGIN; SET LOCAL search_path="+schema+"; SET LOCAL timezone='UTC'; SET LOCAL lock_timeout='6s'; SET LOCAL statement_timeout='12s'; SET LOCAL idle_in_transaction_session_timeout='25s'");
      const rows=async(sql,p)=>(await c.query(sql,p)).rows;
      const result=await fn(rows,c);
      await c.query('COMMIT');
      return result;
    }catch(e){
      failed=true;
      if(c)await c.query('ROLLBACK').catch(()=>{});
      throw e;
    }finally{
      if(c)c.release(failed);
      observe(name.toLowerCase(),Date.now()-start);
    }
  }
  async function init(){
    return transaction(async q=>{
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
  return {name,transaction,init};
}
async function guard(q){
  const [r]=await q('SELECT epoch::text,revision::text,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE');
  if(!r)throw Error('Missing guard');
  return {...r,epoch:Number(r.epoch)};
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
// Both guard rows stay locked throughout copy. Only changed relations move.
// The destination transaction rolls back in full on any missing or extra row.
async function copy(source,target,epoch,revision,allowCreate){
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
  const a=await hashes(source,tables),b=await hashes(target,tables);
  await target("UPDATE ytmr_writer_guard SET phase='copying' WHERE id=1");
  for(const t of tables){
    if(a[t.name]===b[t.name])continue;
    const table=ident(t.name);
    const [{payload}]=await source("SELECT coalesce(json_agg(r),'[]'::json)::text AS payload FROM "+table+" r");
    if(!payload||Buffer.byteLength(payload)>16777216)throw Error('Copy limit');
    await target('DELETE FROM '+table);
    await target('INSERT INTO '+table+' SELECT * FROM json_populate_recordset(NULL::'+table+',$1::json)',[payload]);
  }
  const digest=fingerprint(tables,a);
  if(fingerprint(dest,await hashes(target,tables))!==digest)throw Error('Verification failed');
  await target("UPDATE ytmr_writer_guard SET phase='standby',epoch=$1,revision=$2,digest=$3 WHERE id=1",[epoch,revision,digest]);
  return {digest,tables:tables.length,cursor:revision};
}
module.exports={poolFor,endpoint,guard,schemaOf,install,copy,verify};
