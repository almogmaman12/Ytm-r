// Separate metadata-only, HMAC-linked local receipt floor for the isolated
// backup generation fixture. No encrypted backup bytes in receipt storage;
// no production import, accepted application ACK or new writer authority.
// Trusted local fixture process/key/transport; not hosted consensus.
import {createHash,createHmac} from 'node:crypto';
import {createIsolatedBackupGenerationFixture} from './cloud-companion-backup-generation-fixture.mjs';
const domain='ytmr-backup-floor-fixture-v1\0',tag='ytmr-backup-fixture-v2:',MAX=9223372036854775807n;
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const n=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX_RECORDS=64;
const status=(state,generation=null)=>Object.freeze({status:state,generation,productionEligible:false,applicationAck:false,authorityGranted:false});
const env=x=>typeof x==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(x)&&x.length>=88&&x.length<=344&&Buffer.from(x,'base64').toString('base64')===x&&Buffer.from(x,'base64').length>=64&&Buffer.from(x,'base64').length<=256;
const opKeys=['operationId','scope','expectedGeneration','action','encryptedEnvelope','at'];
const rowKeys=['room','envelope','updated'];
const bodyKeys=['kind','namespace','scope','operationId','requestDigest','generation','at','nativeDigest','previousNativeDigest','state'];
const recordKeys=['sequence','previousSeal','body','seal'];
const emptyDigest=(namespace,scope)=>sha(domain+JSON.stringify({namespace,scope,empty:true}));
function canonicalOperation(op,scope){
 if(!exact(op,opKeys)||!hex(op.operationId)||op.scope!==scope||!n(op.expectedGeneration)||!n(op.at)||
    !['put','delete','recreate'].includes(op.action)||(op.action==='delete'?op.encryptedEnvelope!==null:!env(op.encryptedEnvelope)))throw Error('invalid synthetic operation');
 return Object.fromEntries(opKeys.map(k=>[k,op[k]]));
}
function expectedNative(op,req){
 const generation=String(BigInt(op.expectedGeneration)+1n);
 const state=op.action==='delete'?'deleted':'present';
 const envelope=tag+JSON.stringify({generation,operationId:op.operationId,requestDigest:req,state,encryptedEnvelope:op.encryptedEnvelope});
 return {row:{room:op.scope,envelope,updated:op.at},state,generation};
}
function digestNative(row,namespace,scope){return row===null?emptyDigest(namespace,scope):sha(domain+JSON.stringify({namespace,row}));}
export function isolatedBackupFloorGenesis(namespace,scope,key){
 if(!hex(namespace)||!hex(scope)||!Buffer.isBuffer(key)||key.length!==32)throw Error('invalid synthetic floor binding');
 return Object.freeze({sequence:0,seal:createHmac('sha256',key).update(domain+JSON.stringify({namespace,scope,genesis:true})).digest('hex')});
}
export function createIsolatedBackupFloorFixture({namespace,scope,provider,query,db,key,mode,initialize=false,expectedFloor}={}){
 if(mode!=='isolated-local'||!hex(namespace)||!hex(scope)||!['postgres','sqlite'].includes(provider)||typeof query!=='function'||
    typeof initialize!=='boolean'||!db||typeof db.prepare!=='function'||typeof db.exec!=='function'||
    !exact(expectedFloor,['sequence','seal'])||!Number.isSafeInteger(expectedFloor.sequence)||expectedFloor.sequence<0||
    expectedFloor.sequence>MAX_RECORDS||!hex(expectedFloor.seal)||!Buffer.isBuffer(key)||key.length!==32)throw Error('invalid synthetic floor dependencies');
 const secret=Buffer.from(key),genesis=isolatedBackupFloorGenesis(namespace,scope,secret),table='backup_floor_receipts';
 const sign=(sequence,previousSeal,body)=>createHmac('sha256',secret).update(domain+JSON.stringify({sequence,previousSeal,body})).digest('hex');
 const identity=JSON.stringify({namespace,scope,genesis});
 let floor={...expectedFloor},busy=false;
 db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
 if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete'||db.prepare('PRAGMA synchronous').get().synchronous!==2)throw Error('unconfirmed isolated receipt persistence');
 if(initialize){
  if(!eq(floor,genesis))throw Error('unverified synthetic genesis');
  // Explicit local setup only. Never DROP/recreate/open missing state on resume.
  db.exec('BEGIN IMMEDIATE');
  try{
   db.exec('CREATE TABLE backup_floor_identity(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
   if(db.prepare('INSERT INTO backup_floor_identity VALUES(1,?)').run(identity).changes!==1)throw Error('unconfirmed isolated identity');
   db.exec('CREATE TABLE '+table+'(sequence INTEGER PRIMARY KEY CHECK(sequence>0),raw TEXT NOT NULL)');db.exec('COMMIT');
  }
  catch(e){db.exec('ROLLBACK');throw e;}
 }
 function read(){
  const identities=db.prepare('SELECT id,raw FROM backup_floor_identity LIMIT 2').all();
  if(identities.length!==1||identities[0].id!==1||identities[0].raw!==identity)throw Error('unconfirmed receipt identity');
  const rows=db.prepare('SELECT sequence,raw FROM '+table+' ORDER BY sequence LIMIT '+(MAX_RECORDS+1)).all();
  if(rows.length>MAX_RECORDS)throw Error('unconfirmed bounded receipt chain');
  let prior=genesis.seal,current={generation:'0',nativeDigest:emptyDigest(namespace,scope),state:'empty',at:null},pending=null;
  const history=new Map(),points=[genesis.seal];
  for(const [i,row] of rows.entries()){
   const raw=row.raw,sequence=i+1;
   if(row.sequence!==sequence||typeof raw!=='string'||Buffer.byteLength(raw)>2048)throw Error('unconfirmed receipt chain');
   const r=JSON.parse(raw),b=r.body;
   if(!exact(r,recordKeys)||JSON.stringify(r)!==raw||r.sequence!==sequence||r.previousSeal!==prior||!hex(r.seal)||
      !exact(b,bodyKeys)||b.namespace!==namespace||b.scope!==scope||!hex(b.operationId)||!hex(b.requestDigest)||!n(b.generation)||b.generation==='0'||!n(b.at)||
      !hex(b.nativeDigest)||!hex(b.previousNativeDigest)||!['present','deleted'].includes(b.state)||
      !['reserve','commit'].includes(b.kind)||sign(sequence,prior,b)!==r.seal)throw Error('unconfirmed receipt chain');
   if(b.kind==='reserve'){
    if(pending||history.has(b.operationId)||BigInt(b.generation)!==BigInt(current.generation)+1n||
       b.previousNativeDigest!==current.nativeDigest||(current.at!==null&&BigInt(b.at)<=BigInt(current.at))||
       ((current.state==='empty'||current.state==='deleted')&&b.state!=='present'))throw Error('unconfirmed receipt transition');
    pending=b;
   }else{
    if(!pending||!eq(b,{...pending,kind:'commit'}))throw Error('unconfirmed receipt completion');
    current={generation:b.generation,nativeDigest:b.nativeDigest,state:b.state,at:b.at};
    history.set(b.operationId,b);pending=null;
   }
   prior=r.seal;points.push(prior);
  }
  if(floor.sequence>=points.length||points[floor.sequence]!==floor.seal)throw Error('receipt floor rollback or conflict');
  floor={sequence:rows.length,seal:prior};
  return {current,pending,history,head:{...floor}};
 }
 // Native receipt append is a transaction on a separate store; no automatic
 // application ACK. An uncertain append is resolved by a later exact read.
 function append(before,body){
  db.exec('BEGIN IMMEDIATE');
  try{
   const s=read();
   if(!eq(s.head,before)||s.head.sequence>=MAX_RECORDS){db.exec('ROLLBACK');return false;}
   const sequence=s.head.sequence+1,previousSeal=s.head.seal;
   const r={sequence,previousSeal,body,seal:sign(sequence,previousSeal,body)};
   if(db.prepare('INSERT INTO '+table+' VALUES(?,?)').run(sequence,JSON.stringify(r)).changes!==1)throw Error('receipt append unconfirmed');
   db.exec('COMMIT');return true;
  }catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}
 }
 // Validate the floor on every open. A missing receipt database/table, or
 // a restored history older than the independently retained floor, denies.
 read();
 async function nativeRow(){
  const rows=await query('SELECT room,envelope,CAST(updated AS TEXT) AS updated FROM ytmr_companion_backup_v1 WHERE room='+(provider==='postgres'?'$1':'?1'),[scope]);
  if(!Array.isArray(rows)||rows.length>1||(rows.length===1&&(!Object.hasOwn(rows,0)||!exact(rows[0],rowKeys)||rows[0].room!==scope||typeof rows[0].envelope!=='string'||Buffer.byteLength(rows[0].envelope)>1024||!n(rows[0].updated))))throw Error('native read unconfirmed');
  return rows.length?Object.fromEntries(rowKeys.map(k=>[k,rows[0][k]])):null;
 }
 async function apply(operation){
  const op=canonicalOperation(operation,scope),req=sha(JSON.stringify(op));
  if(busy)return status('pending_confirmation');busy=true;
  try{
   let s=read();
   const row=await nativeRow(),observed=digestNative(row,namespace,scope);
   const observedHead=read();
   if(!eq(observedHead.head,s.head))return status('pending_confirmation');
   s=observedHead;
   // An older operation ID is forever bound to its original request, and
   // an exact historical receipt cannot authorize a new write. Only
   // report history when the current retained/native head still agrees.
   const historical=s.history.get(op.operationId);
   if(historical){
    if(historical.requestDigest!==req)return status('conflict',s.current.generation);
    return !s.pending&&observed===s.current.nativeDigest?status('historical_fixture_receipt',historical.generation):status('pending_confirmation');
   }
   if(BigInt(op.expectedGeneration)>=MAX)return status('conflict',s.current.generation);
   const target=expectedNative(op,req),want={kind:'reserve',namespace,scope,operationId:op.operationId,requestDigest:req,generation:target.generation,
    at:op.at,nativeDigest:digestNative(target.row,namespace,scope),previousNativeDigest:s.current.nativeDigest,state:target.state};
   if(s.pending){
    if(!eq(s.pending,want))return s.pending.operationId===op.operationId?status('conflict',s.current.generation):status('pending_confirmation');
   }else{
    if(observed!==s.current.nativeDigest)return status('pending_confirmation');
    if(op.expectedGeneration!==s.current.generation||(s.current.at!==null&&BigInt(op.at)<=BigInt(s.current.at))||
       (s.current.state==='empty'&&op.action!=='put')||(s.current.state==='deleted'&&op.action!=='recreate')||
       (s.current.state==='present'&&op.action==='recreate'))return status('conflict',s.current.generation);
    if(!append(s.head,want))return status('pending_confirmation');
    s=read();if(!eq(s.pending,want))return status('pending_confirmation');
   }
   // A reserved exact generation that is already native can be confirmed
   // after a lost ACK without repeating the effect. If an unknown/stale
   // native state matches neither predecessor nor exact target, protect.
   if(observed!==want.nativeDigest){
    if(observed!==want.previousNativeDigest)return status('pending_confirmation');
    // A different fixture instance can advance durable metadata while a
    // native read is outstanding. Revalidate the exact reservation before
    // entering the existing native generation CAS. Its own CAS rejects
    // stale native predecessors. Concurrent out-of-band restore is not
    // supported by this trusted local fixture.
    const fresh=read();if(!eq(fresh.pending,want))return status('pending_confirmation');
    const native=createIsolatedBackupGenerationFixture({scope,provider,query,mode,allowGenesis:s.current.generation==='0'});
    await native.apply(op); // result is not a receipt; resolve by exact row readback
   }
   if(digestNative(await nativeRow(),namespace,scope)!==want.nativeDigest)return status('pending_confirmation');
   // Re-read the exact reserved floor after native commit. A different
   // pending operation/history or rollback cannot complete this receipt.
   const after=read();
   if(!eq(after.pending,want)||!append(after.head,{...want,kind:'commit'}))return status('pending_confirmation');
   const committed=read();
   if(committed.pending||committed.current.nativeDigest!==want.nativeDigest||!eq(committed.history.get(op.operationId),{...want,kind:'commit'}))
    return status('pending_confirmation');
   if(digestNative(await nativeRow(),namespace,scope)!==want.nativeDigest||!eq(read().head,committed.head))return status('pending_confirmation');
   return status('verified_fixture_receipt',want.generation);
  }catch{return status('pending_confirmation');}finally{busy=false;}
 }
 return Object.freeze({apply,observeFloor:()=>Object.freeze(read().head),productionEligible:false,authorityGranted:false,applicationAck:false});
}
