// Isolated v2 semantic envelope for the existing typed warning-enable effect.
// Reuse its canonical transition; never carry the old PostgreSQL cursor
// into a D1/Turso receipt. This is not an authority or public write API.
import {createHash} from 'node:crypto';
import {createIsolatedCloudWarningEnableEffect} from './cloud-warning-enable-effect-fixture.mjs';
import portable from './cloud-portable.js';
const {schemaVersion}=portable;
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const seq=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const models=Object.freeze({Neon:['pg-statement-fixture',3n],Supabase:['pg-statement-fixture',3n],'Cloudflare D1':['sqlite-atomic-ticket-fixture',1n],Turso:['sqlite-atomic-ticket-fixture',1n]});
const invalid=()=>{throw Error('Portable warning-enable fixture unconfirmed');};
export function createPortableWarningEnableDecisionFixture({namespace,generation,scope,owner,epoch,fixtureTime,key,previous}={}){
 if(!exact(previous,['sequence','decisionDigest','digest'])||!seq(previous.sequence)||BigInt(previous.sequence)===9223372036854775807n||
   !hex(previous.decisionDigest)||!hex(previous.digest))invalid();
 // Cursor zero here is only an input for the already-tested pure warning-enable
 // transformation. The synthetic legacy revision it produces is discarded.
 const effect=createIsolatedCloudWarningEnableEffect({namespace,generation,scope,owner,epoch,fixtureTime,key,
   baseProof:{ready:true,epoch,cursor:'0',digest:previous.digest,schema:schemaVersion}});
 const contract='portable-warning-enable-semantic-fixture-v2';
 const proof=(v,expected)=>exact(v,['epoch','cursor','digest'])&&v.epoch===epoch&&seq(v.cursor)&&v.digest===expected;
 function derive(base,intent){
  const d=effect.effect(base,intent);
  const body={contract,namespace,generation,scope,owner,epoch,sequence:String(BigInt(previous.sequence)+1n),
    previousDecisionDigest:previous.decisionDigest,priorDigest:previous.digest,nextDigest:d.data.digest,schema:schemaVersion,
    operation:d.operation,receiptDigest:digest(d.effect.receipt)};
  return {semantic:{...body,decisionDigest:digest(body)},effect:d.effect,data:d.data,applicationAck:false,authorityGranted:false,productionEligible:false};
 }
 function verifyNative(base,intent,semantic,{provider,before,after,receipt}={}){
  const d=derive(base,intent),m=models[provider];
  if(!Object.hasOwn(models,provider)||JSON.stringify(semantic)!==JSON.stringify(d.semantic)||
    !proof(before,d.semantic.priorDigest)||!proof(after,d.semantic.nextDigest)||
    BigInt(after.cursor)!==BigInt(before.cursor)+m[1]||!receipt||
    JSON.stringify(receipt)!==JSON.stringify(d.effect.receipt))invalid();
  return Object.freeze({contract,provider,model:m[0],epoch,before:before.cursor,after:after.cursor,
    decisionDigest:d.semantic.decisionDigest,receiptDigest:d.semantic.receiptDigest,
    applicationAck:false,authorityGranted:false,productionEligible:false});
 }
 return Object.freeze({derive,verifyNative,productionEligible:false});
}
