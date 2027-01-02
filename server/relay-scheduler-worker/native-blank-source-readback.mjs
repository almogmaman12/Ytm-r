// Scoped, read-only source proof. Callers must first verify exact Worker and
// single active deployment; never invoke on a live application Worker.
// Cloudflare's version schema permits omitted bindings/modules. Omission is
// not evidence of emptiness; only explicit authoritative settings may prove it.
const own=(x,k)=>Object.hasOwn(x,k),empty=x=>Array.isArray(x)&&x.length===0;
const must=x=>{if(x!==true)throw Error('Blank source readback unconfirmed');};
const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const safeName=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(x)&&x.split('/').every(p=>p!==''&&p!=='.'&&p!=='..');
const maxSource=64*1024;
const unspecified=x=>x===undefined||x===null,noTag=x=>unspecified(x)||x==='';
function resourceMetadata(v){
 must(obj(v)&&noTag(v.migration_tag)&&unspecified(v.assets)&&(unspecified(v.containers)||empty(v.containers)));
 if(!unspecified(v.exports))must(obj(v.exports)&&Object.entries(v.exports).every(([name,e])=>name==='default'&&obj(e)&&e.type==='worker'&&!own(e,'storage')&&!own(e,'state')));
 if(!unspecified(v.migrations))must(obj(v.migrations)&&Object.entries(v.migrations).every(([k,x])=>['old_tag','new_tag'].includes(k)?noTag(x):['steps','deleted_classes','new_classes','new_sqlite_classes','renamed_classes','transferred_classes'].includes(k)&&empty(x)));
 if(!unspecified(v.exports_reconciliation))must(obj(v.exports_reconciliation)&&Object.entries(v.exports_reconciliation).every(([k,x])=>['created','deleted','info','removable_entries','renamed','transfer_pending','transferred','updated','warnings'].includes(k)&&empty(x)));
}
function metadata(v,id){
 resourceMetadata(v);must(v.id===id&&(!own(v,'bindings')||empty(v.bindings))&&(!own(v,'env')||obj(v.env)&&Object.keys(v.env).length===0));
 if(own(v,'main_module'))must(safeName(v.main_module));
}
function moduleBytes(v){
 if(!own(v,'modules'))return null;
 must(Array.isArray(v.modules)&&v.modules.length===1);const m=v.modules[0];
 must(obj(m)&&safeName(m.name)&&m.content_type==='application/javascript+module'&&typeof m.content_base64==='string'&&m.content_base64.length<=4*Math.ceil(maxSource/3));
 if(own(v,'main_module'))must(m.name===v.main_module);
 const b=Buffer.from(m.content_base64,'base64');must(b.length>0&&b.length<=maxSource&&b.toString('base64')===m.content_base64);
 return {name:m.name,bytes:b};
}
function active(d,versionId,deploymentId){
 must(Array.isArray(d?.deployments)&&d.deployments.length===1);
 const a=d.deployments[0];must(a?.id===deploymentId&&Array.isArray(a.versions)&&a.versions.length===1&&a.versions[0]?.version_id===versionId&&a.versions[0]?.percentage===100);
}
async function legacyModule({bytes,contentType},name){
 must(Buffer.isBuffer(bytes)&&typeof contentType==='string'&&contentType.length<=200&&bytes.length>0&&bytes.length<=128*1024&&safeName(name));
 // Exact multipart file bytes only, no text reconstruction, JSON metadata,
 // additional modules, duplicate fields or ambiguous content type accepted.
 must(/^multipart\/form-data;\s*boundary=(?:"[a-zA-Z0-9'()+_,.\/:=?-]{1,70}"|[a-zA-Z0-9'()+_,.\/:=?-]{1,70})$/i.test(contentType));
 const parts=[...(await new Response(bytes,{headers:{'Content-Type':contentType}}).formData()).entries()];
 must(parts.length===1);const [field,file]=parts[0];
 must(field===name&&typeof file!=='string'&&file.name===name&&file.type==='application/javascript+module'&&file.size>0&&file.size<=maxSource);
 return {name,bytes:Buffer.from(await file.arrayBuffer())};
}
export async function readBlankWorkerSource({workerId,workerName,versionId,deploymentId,get,rawGet,mark=()=>{},requireCurrentBracket=false}){
 const version='workers/'+workerId+'/versions/',script='scripts/'+workerName;
 mark('blank_version_metadata');const v=await get(version+versionId,256*1024);metadata(v,versionId);
 let m=moduleBytes(v),included=v;
 if(!m){mark('blank_immutable_modules');included=await get(version+versionId+'?include=modules',256*1024);metadata(included,versionId);m=moduleBytes(included);}
 if(v.main_module&&included.main_module)must(v.main_module===included.main_module);
 const name=v.main_module??included.main_module;
 if(m)must(safeName(name)&&m.name===name);
 // Either successful immutable response may constitute explicit bindings/env
 // proof; any contradictory or malformed present field has already failed.
 if(!requireCurrentBracket&&m&&(own(v,'bindings')||own(included,'bindings')||own(v,'env')||own(included,'env')))return {...m,method:'immutable_modules'};
 mark('blank_latest_before');const before=await get(version+'latest',256*1024);metadata(before,versionId);if(before.main_module&&name)must(before.main_module===name);const bm=moduleBytes(before);if(bm)must(m!==null&&bm.name===m.name&&bm.bytes.equals(m.bytes));
 mark('blank_authoritative_settings');const settings=await get(script+'/settings',256*1024);
 resourceMetadata(settings);must(own(settings,'bindings')&&empty(settings.bindings)&&(!own(settings,'env')||obj(settings.env)&&Object.keys(settings.env).length===0));
 if(own(settings,'main_module'))must(safeName(settings.main_module)&&(!name||settings.main_module===name));
 let method='immutable_modules_with_settings';
 if(!m){mark('blank_legacy_source');m=await legacyModule(await rawGet(script,128*1024),name);method='bracketed_legacy';}
 mark('blank_latest_after');const after=await get(version+'latest',256*1024);metadata(after,versionId);if(after.main_module&&name)must(after.main_module===name);const am=moduleBytes(after);if(am)must(am.name===m.name&&am.bytes.equals(m.bytes));
 mark('blank_deployment_after');active(await get(script+'/deployments?page=1&per_page=1',256*1024),versionId,deploymentId);
 return {...m,method};
}
