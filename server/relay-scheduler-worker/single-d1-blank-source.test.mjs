import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readExactSingleD1Blank,maxD1BlankSourceGets,maxD1SetupMetadataGets} from './single-d1-blank-source.mjs';
const h=x=>createHash('sha256').update(x).digest('hex'),uuid=n=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789abc';
const blank=Buffer.from('export default {fetch(){return new Response(null,{status:404})}};');
const target={appName:'ytmr-d1-qualification-synthetic',authorityName:'ytmr-d1-authority-synthetic',appWorkerId:'a'.repeat(32),authorityWorkerId:'b'.repeat(32),appBlankVersion:uuid(1),authorityBlankVersion:uuid(2),appBlankDeploymentId:uuid(3),authorityBlankDeploymentId:uuid(4),appBlankModuleName:'worker.mjs',authorityBlankModuleName:'worker.mjs',appBlankModuleBytes:blank.length,authorityBlankModuleBytes:blank.length,appBlankModuleDigest:h(blank),authorityBlankModuleDigest:h(blank)};
function transport(which,mode,fault=null){
 const id=target[which+'WorkerId'],name=target[which+'Name'],version=target[which+'BlankVersion'],deployment=target[which+'BlankDeploymentId'],vp='workers/'+id+'/versions/',sp='scripts/'+name;
 let calls=[],latest=0;
 const module={name:'worker.mjs',content_type:'application/javascript+module',content_base64:blank.toString('base64')},meta={id:version,main_module:'worker.mjs'};
 return {calls,get:async(path,cap)=>{
  calls.push({path,raw:false});assert(cap<=256*1024);assert(path.startsWith(vp)||path.startsWith(sp+'/'));
  if(path===vp+version){
   if(fault==='http')throw Error('synthetic denial');
   if(fault==='bindings')return {...meta,bindings:[{name:'OTHER'}]};
   if(mode==='complete')return {...meta,bindings:[],modules:[module]};
   return {...meta,...(mode==='included'?{env:{}}:{})};
  }
  if(path===vp+version+'?include=modules'){
   if(fault==='null-modules')return {...meta,modules:null};
   return {...meta,...(mode==='legacy'?{}:{modules:[module]})};
  }
  if(path===vp+'latest'){latest++;return {...meta,...(fault==='latest-drift'&&latest===2?{id:uuid(8)}:{})};}
  if(path===sp+'/settings')return {bindings:fault==='settings-nonempty'?[{name:'OTHER'}]:[]};
  if(path===sp+'/deployments?page=1&per_page=1')return {deployments:[{id:fault==='deployment-drift'?uuid(9):deployment,versions:[{version_id:version,percentage:100}]}]};
  throw Error('unexpected mock metadata path');
 },rawGet:async(path,cap)=>{
  calls.push({path,raw:true});assert.equal(path,sp);assert(cap<=128*1024);
  const form=new FormData();form.append('worker.mjs',new Blob([fault==='wrong-byte'?Buffer.from('wrong'):blank],{type:'application/javascript+module'}),'worker.mjs');
  if(fault==='extra-file')form.append('extra.js',new Blob([blank],{type:'application/javascript+module'}),'extra.js');
  const response=new Response(form);return {bytes:Buffer.from(await response.arrayBuffer()),contentType:response.headers.get('content-type')};
 }};
}
test('each exact D1 Worker uses its own fixed Reader paths, minimal immutable proof and bounded legacy/settings fallback',async()=>{
 for(const which of ['app','authority']){
  for(const [mode,expected,count] of [['complete','immutable_modules',1],['included','immutable_modules',2],['settings','immutable_modules_with_settings',6],['legacy','bracketed_legacy',7]]){
   const t=transport(which,mode);const r=await readExactSingleD1Blank({target,which,get:t.get,rawGet:t.rawGet});
   assert.deepEqual(r,{method:expected,metadataGets:count});assert.equal(t.calls.length,count);
   assert.equal(t.calls.filter(x=>x.raw).length,mode==='legacy'?1:0);
  }
 }
 assert.equal(maxD1BlankSourceGets,7);assert.equal(maxD1SetupMetadataGets,2*(3+7)+15);
});
test('malformed explicit metadata, denial, foreign active state or source mismatch has no success/fallback retry',async()=>{
 for(const which of ['app','authority']){
  for(const fault of ['http','bindings','null-modules','latest-drift','settings-nonempty','deployment-drift','wrong-byte','extra-file']){
   const t=transport(which,'legacy',fault);await assert.rejects(readExactSingleD1Blank({target,which,get:t.get,rawGet:t.rawGet}));
   assert.ok(t.calls.length<=7);if(['http','bindings','null-modules','settings-nonempty'].includes(fault))assert.equal(t.calls.filter(x=>x.raw).length,0);
   if(['http','bindings'].includes(fault))assert.equal(t.calls.length,1);
  }
  const t=transport(which,'complete'),wrong={...target,[which+'BlankModuleDigest']:h('wrong')};
  await assert.rejects(readExactSingleD1Blank({target:wrong,which,get:t.get,rawGet:t.rawGet}));assert.equal(t.calls.length,1);
 }
});
