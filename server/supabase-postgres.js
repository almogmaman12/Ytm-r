'use strict';
// Supabase Root 2021 CA, https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
const ca=[...require('node:tls').rootCertificates,require('node:fs').readFileSync(require('node:path').join(__dirname,'supabase-ca.crt'),'utf8')];
const {Client}=require('pg');
function connection(url,session){
  const u=new URL(url);
  if(!['postgres:','postgresql:'].includes(u.protocol)||
    !/^(db\.[a-z0-9-]+\.supabase\.co|[a-z0-9-]+\.pooler\.supabase\.com)$/.test(u.hostname)||
    !['','5432','6543'].includes(u.port)||!u.username||!u.password)throw Error('Invalid Supabase endpoint');
  // A dedicated backup URL is self-contained and must never be elevated to postgres.
  if(u.username.startsWith('ytmr_backup.'))session=undefined;
  const target=session?new URL(session):u;
  if(session&&(!/^postgres\.[a-z0-9]{20}$/.test(target.username)||target.protocol!=='postgresql:'||target.password||
    !/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(target.hostname)||target.port!=='5432'||target.pathname!=='/postgres'||target.search||target.hash))throw Error('Invalid Supabase endpoint');
  return {host:target.hostname,port:Number(target.port||5432),user:decodeURIComponent(target.username),
    password:decodeURIComponent(u.password),database:decodeURIComponent(target.pathname.slice(1))||'postgres',
    ssl:{ca,rejectUnauthorized:true},connectionTimeoutMillis:5000,query_timeout:8000};
}
async function withSupabase(url,fn){
  const client=new Client(connection(url,url===process.env.SUPABASE_BACKUP_DATABASE_URL?undefined:process.env.SUPABASE_SESSION_ENDPOINT));
  client.on('error',()=>{});
  try{await client.connect();return await fn(client);}
  finally{await client.end().catch(()=>{});}
}

async function savePostgres(url,path,value,run){
  await withSupabase(url,async client=>{
    const sql=(q,p)=>run(()=>client.query(q,p));
    if(url!==process.env.SUPABASE_BACKUP_DATABASE_URL&&!client.user.startsWith('ytmr_backup.')){
      await sql('CREATE SCHEMA IF NOT EXISTS ytmr_private');
      await sql('CREATE TABLE IF NOT EXISTS ytmr_private.snapshots_v1 (slot text PRIMARY KEY,payload text NOT NULL,saved_at timestamptz NOT NULL DEFAULT now())');
    }
    await sql('BEGIN');
    try{
      await sql('INSERT INTO ytmr_private.snapshots_v1(slot,payload) VALUES ($1,$2) ON CONFLICT(slot) DO UPDATE SET payload=excluded.payload,saved_at=now()',[path,value]);
      const result=await sql('SELECT payload FROM ytmr_private.snapshots_v1 WHERE slot=$1',[path]);
      if(result.rows[0]?.payload!==value)throw Error('Snapshot verification failed');
      await sql('COMMIT');
    }catch(e){
      // A paused optional request budget must never prevent rollback.
      await client.query('ROLLBACK').catch(()=>{});
      throw e;
    }
  });
}
module.exports={connection,withSupabase,savePostgres};
