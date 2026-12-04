
/* Owner-only ephemeral read-only file viewer; no localStorage, IndexedDB or downloads. */
let filePending=null,fileStack=[],filePage=0,fileRows=[],fileView=null,fileUrl=null,fileRecents=[],fileFavorites=new Map(),fileEpoch=0,fileAutoLoaded=false,fileAllowed=null;
const fileLabels={desktop:'Desktop',documents:'Documents',downloads:'Downloads'};
function fileNode(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function fileButton(label,fn){const b=fileNode('button','secondary',phoneT(label));b.type='button';b.onclick=fn;return b;}
function fileStatus(s){$('pcFilesStatus').textContent=phoneT(s);}
function fileClear(){
  fileAutoLoaded=false;fileAllowed=null;fileEpoch++;if(filePending)clearTimeout(filePending.timer);filePending=null;
  if(fileUrl)URL.revokeObjectURL(fileUrl);fileUrl=null;fileStack=[];fileRows=[];fileView=null;fileRecents=[];fileFavorites.clear();
  $('pcFilesList').replaceChildren();$('pcFilesPreview').replaceChildren();$('pcFilesRoots').replaceChildren();$('pcFilesSearch').value='';fileStatus('Open a permitted folder to view files.');
}
function fileVisible(){return view==='pc'&&pcSection==='files'&&!!getToken()&&!!getCode()&&!phonePaused&&!document.hidden&&ws?.readyState===1&&ws.phoneAuthed;}
function fileB64(bytes){let s='';for(const x of bytes)s+=String.fromCharCode(x);return btoa(s);}
function fileBytes(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
async function fileRequest(action,entry='',page=0,record=null){
  if(!fileVisible()){fileStatus('Connect to your Windows PC first.');return;}
  if(filePending)return;
  if(action==='roots')fileAutoLoaded=true;
  const epoch=fileEpoch;const request=reqId();const p={request,action,record,page,parts:[],epoch};filePending=p;
  fileStatus('Loading from your PC…');
  p.timer=setTimeout(()=>{if(filePending===p){filePending=null;fileStatus('No response. Check the companion version or connection.');}},45000);
  try{
    p.keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
    const key=fileB64(new Uint8Array(await crypto.subtle.exportKey('spki',p.keys.publicKey)));
    if(filePending!==p||!fileVisible())throw Error('Cancelled');
    if(!rawCmd('pc_files',{request,action,entry,page,key}))throw Error('Not connected');
  }catch{if(filePending===p){clearTimeout(p.timer);filePending=null;fileStatus('Could not request files securely.');}}
}
async function fileReceive(m){
  const p=filePending;if(!p||m.request!==p.request||!fileVisible())return;
  function fail(){if(filePending===p){clearTimeout(p.timer);filePending=null;fileStatus('Could not open this preview securely.');}}
  if(m.error){clearTimeout(p.timer);filePending=null;if(m.error==='File access is disabled on Windows.')fileClear();fileStatus(m.error);return;}
  try{
    if(!Number.isInteger(m.total)||m.total<1||m.total>101||m.index!==p.parts.length||typeof m.data!=='string'||m.data.length>40000)throw Error();
    if(m.index===0){p.total=m.total;p.key=m.key;p.iv=m.iv;}
    if(m.total!==p.total||m.key!==p.key||m.iv!==p.iv)throw Error();
    p.parts.push(fileBytes(m.data));
    if(p.parts.length!==p.total)return;
    clearTimeout(p.timer);
    const peer=await crypto.subtle.importKey('spki',fileBytes(p.key),{name:'ECDH',namedCurve:'P-256'},false,[]);
    const bits=await crypto.subtle.deriveBits({name:'ECDH',public:peer},p.keys.privateKey,256);
    const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',bits),'AES-GCM',false,['decrypt']);
    const all=new Uint8Array(p.parts.reduce((n,b)=>n+b.length,0));let pos=0;for(const b of p.parts){all.set(b,pos);pos+=b.length;}
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:fileBytes(p.iv),additionalData:new TextEncoder().encode(p.request)},key,all);
    if(filePending!==p||!fileVisible()||fileEpoch!==p.epoch)return;
    filePending=null;const d=JSON.parse(new TextDecoder().decode(clear));if(d.error){if(d.error==='File access is disabled on Windows.')fileClear();fileStatus(d.error);return;}
    if(d.kind==='roots'){
      const root=$('pcFilesRoots');root.replaceChildren();
      for(const id of d.roots||[])if(fileLabels[id])root.append(fileButton(fileLabels[id],()=>{fileStack=[{id,name:fileLabels[id]}];fileOpenFolder(0);}));
      fileStatus('Choose a folder. Files are read only.');
    }else if(d.kind==='list'){
      filePage=d.page;fileView=d;fileRows=d.items||[];fileRender();
    }else if(d.kind==='text'||d.kind==='image'||d.kind==='word'){
      if(p.record){fileRecents=[p.record,...fileRecents.filter(x=>x.id!==p.record.id)].slice(0,12);fileShowPreview(d,p.record);}
    }
  }catch{fail();}
}
function fileClosePreview(){if(fileUrl)URL.revokeObjectURL(fileUrl);fileUrl=null;$('pcFilesPreview').replaceChildren();}
function fileOpenFolder(page=0){if(filePending||!fileStack.length)return;fileClosePreview();fileRequest('list',fileStack.at(-1).id,page);}
function fileWordBlock(parent,b){
  if(!b||typeof b!=='object')return;
  if(b.kind==='table'){
    const table=fileNode('table','pc-word-table');
    for(const row of b.rows||[]){const tr=fileNode('tr');for(const cell of row){const td=fileNode('td');for(const item of cell)fileWordBlock(td,item);tr.append(td);}table.append(tr);}parent.append(table);return;
  }
  const p=fileNode('p','pc-word-paragraph');p.dir=b.rtl?'rtl':'auto';if(['left','right','center','justify'].includes(b.align))p.style.textAlign=b.align;
  if(b.heading)p.classList.add('pc-word-heading');
  for(const r of b.runs||[]){
    if(r.image&&['image/png','image/jpeg','image/gif','image/webp'].includes(r.mime)){const img=fileNode('img','pc-word-image');img.src='data:'+r.mime+';base64,'+r.image;img.alt='';p.append(img);continue;}
    const span=fileNode('span','',r.text||'');
    if(r.bold)span.style.fontWeight='bold';if(r.italic)span.style.fontStyle='italic';if(r.underline)span.style.textDecoration='underline';
    if(Number.isFinite(r.size))span.style.fontSize=Math.max(10,Math.min(32,r.size))+'pt';
    if(typeof r.color==='string'&&/^[0-9a-f]{6}$/i.test(r.color))span.style.color='#'+r.color;
    p.append(span);
  }
  parent.append(p);
}
function fileShowPreview(d,r){
  fileClosePreview();const box=$('pcFilesPreview');
  const heading=fileNode('div','pc-files-heading');heading.append(fileNode('strong','',r.name),fileButton('Close preview',fileClosePreview));box.append(heading);
  if(d.kind==='word'){
    box.append(fileNode('p','hint',phoneT('Reflowed Word preview; page layout may differ.')));
    const paper=fileNode('div','pc-file-paper');for(const block of d.blocks||[])fileWordBlock(paper,block);box.append(paper);
  }else if(d.kind==='text'){
    if(d.approximate)box.append(fileNode('p','hint',phoneT('Text preview; original formatting may differ.')));
    const pre=fileNode('pre','pc-file-text',d.text);pre.dir='auto';box.append(pre);
  }else if(['image/jpeg','image/png','image/gif','image/webp'].includes(d.mime)){
    fileUrl=URL.createObjectURL(new Blob([fileBytes(d.data)],{type:d.mime}));
    const img=fileNode('img','pc-file-image');img.src=fileUrl;img.alt=r.name;box.append(img);
    if(d.pages>1){const nav=fileNode('div','ops-actions');if(d.page>0)nav.append(fileButton('Previous page',()=>fileRequest('preview',r.id,d.page-1,r)));nav.append(fileNode('span','',String(d.page+1)+' / '+d.pages));if(d.page+1<d.pages)nav.append(fileButton('Next page',()=>fileRequest('preview',r.id,d.page+1,r)));box.append(nav);}
  }
  fileStatus('Read-only preview. Original file unchanged.');box.scrollIntoView({block:'start',behavior:'smooth'});
}
function fileRender(items=fileRows){
  const q=$('pcFilesSearch').value.trim().toLowerCase(),sort=$('pcFilesSort').value;
  const root=$('pcFilesList');root.replaceChildren();
  const top=fileNode('div','ops-actions');if(fileStack.length>1)top.append(fileButton('Back',()=>{if(!filePending){fileStack.pop();fileOpenFolder();}}));
  top.append(fileNode('strong','',fileStack.map(x=>phoneT(x.name)).join(' / ')));root.append(top);
  const sorted=items.filter(x=>x.name.toLowerCase().includes(q)).sort((a,b)=>Number(b.folder)-Number(a.folder)||(sort==='date'?b.modified-a.modified:sort==='size'?b.size-a.size:a.name.localeCompare(b.name)));
  for(const r of sorted){
    const row=fileNode('div','pc-file-row');const b=fileButton((r.folder?'📁 ':r.ext==='.pdf'?'PDF · ':'▤ ')+r.name,()=>{if(filePending)return;if(r.folder){fileStack.push({id:r.id,name:r.name});fileOpenFolder();}else fileRequest('preview',r.id,0,r);});
    b.classList.add('pc-file-open');row.append(b);
    if(!r.folder){const fav=fileButton(fileFavorites.has(r.id)?'★':'☆',()=>{if(fileFavorites.has(r.id))fileFavorites.delete(r.id);else fileFavorites.set(r.id,r);fav.textContent=fileFavorites.has(r.id)?'★':'☆';});fav.setAttribute('aria-label','Favorite');row.append(fav);}
    root.append(row);
  }
  if(!sorted.length)root.append(fileNode('p','hint',phoneT('No matching files.')));
  if(items===fileRows){const nav=fileNode('div','ops-actions');if(filePage>0)nav.append(fileButton('Previous page',()=>fileOpenFolder(filePage-1)));if(fileView?.more)nav.append(fileButton('Next page',()=>fileOpenFolder(filePage+1)));root.append(nav);}
  fileStatus('Read only · '+sorted.length+' '+phoneT('items'));
}
$('pcFilesRefresh').onclick=()=>fileStack.length?fileOpenFolder(filePage):fileRequest('roots');
$('pcFilesSearch').oninput=()=>fileRender();
$('pcFilesSort').onchange=()=>fileRender();
$('pcFilesRecent').onclick=()=>fileRender(fileRecents);
$('pcFilesFavorites').onclick=()=>fileRender([...fileFavorites.values()]);
function fileSectionChanged(section){if(section==='files'){if(!document.hidden&&fileVisible()&&fileAllowed!==false&&!fileAutoLoaded&&!filePending)fileRequest('roots');}else fileClear();}
document.addEventListener('visibilitychange',()=>{if(document.hidden)fileClear();else if(view==='pc'&&pcSection==='files')fileSectionChanged('files');});
