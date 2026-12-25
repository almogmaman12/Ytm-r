// Isolated local qualification only. Not a deployment target, public API,
// production authority, or initialization/recovery transport.
import {createHash,createHmac,hkdfSync,timingSafeEqual} from 'node:crypto';
import {validateJournalRecord,checkJournalCas} from '../cloud-witness-journal.mjs';
const PATH='/v1/journal-fixture',REQ='ytmr-journal-fixture-request-v1',RES='ytmr-journal-fixture-response-v1';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const hash=raw=>createHash('sha256').update(raw).digest('hex');
const key=(root,ns,label)=>Buffer.from(hkdfSync('sha256',Buffer.from(root,'hex'),Buffer.from(ns,'hex'),label,32));
const mac=(k,parts)=>createHmac('sha256',k).update(parts.join('\n')).digest('hex');
const equalMac=(a,b)=>hex(a)&&hex(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const MAX_BODY=192*1024,MAX_RAW=65536,MAX_NONCES=256,WINDOW=30000,TTL=90000;
const rawOK=x=>typeof x==='string'&&Buffer.byteLength(x)<=MAX_RAW;
const deny=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const SCHEMA=Object.freeze({
 journal_marker:'CREATE TABLE journal_marker(id INTEGER PRIMARY KEY CHECK(id=1),namespace TEXT NOT NULL,last_at INTEGER NOT NULL)',
 journal_state:'CREATE TABLE journal_state(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)',
 journal_nonce:'CREATE TABLE journal_nonce(nonce TEXT PRIMARY KEY,expires_at INTEGER NOT NULL)'
});
export const FIXTURE_DDL=Object.freeze(Object.values(SCHEMA));
async function bounded(req,max){
 const reader=req.body?.getReader();if(!reader)throw Error('Body absent');
 let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('Body limit');}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
export class JournalFixture {
 constructor(ctx,env){this.ctx=ctx;this.sql=ctx.storage.sql;this.ns=env.JOURNAL_FIXTURE_NAMESPACE;this.root=env.JOURNAL_FIXTURE_KEY;}
 async fetch(req){
  const url=new URL(req.url);if(url.pathname!==PATH||url.search||req.method!=='POST')return deny(404);
  if(!hex(this.ns)||!hex(this.root))return deny(503);
  const timestamp=req.headers.get('x-journal-timestamp'),nonce=req.headers.get('x-journal-nonce'),signature=req.headers.get('x-journal-signature');
  const at=Date.now();if(!/^\d{13}$/.test(timestamp||'')||!hex(nonce)||!hex(signature)||Math.abs(at-Number(timestamp))>WINDOW)return deny(401);
  let raw;try{raw=await bounded(req,MAX_BODY);}catch{return deny(413);}
  const requestKey=key(this.root,this.ns,REQ),responseKey=key(this.root,this.ns,RES);
  if(!equalMac(signature,mac(requestKey,[REQ,this.ns,'POST',PATH,timestamp,nonce,hash(raw)])))return deny(401);
  let b;try{
   b=JSON.parse(raw);
   if(JSON.stringify(b)!==raw||b?.namespace!==this.ns||!(b.op==='read'&&exact(b,['namespace','op'])||b.op==='cas'&&exact(b,['namespace','op','before','after'])&&rawOK(b.before)&&rawOK(b.after)))return deny(400);
   if(b.op==='cas')checkJournalCas(b.before,b.after,this.ns);
  }catch{return deny(400);}
  let result;try{result=this.ctx.storage.transactionSync(()=>{
   // No CREATE, seeding or reset in this runtime. Verify exact existing rows
   // and schema before nonce or journal mutation.
   const definitions=this.sql.exec("SELECT name,sql FROM sqlite_schema WHERE name IN ('journal_marker','journal_state','journal_nonce') ORDER BY name").toArray();
   if(definitions.length!==3||definitions.some(r=>SCHEMA[r.name]!==r.sql))throw Error('Fixture schema unavailable');
   const markers=this.sql.exec('SELECT id,namespace,last_at FROM journal_marker').toArray(),states=this.sql.exec('SELECT id,raw FROM journal_state').toArray();
   if(markers.length!==1||markers[0].id!==1||markers[0].namespace!==this.ns||!Number.isSafeInteger(markers[0].last_at)||markers[0].last_at<0||states.length!==1||states[0].id!==1||!rawOK(states[0].raw))throw Error('Fixture missing');
   validateJournalRecord(states[0].raw,this.ns);
   const now=Date.now();if(now<at||now<markers[0].last_at||Math.abs(now-Number(timestamp))>WINDOW)throw Error('Clock unavailable');
   this.sql.exec('DELETE FROM journal_nonce WHERE expires_at<=?',now);
   if(this.sql.exec('SELECT nonce FROM journal_nonce WHERE nonce=?',nonce).toArray().length)return {replay:true};
   const n=this.sql.exec('SELECT count(*) AS n FROM journal_nonce').toArray()[0].n;if(!Number.isSafeInteger(n)||n>=MAX_NONCES)throw Error('Nonce capacity');
   this.sql.exec('INSERT INTO journal_nonce VALUES(?,?)',nonce,now+TTL);this.sql.exec('UPDATE journal_marker SET last_at=? WHERE id=1',now);
   if(b.op==='read')return {value:states[0].raw};
   if(states[0].raw!==b.before)return {value:false};
   const changed=this.sql.exec('UPDATE journal_state SET raw=? WHERE id=1 AND raw=? RETURNING id',b.after,b.before).toArray();
   if(changed.length!==1||changed[0].id!==1)throw Error('CAS unconfirmed');return {value:true};
  });}catch{return deny(503);}
  if(result.replay)return deny(409);
  const body=JSON.stringify({version:1,namespace:this.ns,op:b.op,nonce,result:result.value,productionEligible:false});
  return new Response(body,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-journal-signature':mac(responseKey,[RES,this.ns,nonce,'200',hash(body)])}});
 }
}
export default {fetch(){return deny(404);}};
export function localJournalStore({stub,namespace,rootKey,failureDomain='local-workerd-journal',now=Date.now,nonceFactory}={}){
 if(typeof stub?.fetch!=='function'||!hex(namespace)||!hex(rootKey)||typeof nonceFactory!=='function')throw Error('Fixture client unavailable');
 const requestKey=key(rootKey,namespace,REQ),responseKey=key(rootKey,namespace,RES);
 async function send(op,fields={}){
  const nonce=nonceFactory(),timestamp=String(now()),raw=JSON.stringify({namespace,op,...fields});
  if(!hex(nonce)||!/^\d{13}$/.test(timestamp)||Buffer.byteLength(raw)>MAX_BODY)throw Error('Fixture request invalid');
  const r=await stub.fetch('https://fixture.invalid'+PATH,{method:'POST',headers:{'Content-Type':'application/json','x-journal-timestamp':timestamp,'x-journal-nonce':nonce,'x-journal-signature':mac(requestKey,[REQ,namespace,'POST',PATH,timestamp,nonce,hash(raw)])},body:raw});
  if(r.status!==200||r.redirected)throw Error('Journal transport unconfirmed');const body=await bounded(r,MAX_BODY);
  if(!equalMac(r.headers.get('x-journal-signature'),mac(responseKey,[RES,namespace,nonce,'200',hash(body)])))throw Error('Journal response unauthenticated');
  const v=JSON.parse(body);
  if(JSON.stringify(v)!==body||!exact(v,['version','namespace','op','nonce','result','productionEligible'])||v.version!==1||v.namespace!==namespace||v.op!==op||v.nonce!==nonce||v.productionEligible!==false)throw Error('Journal response invalid');
  if(op==='read'){validateJournalRecord(v.result,namespace);return v.result;}
  if(typeof v.result!=='boolean')throw Error('Journal CAS unconfirmed');return v.result;
 }
 return Object.freeze({namespace,transport:'isolated-strong-cas-durable-no-restore',failureDomain,read:()=>send('read'),cas:async(before,after)=>{checkJournalCas(before,after,namespace);return send('cas',{before,after});},productionEligible:false});
}
