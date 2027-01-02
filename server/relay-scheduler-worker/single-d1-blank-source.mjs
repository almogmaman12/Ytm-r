// Exact D1 two-Worker setup blank proof; independent reviewed target pin
// remains mandatory. This adapter never discovers or chooses a target.
import {createHash} from 'node:crypto';
import {readBlankWorkerSource} from './native-blank-source-readback.mjs';
const must=v=>{if(v!==true)throw Error('Single D1 exact blank source unconfirmed');};
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v)&&v!=='0'.repeat(n);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
export const maxD1SetupMetadataGets=35;
export const maxD1BlankSourceGets=7;
export async function readExactSingleD1Blank({target,which,get,rawGet,mark=()=>{},requireCurrentBracket=false}){
 must(['app','authority'].includes(which)&&typeof get==='function'&&typeof rawGet==='function');
 const prefix=which==='app'?'app':'authority',workerId=target[prefix+'WorkerId'],workerName=target[prefix+'Name'],versionId=target[prefix+'BlankVersion'],deploymentId=target[prefix+'BlankDeploymentId'];
 const name=target[prefix+'BlankModuleName'],size=target[prefix+'BlankModuleBytes'],digest=target[prefix+'BlankModuleDigest'];
 must(hex(workerId,32)&&uuid(versionId)&&uuid(deploymentId)&&typeof workerName==='string'&&
  (which==='app'?/^ytmr-d1-qualification-[a-z0-9-]{8,36}$/:/^ytmr-d1-authority-[a-z0-9-]{8,36}$/).test(workerName)&&
  typeof name==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:js|mjs)$/.test(name)&&Number.isSafeInteger(size)&&size>0&&size<=65536&&hex(digest,64));
 const version='workers/'+workerId+'/versions/',script='scripts/'+workerName;
 const paths=new Set([version+versionId,version+versionId+'?include=modules',version+'latest',script+'/settings',script+'/deployments?page=1&per_page=1']);
 let count=0;const seen=new Map();
 const allow=(path,cap,isRaw)=>{const prior=seen.get(path)||0;must(++count<=maxD1BlankSourceGets&&prior<(path===version+'latest'?2:1)&&(isRaw?path===script&&cap<=128*1024:paths.has(path)&&cap<=256*1024));seen.set(path,prior+1);};
 const value=await readBlankWorkerSource({workerId,workerName,versionId,deploymentId,mark,requireCurrentBracket,get:async(path,cap)=>{allow(path,cap,false);return get(path,cap);},
  rawGet:async(path,cap)=>{allow(path,cap,true);return rawGet(path,cap);}});
 must(value.name===name&&value.bytes.length===size&&createHash('sha256').update(value.bytes).digest('hex')===digest);
 // No source bytes, identifiers or secret values emitted by this adapter.
 return Object.freeze({method:value.method,metadataGets:count});
}
