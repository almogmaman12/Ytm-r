// Isolated local backup generation model. Never imported by production routes.
import {createHash} from 'node:crypto';
const tag='ytmr-backup-fixture-v2:',MAX=9223372036854775807n;
const digest=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const n=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const env=x=>typeof x==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(x)&&x.length>=88&&x.length<=344&&Buffer.from(x,'base64').toString('base64')===x&&Buffer.from(x,'base64').length>=64&&Buffer.from(x,'base64').length<=256;
const status=(state,generation)=>Object.freeze({status:state,generation,productionEligible:false,applicationAck:false,authorityGranted:false});
const fields=['generation','operationId','requestDigest','state','encryptedEnvelope'];
function unpack(raw){
 if(typeof raw!=='string'||!raw.startsWith(tag)||raw.length>1024)throw Error('Unverified fixture predecessor');
 const r=JSON.parse(raw.slice(tag.length));
 if(!exact(r,fields)||!n(r.generation)||r.generation==='0'||!hex(r.operationId)||!hex(r.requestDigest)||
   !['present','deleted'].includes(r.state)||(r.state==='present'?!env(r.encryptedEnvelope):r.encryptedEnvelope!==null)||
   raw!==tag+JSON.stringify(Object.fromEntries(fields.map(k=>[k,r[k]]))))throw Error('Unverified fixture predecessor');
 return r;
}
export function createIsolatedBackupGenerationFixture({scope,provider,query,mode,allowGenesis=false}={}){
 if(mode!=='isolated-local'||!hex(scope)||!['postgres','sqlite'].includes(provider)||typeof query!=='function'||typeof allowGenesis!=='boolean')throw Error('Invalid fixture binding');
 const ph=i=>provider==='postgres'?'$'+i:'?'+i;
 const p=[1,2,3,4,5].map(ph),table='ytmr_companion_backup_v1';
 const columns='room,envelope,CAST(updated AS TEXT) AS updated';
 function scopeRows(rows){
  if(!Array.isArray(rows)||rows.length>1||(rows.length&&(!Object.hasOwn(rows,0)||!exact(rows[0],['room','envelope','updated'])||rows[0].room!==scope||!n(rows[0].updated))))throw Error('Unconfirmed fixture result');
  return rows.length===1?rows[0]:null;
 }
 async function apply(operation){
  const keys=['operationId','scope','expectedGeneration','action','encryptedEnvelope','at'];
  if(!exact(operation,keys)||!hex(operation.operationId)||operation.scope!==scope||!n(operation.expectedGeneration)||!n(operation.at)||
    !['put','delete','recreate'].includes(operation.action)||(operation.action==='delete'?operation.encryptedEnvelope!==null:!env(operation.encryptedEnvelope)))throw Error('Invalid synthetic operation');
  const op=Object.fromEntries(keys.map(k=>[k,operation[k]])),req=digest(JSON.stringify(op));
  try{
   const row=scopeRows(await query('SELECT '+columns+' FROM '+table+' WHERE room='+p[0],[scope]));
   const prior=row?unpack(row.envelope):null,g=prior?.generation||'0';
   if(!prior&&!allowGenesis)return status('pending_confirmation',null);
   if(prior?.operationId===op.operationId){
    if(prior.requestDigest!==req)return status('conflict',g);
    if(BigInt(g)!==BigInt(op.expectedGeneration)+1n||row.updated!==op.at||prior.state!==(op.action==='delete'?'deleted':'present')||prior.encryptedEnvelope!==op.encryptedEnvelope)return status('pending_confirmation',null);
    return status('already_applied_fixture',g);
   }
   if(g!==op.expectedGeneration||BigInt(g)===MAX||(row&&BigInt(op.at)<=BigInt(row.updated)))return status('conflict',g);
   if((!prior&&op.action!=='put')||(prior?.state==='deleted'&&op.action!=='recreate')||(prior?.state==='present'&&op.action==='recreate'))return status('conflict',g);
   const next={generation:String(BigInt(g)+1n),operationId:op.operationId,requestDigest:req,state:op.action==='delete'?'deleted':'present',encryptedEnvelope:op.encryptedEnvelope};
   const raw=tag+JSON.stringify(next);
   const params=row?[scope,raw,op.at,row.envelope,row.updated]:[scope,raw,op.at];
   const sql=row
    ?'UPDATE '+table+' SET envelope='+p[1]+',updated='+p[2]+' WHERE room='+p[0]+' AND envelope='+p[3]+' AND updated='+p[4]+' RETURNING '+columns
    :'INSERT INTO '+table+' (room,envelope,updated) VALUES ('+p.slice(0,3).join(',')+') ON CONFLICT(room) DO NOTHING RETURNING '+columns;
   const result=scopeRows(await query(sql,params));
   if(!result)return status('conflict',g);
   if(result.envelope!==raw||result.updated!==op.at)return status('pending_confirmation',null);
   return status('applied_fixture',next.generation);
  }catch{return status('pending_confirmation',null);}
 }
 return Object.freeze({apply,productionEligible:false});
}
