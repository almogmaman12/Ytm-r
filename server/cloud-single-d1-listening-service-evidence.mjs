// Source-only next evidence group. Deliberately not imported by the approved
// hosted foundation artifact or connected to a Worker/relay route. One exact
// fictional scope, one existing native fenced write, bounded actual service
// reads. Separate cloud review is still required.
import atomic from './cloud-atomic.js';
import portable from './cloud-portable.js';
import ops from './cloud-operations.js';
import listening from './listening-stats.js';
import {createSingleD1QualificationCore,validateSingleD1Plan} from './cloud-single-d1-qualification-core.mjs';
import {singleSurvivorAcceptanceManifest as manifest} from './cloud-single-survivor-certification.mjs';
const fail=()=>{throw Error('Single D1 listening-service evidence unconfirmed');};
const eq=(a,b)=>portable.canonicalJson(JSON.stringify(a))===portable.canonicalJson(JSON.stringify(b));
const beforeView=Object.freeze({enabled:true,includeYoutube:true,allowPaired:false,retentionDays:90});
const afterView=Object.freeze({...beforeView,includeYoutube:false});
const beforeRaw=portable.canonicalJson('{"enabled":true,"includeYoutube":true,"allowPaired":false,"retentionDays":90,"unknown":9223372036854775807}');
const afterRaw=beforeRaw.replace('"includeYoutube":true','"includeYoutube":false');
const observedMethods=['listListeningSettings','setListeningSettings','getListeningSettings','listeningStats','exportListening'];
const serviceMethods=['listListeningSettings','setListeningSettings','listeningStats','exportListening'];
export async function proveSingleD1ListeningService({planRaw,planDigest,appBinding,authorityClient,log,claimDispatch,at=Date.now}={}){
 const p=await validateSingleD1Plan(planRaw,planDigest,at()),core=await createSingleD1QualificationCore({planRaw,planDigest,appBinding,authorityClient,log,claimDispatch,at});
 const initial=await core.readback();if(initial.status!=='pending_fixture')fail();
 const native=atomic.d1(appBinding),trace=[],day=new Date(p.issuedAt).toISOString().slice(0,10),scope=p.scope;let commit=null,reads=0;
 const proveAuthority=async()=>{await validateSingleD1Plan(planRaw,planDigest,at());if(await authorityClient.readCommittedAuthority()!==p.authorityRaw)fail();};
 // Fixed named read only. No caller-supplied name, SQL or arguments. Every
 // named batch is checked and primary-session D1 is used; before/after exact
 // authority and native full 18-table readback seal the fixture state.
 async function read(name,args){
  if(!['listListeningSettings','getListeningSettings','listeningStats','exportListening'].includes(name)||++reads>4)fail();
  const expected=name==='listListeningSettings'?[]:name==='getListeningSettings'?[scope]:name==='listeningStats'?[scope,day,day]:[scope,day,day,null];
  if(!eq(args,expected))fail();await proveAuthority();
  let batches=0,statements=0;const named=ops.operations('Cloudflare D1',async batch=>{const b=atomic.checked(batch);if(++batches>1||b.length>6||b.some(x=>!/^\s*(SELECT\b|WITH\b)/i.test(x.sql)))fail();statements+=b.length;return native(b);});
  const result=await named[name](...args);if(batches!==1||statements<1)fail();await proveAuthority();trace.push(Object.freeze({method:name,statements}));return result;
 }
 const operations={
  async listListeningSettings(){const r=await read('listListeningSettings',[]);if(!eq(r,[{room:scope,data:beforeRaw}]))fail();return r;},
  async getListeningSettings(s){if(s!==scope||commit===null)fail();const r=await read('getListeningSettings',[s]);if(r!==afterRaw)fail();return r;},
  async setListeningSettings(s,next,expected){if(s!==scope||next!==afterRaw||expected!==beforeRaw||commit!==null)fail();commit=await core.apply();if(commit.status!=='native_commit_readback_verified'||commit.revision!=='101'||commit.applicationAck!==false)fail();trace.push(Object.freeze({method:'setListeningSettings',statements:1}));return operations.getListeningSettings(s);},
  listeningStats:(...args)=>read('listeningStats',args),exportListening:(...args)=>read('exportListening',args),
  upsertListening:async()=>fail(),clearListening:async()=>fail(),pruneListening:async()=>fail()
 };
 const store=listening.createListeningStore(async()=>fail(),at,{operations,schemaInitializer:async()=>{if((await core.readback()).status!=='pending_fixture')fail();}});
 const before=await store.request(scope,'settings');if(!eq(before.settings,beforeView)||before.writeFailed!==false)fail();
 // Paired access is forbidden by the actual service, not simulated in the
 // adapter. Denial must not dispatch a named read or write.
 const n=trace.length;let denied=false;try{await store.request(scope,'settings',{},true);}catch{denied=true;}if(!denied||trace.length!==n)fail();
 const changed=await store.request(scope,'configure',{settings:afterView});if(!eq(changed.settings,afterView)||commit===null)fail();
 const stats=await store.request(scope,'read',{from:day,to:day});if(!eq(stats.settings,afterView)||stats.writeFailed!==false||!['ms','plays','short','tracks','artists','days'].every(k=>stats.stats[k]===0)||!['topTracks','topArtists','daily','history'].every(k=>Array.isArray(stats.stats[k])&&stats.stats[k].length===0))fail();
 if(!eq(await store.request(scope,'export',{from:day,to:day}),{rows:[],next:null}))fail();
 const final=await core.readback();if(final.status!=='native_commit_readback_verified'||final.revision!==commit.revision||final.checkpointDigest!==commit.checkpointDigest||!eq(final.nativeReceipt,commit.nativeReceipt)||!eq(trace.map(x=>x.method),observedMethods))fail();
 const all=Object.keys(manifest.operations),remaining=all.filter(n=>!observedMethods.includes(n));if(all.length!==68||remaining.length!==63||!observedMethods.every(n=>all.includes(n)))fail();
 return Object.freeze({status:'local_single_d1_listening_service_verified',trace:Object.freeze(trace),coverage:Object.freeze({actualNamedMethods:Object.freeze([...observedMethods]),serviceInvokedNamedMethods:Object.freeze([...serviceMethods]),readbackNamedMethods:Object.freeze(['getListeningSettings']),actualServiceEntrypoints:Object.freeze(['listening']),serviceFullyCertified:false,emptyHistoryOnly:true,remainingNamedMethods:Object.freeze(remaining),schemaTables:18,full18_68_9Certified:false,hostedQualificationComplete:false}),nativeReceipt:final.nativeReceipt,encryptedResult:final.encryptedResult,checkpointDigest:final.checkpointDigest,revision:final.revision,productionEligible:false,authorityGranted:false,applicationAck:false});
}
