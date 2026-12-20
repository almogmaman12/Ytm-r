/* Owner-only, origin-local copy of issued bearer URLs. Neon retains only hashes. */
let aiLinkDatabase;
function aiLinkOpen(){
  if(!aiLinkDatabase)aiLinkDatabase=new Promise((resolve,reject)=>{
    const request=indexedDB.open('ytmr-owner-ai-links',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('vault');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error('Link vault unavailable'));
  }).catch(e=>{aiLinkDatabase=null;throw e;});
  return aiLinkDatabase;
}
async function aiLinkValue(op,id,value){
  const db=await aiLinkOpen();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('vault',op==='get'?'readonly':'readwrite'),store=tx.objectStore('vault');
    const req=op==='put'?store.put(value,id):op==='add'?store.add(value,id):op==='delete'?store.delete(id):store.get(id);
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=tx.onerror=()=>reject(tx.error||req.error||Error('Link vault unavailable'));
  });
}
async function aiLinkScope(identity){
  const encode=s=>new TextEncoder().encode(s);
  const scope=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encode('YTM AI links v1\n'+identity))),b=>b.toString(16).padStart(2,'0')).join('');
  const keyId='key:'+scope;
  let key=await aiLinkValue('get',keyId);
  if(!key){
    key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    try{await aiLinkValue('add',keyId,key);}catch{key=await aiLinkValue('get',keyId);if(!key)throw Error('Link vault unavailable');}
  }
  return {key,row:id=>'url:'+scope+':'+id,aad:(id,version)=>encode(scope+':'+id+':'+version),encode};
}
async function aiLinkKeep(identity,link){
  if(!/^[0-9a-f]{24}$/.test(link.version||''))throw Error('Link version unavailable');
  const v=await aiLinkScope(identity),iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:v.aad(link.id,link.version)},v.key,v.encode(link.url));
  await aiLinkValue('put',v.row(link.id),{version:link.version,iv,data});
}
async function aiLinkRecall(identity,d){
  if(!/^[0-9a-f]{32}$/.test(d?.id||'')||!/^[0-9a-f]{24}$/.test(d.linkVersion||''))return null;
  const v=await aiLinkScope(identity),entry=await aiLinkValue('get',v.row(d.id));
  if(!entry||entry.version!==d.linkVersion)return null;
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:entry.iv,additionalData:v.aad(d.id,d.linkVersion)},v.key,entry.data);
  return new TextDecoder().decode(data);
}
async function aiLinkForget(identity,id){
  const v=await aiLinkScope(identity);await aiLinkValue('delete',v.row(id));
}
