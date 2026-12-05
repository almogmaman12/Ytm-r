'use strict';
// Generate a CycloneDX inventory from actual NuGet restore assets, not guesses
// from csproj declarations. Runtime-specific resolved package dependencies are included.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=process.argv[2],assetsPaths=process.argv.slice(3);
assert(out&&assetsPaths.length,'Usage: nuget-sbom.cjs output.json path/to/project.assets.json [...]');
const components=new Map(),deps=new Map(),roots=new Set();
const ref=(id,version)=>'pkg:nuget/'+encodeURIComponent(id.toLowerCase())+'@'+encodeURIComponent(version);
for(const filename of assetsPaths){
 const a=JSON.parse(fs.readFileSync(filename,'utf8'));
 assert(a.libraries&&a.targets&&a.project?.restore?.projectName,'Invalid NuGet restore assets: '+filename);
 const root='project:'+a.project.restore.projectName;
 roots.add(root);
 components.set(root,{type:'application',name:a.project.restore.projectName,'bom-ref':root});
 if(!deps.has(root))deps.set(root,new Set());
 for(const [key,l] of Object.entries(a.libraries)){
  if(l.type!=='package')continue;
  const cut=key.lastIndexOf('/'),name=key.slice(0,cut),version=key.slice(cut+1),purl=ref(name,version);
  components.set(purl,{type:'library',name,version,purl,'bom-ref':purl});
  if(!deps.has(purl))deps.set(purl,new Set());
 }
 for(const target of Object.values(a.targets)){
  const resolved=new Map();
  for(const [key,l] of Object.entries(target))if(l.type==='package'||a.libraries[key]?.type==='package'){
   const cut=key.lastIndexOf('/'),name=key.slice(0,cut),version=key.slice(cut+1);resolved.set(name.toLowerCase(),ref(name,version));
  }
  for(const [key,l] of Object.entries(target)){
   const cut=key.lastIndexOf('/'),purl=resolved.get(key.slice(0,cut).toLowerCase());
   if(!purl)continue;
   for(const name of Object.keys(l.dependencies||{})){const child=resolved.get(name.toLowerCase());if(child&&child!==purl)deps.get(purl).add(child);}
  }
  // Direct dependencies are taken from the project frameworks; target runtime
  // packs and transitive dependencies remain in the complete component list.
  for(const f of Object.values(a.project.frameworks||{}))for(const name of Object.keys(f.dependencies||{})){const child=resolved.get(name.toLowerCase());if(child)deps.get(root).add(child);}
 }
}
assert(components.size>roots.size,'No restored NuGet packages found');
const bom={bomFormat:'CycloneDX',specVersion:'1.5',version:1,metadata:{timestamp:new Date().toISOString(),component:{type:'application',name:'YTM Remote Windows source build','bom-ref':'ytm-windows'}},components:[...components.values()].sort((a,b)=>a['bom-ref'].localeCompare(b['bom-ref'])),dependencies:[{ref:'ytm-windows',dependsOn:[...roots].sort()},...[...deps].map(([ref,children])=>({ref,dependsOn:[...children].sort()}))]};
fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(bom,null,2)+'\n');
console.log('Generated CycloneDX inventory with '+components.size+' components from restored NuGet assets.');
