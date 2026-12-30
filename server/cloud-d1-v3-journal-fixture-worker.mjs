// Separate isolated local Workerd fixture entrypoint. No owner journal key,
// generic SQL, journal write route, production deployment or fallback.
import {randomBytes} from 'node:crypto';
import {createD1V3FixtureWorker} from './cloud-d1-v3-fixture-worker.mjs';
import {localJournalReader} from './relay-scheduler-worker/journal-do-fixture.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const journalFixtureName=(namespace,generation)=>{
  if(!hex(namespace)||!hex(generation)||namespace===generation)throw Error('Journal fixture scope unconfirmed');
  return 'native-v3:'+namespace+':'+generation;
};
function validEnv(env){
  const ns=env?.D1_V3_NAMESPACE,gen=env?.D1_V3_GENERATION,readKey=env?.D1_V3_JOURNAL_READ_KEY,hmac=env?.D1_V3_HMAC_KEY;
  return env?.D1_V3_JOURNAL_ENABLED==='1'&&[ns,gen,readKey,hmac].every(hex)&&new Set([ns,gen,readKey,hmac]).size===4&&
    env.JOURNAL_FIXTURE_KEY===undefined&&typeof env.D1_V3_JOURNAL?.idFromName==='function'&&typeof env.D1_V3_JOURNAL?.get==='function';
}
const worker=createD1V3FixtureWorker(Date.now,{journalReader:({env,namespace,generation})=>{
  if(!validEnv(env)||env.D1_V3_NAMESPACE!==namespace||env.D1_V3_GENERATION!==generation)throw Error('Journal fixture scope unconfirmed');
  const binding=env.D1_V3_JOURNAL,id=binding.idFromName(journalFixtureName(namespace,generation)),stub=binding.get(id);
  return localJournalReader({stub,namespace,objectId:id.toString(),readKey:env.D1_V3_JOURNAL_READ_KEY,failureDomain:'isolated-local-workerd-journal',
    nonceFactory:()=>randomBytes(32).toString('hex')});
}});
export default {fetch(req,env){
  if(!validEnv(env))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  return worker.fetch(req,env);
}};
