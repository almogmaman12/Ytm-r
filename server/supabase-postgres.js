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
  if(typeof path==='string'&&path.startsWith('native-receipt-history-v1:'))throw Error('Immutable receipt history slot');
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
// Only the existing dedicated backup role/schema. No DDL, broad role,
 // rotating slot upsert or replacement of any immutable history ciphertext.
function nativeReceiptHistoryDestinationDigest(url){
 const cfg=connection(url);
 if(!/^ytmr_backup\.[a-z0-9]{20}$/.test(cfg.user))throw Error('Native receipt preservation unavailable');
 return require('node:crypto').createHash('sha256').update(JSON.stringify(['ytmr-native-receipt-history-backup-destination-v1',cfg.host.toLowerCase(),String(cfg.port),cfg.database,cfg.user])).digest('hex');
}
async function preserveNativeReceiptHistoryPostgres(url,plan,run,current){
 const {isNativeReceiptPreservationPlan,SLOT_PREFIX,MAX_SLOTS}=require('./cloud-native-receipt-history-preservation');
 const {MAX_SEGMENT}=require('./cloud-native-receipt-archive-codec');
 if(!isNativeReceiptPreservationPlan(plan)||nativeReceiptHistoryDestinationDigest(url)!==plan.destinationDigest||typeof run!=='function'||typeof current!=='function'||current()!==true)throw Error('Native receipt preservation unconfirmed');
 const sql=(client,q,p)=>{if(current()!==true)throw Error('Native receipt preservation unavailable');return run(()=>client.query(q,p));};
 const exactRead=async client=>{
  const r=await sql(client,'SELECT CASE WHEN octet_length(payload)<=$2::int THEN payload END AS payload FROM ytmr_private.snapshots_v1 WHERE slot=$1',[plan.slot,MAX_SEGMENT]);
  const row=Array.isArray(r?.rows)&&r.rows.length===1?r.rows[0]:null;
  if(!row||Object.keys(row).length!==1||typeof row.payload!=='string'||Buffer.byteLength(row.payload)>MAX_SEGMENT)throw Error('Native receipt preservation unconfirmed');
  return {payload:row.payload,evidence:plan.verifyPayload(row.payload)};
 };
 let committed;
 await withSupabase(url,async client=>{
  if(!client.user.startsWith('ytmr_backup.'))throw Error('Native receipt preservation unavailable');
  await sql(client,'BEGIN');
  try{
   // Serialize this bounded, disjoint sidecar namespace only. The usual
   // rotating backup slots are not modified, locked or counted by the cap.
   await sql(client,"SELECT pg_advisory_xact_lock(hashtext('ytmr-native-receipt-history-preservation-v1'))");
   await sql(client,'INSERT INTO ytmr_private.snapshots_v1(slot,payload) SELECT $1,$2 WHERE (SELECT count(*) FROM (SELECT slot FROM ytmr_private.snapshots_v1 WHERE slot LIKE $3 LIMIT '+MAX_SLOTS+') n)<'+MAX_SLOTS+' ON CONFLICT(slot) DO NOTHING',[plan.slot,plan.payload,SLOT_PREFIX+'%']);
   committed=await exactRead(client);
   await sql(client,'COMMIT');
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
 });
 // No automatic retry on loss/ambiguity. If the captured source has
 // visibly advanced, do not even open the fresh destination connection.
 // Otherwise it must read the same exact immutable committed ciphertext.
 if(current()!==true)throw Error('Native receipt preservation unconfirmed');
 await withSupabase(url,async client=>{
  if(!client.user.startsWith('ytmr_backup.'))throw Error('Native receipt preservation unavailable');
  const retained=await exactRead(client);
  if(retained.payload!==committed.payload||current()!==true)throw Error('Native receipt preservation unconfirmed');
 });
 return Object.freeze({verified:true,slot:plan.slot,...committed.evidence});
}
module.exports={connection,withSupabase,savePostgres,nativeReceiptHistoryDestinationDigest,preserveNativeReceiptHistoryPostgres};
