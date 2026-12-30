// Isolated local Workerd SQLite sequence storage fixture. Separate from the
// witness journal; opaque encrypted payloads have bounded structural checks
// here, full canonical/AEAD validation belongs to the Node fixture client.
// Never production deploy, public API, consensus or writer authority.
import {createHash,createHmac,hkdfSync,timingSafeEqual} from 'node:crypto';
const PATH='/v1/layout-sequence-store-fixture',REQ='ytmr-layout-sequence-fixture-request-v1',RES='ytmr-layout-sequence-fixture-response-v1';
const MAX_RAW=65536,MAX_BODY=192*1024,MAX_NONCES=128,WINDOW=30000,TTL=90000;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=x=>createHash('sha256').update(x).digest('hex');
const rawOK=x=>typeof x==='string'&&Buffer.byteLength(x)<=MAX_RAW;
const cipher=x=>typeof x==='string'&&x.length>=40&&x.length<=MAX_RAW&&/^[A-Za-z0-9+/]+={0,2}$/.test(x)&&Buffer.from(x,'base64').toString('base64')===x;
const deny=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const SCHEMA=Object.freeze({
 sequence_marker:'CREATE TABLE sequence_marker(id INTEGER PRIMARY KEY CHECK(id=1),namespace TEXT NOT NULL,generation TEXT NOT NULL,binding_digest TEXT NOT NULL,object_id TEXT NOT NULL,seed_digest TEXT NOT NULL,last_at INTEGER NOT NULL)',
 sequence_state:'CREATE TABLE sequence_state(id INTEGER PRIMARY KEY CHECK(id=1),seed_raw TEXT NOT NULL,raw TEXT NOT NULL)',
 sequence_nonce:'CREATE TABLE sequence_nonce(nonce TEXT PRIMARY KEY,expires_at INTEGER NOT NULL)'
});
export const FIXTURE_SEQUENCE_DDL=Object.freeze(Object.values(SCHEMA));
export const fixtureSequenceLimits=Object.freeze({raw:MAX_RAW,body:MAX_BODY,nonces:MAX_NONCES});
const key=(root,binding,label)=>Buffer.from(hkdfSync('sha256',Buffer.from(root,'hex'),Buffer.from(binding,'hex'),label,32));
const mac=(k,parts)=>createHmac('sha256',k).update(parts.join('\n')).digest('hex');
const equalMac=(a,b)=>hex(a)&&hex(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const identities=i=>[i.namespace,i.generation,i.bindingDigest,i.objectId];
function validIdentity(i){return identities(i).every(hex)&&i.namespace!==i.generation&&i.namespace!==i.bindingDigest;}
export function fixtureSequenceRequestSignature(root,i,timestamp,nonce,body){
 if(!validIdentity(i)||!hex(root)||identities(i).includes(root))throw Error('Fixture identity');
 return mac(key(root,i.bindingDigest,REQ),[REQ,...identities(i),'POST',PATH,timestamp,nonce,hash(body)]);
}
export function fixtureSequenceResponseSignature(root,i,nonce,body){
 return mac(key(root,i.bindingDigest,RES),[RES,...identities(i),nonce,'200',hash(body)]);
}
export function fixtureSequenceResponseAuthentic(root,i,nonce,body,sig){return equalMac(sig,fixtureSequenceResponseSignature(root,i,nonce,body));}
export const fixtureSequencePath=PATH;
export async function boundedFixtureSequenceBody(req,max=MAX_BODY){
 const reader=req.body?.getReader();if(!reader)throw Error('Body absent');let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('Body limit');}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
function proof(p){
 return exact(p,['ready','epoch','cursor','digest','schema'])&&p.ready===true&&dec(p.epoch)&&p.epoch!=='0'&&dec(p.cursor)&&hex(p.digest)&&p.schema===1;
}
function parse(raw,bindingDigest){
 if(!rawOK(raw))throw Error('Raw limit');const x=JSON.parse(raw);
 if(JSON.stringify(x)!==raw||!exact(x,['version','bindingDigest','baseCipher','entries','head'])||x.version!==1||x.bindingDigest!==bindingDigest||
    !cipher(x.baseCipher)||!Array.isArray(x.entries)||x.entries.length>8||!exact(x.head,['sequence','digest','proof'])||x.head.sequence!==String(x.entries.length)||!hex(x.head.digest)||!proof(x.head.proof))throw Error('Record invalid');
 return x;
}
// Server-side structural check only; no decryption key or generic replay.
// Exact encrypted payload semantics are verified by the existing Node
// sequence validator on every client read and before every client CAS.
export function validateFixtureSequenceStructural(seedRaw,currentRaw,bindingDigest,seedDigest){
 if(!hex(bindingDigest)||!hex(seedDigest)||hash(seedRaw)!==seedDigest)throw Error('Seed mismatch');
 const seed=parse(seedRaw,bindingDigest),x=parse(currentRaw,bindingDigest);
 if(seed.entries.length!==0||seed.head.digest!==hash(JSON.stringify({bindingDigest,baseCipher:seed.baseCipher,proof:seed.head.proof}))||x.baseCipher!==seed.baseCipher)throw Error('Seed invalid');
 let previous=seed.head.digest,at=0;const ids=new Set();
 for(const [i,e] of x.entries.entries()){
  if(!exact(e,['sequence','previousDigest','operationId','operationDigest','fixtureTime','cipher','digest'])||e.sequence!==String(i+1)||e.previousDigest!==previous||!uuid(e.operationId)||ids.has(e.operationId)||
    !hex(e.operationDigest)||!Number.isSafeInteger(e.fixtureTime)||e.fixtureTime<=at||!cipher(e.cipher)||!hex(e.digest))throw Error('Entry invalid');
  const h={sequence:e.sequence,previousDigest:e.previousDigest,operationId:e.operationId,operationDigest:e.operationDigest,fixtureTime:e.fixtureTime,cipher:e.cipher};
  if(hash(JSON.stringify(h))!==e.digest)throw Error('Entry digest');previous=e.digest;at=e.fixtureTime;ids.add(e.operationId);
 }
 if(x.head.digest!==previous||x.head.proof.epoch!==seed.head.proof.epoch||x.head.proof.schema!==seed.head.proof.schema||
    BigInt(x.head.proof.cursor)!==BigInt(seed.head.proof.cursor)+BigInt(x.entries.length)*2n||x.entries.length===0&&!eq(x.head,seed.head))throw Error('Head invalid');
 return x;
}
export function validateFixtureSequenceStructuralAppend(seedRaw,before,after,bindingDigest,seedDigest){
 const a=validateFixtureSequenceStructural(seedRaw,before,bindingDigest,seedDigest),b=validateFixtureSequenceStructural(seedRaw,after,bindingDigest,seedDigest);
 if(b.entries.length!==a.entries.length+1||a.entries.some((e,i)=>!eq(e,b.entries[i]))||
  b.entries.at(-1).previousDigest!==a.head.digest)throw Error('Not exact append');
}
export class SequenceStoreFixture {
 constructor(ctx,env){
  this.ctx=ctx;this.sql=ctx.storage.sql;this.identity={namespace:env.SEQUENCE_FIXTURE_NAMESPACE,generation:env.SEQUENCE_FIXTURE_GENERATION,bindingDigest:env.SEQUENCE_FIXTURE_BINDING,objectId:ctx.id.toString()};
  this.root=env.SEQUENCE_FIXTURE_KEY;this.seedDigest=env.SEQUENCE_FIXTURE_SEED_DIGEST;
 }
 async fetch(req){
  const url=new URL(req.url);if(url.pathname!==PATH||url.search||req.method!=='POST')return deny(404);
  const i=this.identity;if(!validIdentity(i)||!hex(this.root)||identities(i).includes(this.root)||!hex(this.seedDigest))return deny(503);
  const timestamp=req.headers.get('x-sequence-timestamp'),nonce=req.headers.get('x-sequence-nonce'),sig=req.headers.get('x-sequence-signature'),at=Date.now();
  if(!/^\d{13}$/.test(timestamp||'')||!hex(nonce)||!hex(sig)||Math.abs(at-Number(timestamp))>WINDOW)return deny(401);
  let raw;try{raw=await boundedFixtureSequenceBody(req);}catch{return deny(413);}
  if(!equalMac(sig,fixtureSequenceRequestSignature(this.root,i,timestamp,nonce,raw)))return deny(401);
  let b;try{
   b=JSON.parse(raw);if(JSON.stringify(b)!==raw||!identities(i).every((v,k)=>v===identities(b)[k])||
    !(b.op==='read'&&exact(b,['namespace','generation','bindingDigest','objectId','op'])||
      b.op==='cas'&&exact(b,['namespace','generation','bindingDigest','objectId','op','before','after'])&&rawOK(b.before)&&rawOK(b.after)))return deny(400);
  }catch{return deny(400);}
  let result;try{result=this.ctx.storage.transactionSync(()=>{
   const schema=this.sql.exec("SELECT name,type,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name LIMIT 4").toArray();
   if(schema.length!==3||schema.some(x=>x.type!=='table'||x.tbl_name!==x.name||!Object.hasOwn(SCHEMA,x.name)||x.sql!==SCHEMA[x.name]))throw Error('Schema');
   const m=this.sql.exec('SELECT * FROM sequence_marker').toArray(),states=this.sql.exec('SELECT * FROM sequence_state').toArray(),row=states[0],marker=m[0];
   if(m.length!==1||states.length!==1||marker.id!==1||row.id!==1||marker.namespace!==i.namespace||marker.generation!==i.generation||marker.binding_digest!==i.bindingDigest||
    marker.object_id!==i.objectId||marker.seed_digest!==this.seedDigest||!Number.isSafeInteger(marker.last_at)||marker.last_at<0)throw Error('Identity');
   validateFixtureSequenceStructural(row.seed_raw,row.raw,i.bindingDigest,this.seedDigest);
   if(b.op==='cas'){try{validateFixtureSequenceStructuralAppend(row.seed_raw,b.before,b.after,i.bindingDigest,this.seedDigest);}catch{return {bad:true};}}
   const now=Date.now();if(now<at||now<marker.last_at||Math.abs(now-Number(timestamp))>WINDOW)throw Error('Clock');
   const count=()=>this.sql.exec('SELECT count(*) AS n FROM (SELECT nonce FROM sequence_nonce LIMIT 129)').toArray()[0].n;
   const n=count();if(!Number.isSafeInteger(n)||n>MAX_NONCES||n<0)throw Error('Nonce inventory');
   this.sql.exec('DELETE FROM sequence_nonce WHERE expires_at<=?',now);
   if(this.sql.exec('SELECT nonce FROM sequence_nonce WHERE nonce=?',nonce).toArray().length)return {replay:true};
   const remaining=count();if(!Number.isSafeInteger(remaining)||remaining<0||remaining>=MAX_NONCES)throw Error('Nonce limit');
   this.sql.exec('INSERT INTO sequence_nonce VALUES(?,?)',nonce,now+TTL);this.sql.exec('UPDATE sequence_marker SET last_at=? WHERE id=1',now);
   if(b.op==='read')return {value:row.raw};
   if(row.raw!==b.before)return {value:false};
   const changed=this.sql.exec('UPDATE sequence_state SET raw=? WHERE id=1 AND raw=? RETURNING id',b.after,b.before).toArray();
   if(changed.length!==1||changed[0].id!==1)throw Error('CAS');
   return {value:true};
  });}catch{return deny(503);}
  if(result.bad)return deny(400);if(result.replay)return deny(409);
  const response=JSON.stringify({version:1,...i,op:b.op,nonce,value:result.value,productionEligible:false});
  if(Buffer.byteLength(response)>MAX_BODY)return deny(503);
  return new Response(response,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-sequence-signature':fixtureSequenceResponseSignature(this.root,i,nonce,response)}});
 }
}
export default {fetch(){return deny(404);}};

