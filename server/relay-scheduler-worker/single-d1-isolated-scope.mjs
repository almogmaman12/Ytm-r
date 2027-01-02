// Common strict target and readback contract for isolated setup and functional
// readers. No I/O, no provider credential, no production path.
import {createHash} from 'node:crypto';
import {canonical} from './native-do-isolated-qualification-plan.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const must=x=>{if(x!==true)throw Error('Isolated single D1 target or references unconfirmed');};
export const targetFields=Object.freeze(['account','appName','authorityName','appWorkerId','authorityWorkerId','accountSubdomain','appBlankVersion','authorityBlankVersion','appBlankDeploymentId','authorityBlankDeploymentId','appBlankModuleName','authorityBlankModuleName','appBlankModuleBytes','authorityBlankModuleBytes','appBlankModuleDigest','authorityBlankModuleDigest','databaseId','excludedDatabaseIds','reviewerId','functionalEnvironmentId']);
export function verifyTarget(t,pin){
 must(hex(pin)&&exact(t,targetFields)&&sha(canonical(t))===pin&&[t.account,t.appWorkerId,t.authorityWorkerId].every(x=>hex(x,32))&&new Set([t.account,t.appWorkerId,t.authorityWorkerId]).size===3);
 must(/^ytmr-d1-qualification-[a-z0-9-]{8,36}$/.test(t.appName)&&/^ytmr-d1-authority-[a-z0-9-]{8,36}$/.test(t.authorityName)&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(t.accountSubdomain)&&uuid(t.appBlankVersion)&&uuid(t.authorityBlankVersion)&&t.appBlankVersion!==t.authorityBlankVersion&&uuid(t.appBlankDeploymentId)&&uuid(t.authorityBlankDeploymentId)&&t.appBlankDeploymentId!==t.authorityBlankDeploymentId&&[t.appBlankModuleName,t.authorityBlankModuleName].every(x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:js|mjs)$/.test(x))&&[t.appBlankModuleBytes,t.authorityBlankModuleBytes].every(x=>pos(x)&&x<=64*1024)&&hex(t.appBlankModuleDigest)&&hex(t.authorityBlankModuleDigest)&&uuid(t.databaseId)&&Array.isArray(t.excludedDatabaseIds)&&t.excludedDatabaseIds.length>=2&&new Set(t.excludedDatabaseIds).size===t.excludedDatabaseIds.length&&t.excludedDatabaseIds.every(uuid)&&!t.excludedDatabaseIds.includes(t.databaseId)&&pos(t.reviewerId)&&pos(t.functionalEnvironmentId));
 return t;
}
export function verifyFunctionalTarget(x,pin){
 const t=verifyTarget(x.target,pin),p=x.recipeInput;
 must(x.targetDigest===pin&&x.account===t.account&&x.app.workerId===t.appWorkerId&&x.authority.workerId===t.authorityWorkerId&&x.reviewerId===t.reviewerId&&x.environmentId===t.functionalEnvironmentId);
 must(p.workerName===t.appName&&p.authorityWorkerName===t.authorityName&&p.origin==='https://'+t.appName+'.'+t.accountSubdomain+'.workers.dev'&&p.databaseId===t.databaseId&&canonical(p.excludedDatabaseIds)===canonical(t.excludedDatabaseIds));
 must(![t.appBlankDeploymentId,t.authorityBlankDeploymentId].includes(x.app.deploymentId)&&![t.appBlankDeploymentId,t.authorityBlankDeploymentId].includes(x.authority.deploymentId));
 must(![t.appBlankVersion,t.authorityBlankVersion].includes(x.app.versionId)&&![t.appBlankVersion,t.authorityBlankVersion].includes(x.authority.versionId));
 must(![t.account,t.appWorkerId,t.authorityWorkerId].includes(x.namespaceId));
 return t;
}
// Cloudflare Get Worker references are INBOUND consumers, not outgoing
// binding rows. The application has no consumers; only the known app may
// consume the authority class. The separate version check pins class/script.
export function verifiedReferences(refs,{target,authorityOnly,linked,namespaceId},onFailure=()=>{}){
 // Report a fixed predicate class, never the provider's reference values.
 const check=(label,value)=>{if(value!==true)onFailure(label);must(value);};
 check('references_shape',exact(refs,['domains','workers','queues','durable_objects','dispatch_namespace_outbounds']));
 for(const k of ['domains','workers','queues','dispatch_namespace_outbounds'])check('references_'+k,Array.isArray(refs[k])&&refs[k].length===0);
 check('references_do_shape',Array.isArray(refs.durable_objects));
 if(authorityOnly&&linked){
  check('references_do_link_count',refs.durable_objects.length===1);check('references_do_namespace_format',hex(namespaceId,32));const r=refs.durable_objects[0];
  check('references_do_link_shape',exact(r,['namespace_id','namespace_name','worker_id','worker_name']));
  check('references_do_namespace',r.namespace_id===namespaceId);
  check('references_do_worker_id',r.worker_id===target.appWorkerId);
  check('references_do_worker_name',r.worker_name===target.appName);
  check('references_do_namespace_name',typeof r.namespace_name==='string'&&r.namespace_name.length>0&&r.namespace_name.length<=256);
 }else check('references_do_unlinked_empty',refs.durable_objects.length===0);
 return sha(canonical(refs));
}
