'use strict';
const crypto=require('crypto');
const {confirmCompanionBackupDeletion,backupMonotonicWhere,confirmCompanionBackupPut}=require('./cloud-operations');
const MAX=16384;
function createCompanionBackup(query, code, secure, operations=null,{schemaInitializer=null,now=Date.now,nativeBackupDeleteReceipts=null}={}) {
  if(nativeBackupDeleteReceipts!==null&&!require('./cloud-native-backup-delete-receipt').isNativeBackupDeleteReceipts(nativeBackupDeleteReceipts))throw Error('Native backup deletion unavailable');
  const seen=new Map(), limits=new Map();
  const prune=()=>{const now=Date.now();for(const [k,v] of seen)if(v<now)seen.delete(k);for(const [k,v] of limits)if(v.until<now)limits.delete(k);};
  const replyBody=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body);};
  const reply=(res,status,obj)=>replyBody(res,status,JSON.stringify(obj));
  const validEnvelope=value=>typeof value==='string'&&value.length<=12000&&/^[A-Za-z0-9+/=]+$/.test(value);
  // C# GetInt64 expects a JSON number, so preserve a validated decimal
  // integer's wire syntax without ever rounding through a JS Number.
  function exactTimestamp(value){
    if(typeof value!=='string'&&(typeof value!=='number'||!Number.isSafeInteger(value)))throw Error('Invalid timestamp precision');
    const raw=String(value);
    if(!/^(0|[1-9]\d{0,18})$/.test(raw)||BigInt(raw)>9223372036854775807n)throw Error('Invalid backup timestamp');
    return raw;
  }
  function checkedBackupRow(rows,room){
    const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==3||
      !['room','envelope','updated'].every(key=>Object.hasOwn(row,key))||row.room!==room||!validEnvelope(row.envelope)||
      typeof row.updated!=='string')throw Error('Backup outcome unconfirmed');
    return {envelope:row.envelope,updated:exactTimestamp(row.updated)};
  }
  async function init(){if(schemaInitializer){if(!operations)throw Error('Provider operations required');await schemaInitializer();return;}if(query)await query('CREATE TABLE IF NOT EXISTS ytmr_companion_backup_v1 (room text PRIMARY KEY, envelope text NOT NULL, updated bigint NOT NULL)');}
  async function handle(req,res){
    if(req.method!=='POST')return reply(res,405,{error:'method'});
    if((!query&&!operations)||!secure())return reply(res,503,{error:'Cloud backup unavailable'});
    let chunks=[],size=0;
    try{
      for await(const chunk of req){size+=chunk.length;if(size>MAX){reply(res,413,{error:'too large'});return;}chunks.push(chunk);}
      const body=Buffer.concat(chunks),receivedAt=now(),ts=String(req.headers['x-ytmr-time']||''),nonce=String(req.headers['x-ytmr-nonce']||''),proof=String(req.headers['x-ytmr-proof']||'');
      if(!Number.isSafeInteger(receivedAt)||receivedAt<0||!/^\d{13}$/.test(ts)||Math.abs(receivedAt-Number(ts))>120000||! /^[a-f0-9]{32}$/.test(nonce)||! /^[a-f0-9]{64}$/.test(proof))return reply(res,401,{error:'authentication'});
      const hash=crypto.createHash('sha256').update(body).digest('hex');
      const expected=crypto.createHmac('sha256',code()).update('companion-backup|'+ts+'|'+nonce+'|'+hash).digest();
      if(!crypto.timingSafeEqual(expected,Buffer.from(proof,'hex')))return reply(res,401,{error:'authentication'});
      prune();if(seen.has(nonce)||seen.size>=4096)return reply(res,429,{error:'retry later'});seen.set(nonce,Date.now()+240000);
      const m=JSON.parse(body.toString('utf8'));
      if(!m||typeof m.token!=='string'||! /^[A-Za-z0-9_-]{20,200}$/.test(m.token)||!['put','get','delete','delete_native','verify_delete_native'].includes(m.action))return reply(res,400,{error:'invalid request'});
      const room=crypto.createHash('sha256').update('companion-backup|'+m.token).digest('hex');
      const limit=limits.get(room)||{n:0,until:Date.now()+60000};if(limit.n>=10||(!limits.has(room)&&limits.size>=4096))return reply(res,429,{error:'retry later'});limit.n++;limits.set(room,limit);
      if(!['delete_native','verify_delete_native'].includes(m.action)&&Object.hasOwn(m,'intent'))return reply(res,400,{error:'invalid request'});
      if(m.action==='put'){
        if(!validEnvelope(m.envelope))return reply(res,400,{error:'invalid envelope'});
        const updated=String(receivedAt);
        try{
          const rows=operations?await operations.putCompanionBackup({room,envelope:m.envelope,updated}):
            await query('INSERT INTO ytmr_companion_backup_v1(room,envelope,updated) VALUES ($1,$2,$3::bigint) ON CONFLICT(room) DO UPDATE SET envelope=EXCLUDED.envelope,updated=EXCLUDED.updated'+backupMonotonicWhere('postgres')+' RETURNING room,envelope,CAST(updated AS TEXT) AS updated',[room,m.envelope,updated]);
          confirmCompanionBackupPut(rows,{room,envelope:m.envelope,updated});
          const confirmed=checkedBackupRow(rows,room);
          if(confirmed.updated!==updated||confirmed.envelope!==m.envelope)throw Error('Backup outcome unconfirmed');
          // The Companion advances its saved fingerprint only on HTTP 200.
          // Never echo the ciphertext or pretend an unconfirmed put persisted.
          return replyBody(res,200,'{"updated":'+confirmed.updated+'}');
        }catch{return reply(res,503,{error:'Backup write unconfirmed'});}
      }
      if(['delete_native','verify_delete_native'].includes(m.action)){
        // Request nonce authenticates this transport only. The durable UUID
        // and exact selected backup generation are independently preserved in
        // the signed request body; old clients cannot accidentally enter.
        const intent=m.intent,historical=m.action==='verify_delete_native';
        if(Object.keys(m).length!==3||!nativeBackupDeleteReceipts||!require('./cloud-native-backup-delete-receipt').validIntent(intent))return reply(res,503,{error:'Native backup deletion unconfirmed'});
        const verifyOwner=()=>{
          const at=now();if(!secure()||!Number.isSafeInteger(at)||Math.abs(at-Number(ts))>120000)return false;
          return crypto.timingSafeEqual(crypto.createHmac('sha256',code()).update('companion-backup|'+ts+'|'+nonce+'|'+hash).digest(),Buffer.from(proof,'hex'));
        };
        try{
          const result=await nativeBackupDeleteReceipts[historical?'verifyHistorical':'apply'](room,intent,{verifyOwner});
          if(!verifyOwner()||result?.status!==(historical?'confirmed_historical':'confirmed_receipt')||historical&&result.currentState!=='newer_backup_retained'||result.nativeReceipt?.verified!==true||result.nativeReceipt.operationId!==intent.operationId||result.nativeReceipt.room!==room||result.nativeReceipt.expectedUpdated!==intent.expectedUpdated||result.nativeReceipt.expectedDigest!==intent.expectedDigest||result.nativeReceipt.independentAcceptance!==false||result.nativeReceipt.durableJournalAck!==false)throw Error('Native deletion unconfirmed');
          return reply(res,200,historical?{outcome:'historical_delete_verified',currentState:'newer_backup_retained',nativeReceipt:result.nativeReceipt}:{deleted:true,nativeReceipt:result.nativeReceipt});
        }catch{return reply(res,503,{error:'Native backup deletion unconfirmed'});}
      }
      if(m.action==='delete'){
        try{
          const rows=operations?await operations.deleteCompanionBackup(room):
            await query('DELETE FROM ytmr_companion_backup_v1 WHERE room=$1 RETURNING room',[room]);
          confirmCompanionBackupDeletion(rows,room);
          return reply(res,200,{deleted:true});
        }catch{return reply(res,503,{error:'Backup deletion unconfirmed'});}
      }
      const rows=operations?await operations.getCompanionBackup(room):await query('SELECT room,envelope,CAST(updated AS TEXT) AS updated FROM ytmr_companion_backup_v1 WHERE room=$1',[room]);
      if(Array.isArray(rows)&&rows.length===0)return reply(res,404,{error:'No backup'});
      const {envelope,updated}=checkedBackupRow(rows,room);
      return replyBody(res,200,'{"envelope":'+JSON.stringify(envelope)+',"updated":'+updated+'}');
    }catch{return reply(res,400,{error:'Backup request failed'});}
  }
  return {init,handle};
}
module.exports={createCompanionBackup};
