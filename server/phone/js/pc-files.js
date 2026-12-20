
/* Owner-only ephemeral read-only file viewer; no localStorage, IndexedDB or downloads. */
let filePending=null,fileStack=[],filePage=0,fileRows=[],fileView=null,fileUrl=null,fileRecents=[],fileFavorites=new Map(),fileMode='folder',fileFavoritesSupported=false,fileLiveSupported=false,fileLiveTimer=null,fileEpoch=0,fileAutoLoaded=false,fileAllowed=null,fileReader=null,fileReaderState=null;
let fileWatchesSupported=false,fileWatches=[],fileEditSupported=false,fileEditState=null;
const fileLabels={desktop:'Desktop',documents:'Documents',downloads:'Downloads'};
function fileNode(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function fileButton(label,fn){const b=fileNode('button','secondary',phoneT(label));b.type='button';b.onclick=fn;return b;}
function fileStatus(s){$('pcFilesStatus').textContent=phoneT(s);if(fileReaderState&&s!=='Read-only preview. Original file unchanged.')fileReaderState.note.textContent=phoneT(s);}
function fileClear(){
  if(typeof aiDocsClear==='function')aiDocsClear();
  fileEditSupported=false;fileAutoLoaded=false;fileAllowed=null;fileWatchesSupported=false;fileWatches=[];$('pcFilesWatches').hidden=true;$('pcFilesPush').hidden=true;fileEpoch++;if(filePending)clearTimeout(filePending.timer);filePending=null;
  fileClosePreview();fileStack=[];fileRows=[];fileView=null;fileRecents=[];fileFavorites.clear();fileMode='folder';fileFavoritesSupported=false;fileLiveSupported=false;
  $('pcFilesList').replaceChildren();$('pcFilesPreview').replaceChildren();$('pcFilesRoots').replaceChildren();$('pcFilesSearch').value='';fileStatus('Open a permitted folder to view files.');
}
function fileVisible(){return view==='pc'&&pcSection==='files'&&!!getToken()&&!!getCode()&&!phonePaused&&!document.hidden&&ws?.readyState===1&&ws.phoneAuthed;}
function fileB64(bytes){let s='';for(const x of bytes)s+=String.fromCharCode(x);return btoa(s);}
function fileBytes(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
async function fileRequest(action,entry='',page=0,record=null,revision='',editDraft=null,aiGrant=null){
  const authError=message=>{if(action==='ai_authorize')aiDocsAuthorizeError(message,aiGrant);};
  if(!fileVisible()){fileStatus('Connect to your Windows PC first.');authError('Send request again after reconnecting.');return;}
  if(filePending){authError('The PC is busy with another document request. Try again shortly.');return;}
  if(action==='roots')fileAutoLoaded=true;
  const epoch=fileEpoch;const request=reqId();const p={request,action,record,page,parts:[],epoch,aiGrant};filePending=p;
  if(action!=='live')fileStatus('Loading from your PC…');
  p.timer=setTimeout(()=>{if(filePending===p){filePending=null;fileStatus('No response. Check the companion version or connection.');authError('Windows did not answer the document authorization request.');if(fileReaderState){fileReaderState.index=fileReaderState.loaded;fileReaderState.label.textContent=(fileReaderState.loaded+1)+' / '+fileReaderState.pages;}}},45000);
  try{
    p.keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
    const key=fileB64(new Uint8Array(await crypto.subtle.exportKey('spki',p.keys.publicKey)));
    if(filePending!==p||!fileVisible())throw Error('Cancelled');
    let encrypted={};
    if(action==='ai_authorize')encrypted=aiGrant;
    if(action==='edit_copy'){
      if(!editDraft||!editDraft.key)throw Error('Expired edit');
      const plain=new TextEncoder().encode(JSON.stringify(editDraft.operations));if(plain.length>10000)throw Error('Edit too large');
      const iv=crypto.getRandomValues(new Uint8Array(12)),aes=await crypto.subtle.importKey('raw',fileBytes(editDraft.key),'AES-GCM',false,['encrypt']);
      const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(request+':'+entry+':'+editDraft.revision)},aes,plain);
      encrypted={editRevision:editDraft.revision,editIv:fileB64(iv),editData:fileB64(new Uint8Array(data))};
    }
    if(filePending!==p||!fileVisible())throw Error('Cancelled');
    if(!rawCmd('pc_files',{request,action,entry,page,key,...(action==='live'?{revision}:{}),...encrypted}))throw Error('Not connected');
  }catch{if(filePending===p){clearTimeout(p.timer);filePending=null;fileStatus('Could not request files securely.');authError('Could not request files securely.');}}
}
async function fileReceive(m){
  const p=filePending;if(!p||m.request!==p.request||!fileVisible())return;
  const authError=message=>{if(p.action==='ai_authorize')aiDocsAuthorizeError(message,p.aiGrant);};
  function fail(){if(filePending===p){clearTimeout(p.timer);filePending=null;fileStatus('Could not open this preview securely.');authError('Could not read the secure response from Windows.');}}
  if(m.error){clearTimeout(p.timer);filePending=null;if(fileReaderState){fileReaderState.index=fileReaderState.loaded;fileReaderState.label.textContent=(fileReaderState.loaded+1)+' / '+fileReaderState.pages;}if(m.error==='File access is disabled on Windows.'&&p.action!=='ai_authorize')fileClear();if(m.error==='File access is disabled on Windows.'||m.error==='Windows does not allow reading unsaved Word changes.')aiDocsPermission(false);authError(m.error);fileStatus(m.error);return;}
  try{
    if(!Number.isInteger(m.total)||m.total<1||m.total>101||m.index!==p.parts.length||typeof m.data!=='string'||m.data.length>40000)throw Error();
    if(m.index===0){p.total=m.total;p.key=m.key;p.iv=m.iv;}
    if(m.total!==p.total||m.key!==p.key||m.iv!==p.iv)throw Error();
    p.parts.push(fileBytes(m.data));
    if(p.parts.length!==p.total)return;
    const peer=await crypto.subtle.importKey('spki',fileBytes(p.key),{name:'ECDH',namedCurve:'P-256'},false,[]);
    const bits=await crypto.subtle.deriveBits({name:'ECDH',public:peer},p.keys.privateKey,256);
    const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',bits),'AES-GCM',false,['decrypt']);
    const all=new Uint8Array(p.parts.reduce((n,b)=>n+b.length,0));let pos=0;for(const b of p.parts){all.set(b,pos);pos+=b.length;}
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:fileBytes(p.iv),additionalData:new TextEncoder().encode(p.request)},key,all);
    if(filePending!==p||!fileVisible()||fileEpoch!==p.epoch)return;
    const d=JSON.parse(new TextDecoder().decode(clear));clearTimeout(p.timer);filePending=null;
    if(p.action==='ai_authorize'){
      if(d?.error){if(d.error==='File access is disabled on Windows.'||d.error==='Windows does not allow reading unsaved Word changes.')aiDocsPermission(false);authError(d.error);fileStatus(d.error);}
      else if(d?.kind==='ai_authorized'){aiDocsAuthorized(d,p.aiGrant);fileStatus('Choose a folder. Files are read only.');}
      else authError('Windows did not return a valid sharing authorization.');
      return;
    }
    if(d.error){if(d.error==='File access is disabled on Windows.')fileClear();else if(d.exactWord&&p.record){fileShowWordError(d.error,p.record,p.page);return;}fileStatus(d.error);return;}
    if(d.kind==='roots'){
      aiDocsShow();aiDocsPermission(d.unsavedAllowed);
      fileWatchesSupported=d.watchesSupported===true;$('pcFilesWatches').hidden=!fileWatchesSupported;$('pcFilesPush').hidden=!fileWatchesSupported;fileFavoritesSupported=d.favoritesSupported===true;fileLiveSupported=d.liveSupported===true;fileEditSupported=d.editCopySupported===true;
      const root=$('pcFilesRoots');root.replaceChildren();
      for(const id of d.roots||[])if(fileLabels[id])root.append(fileButton(fileLabels[id],()=>{fileStack=[{id,name:fileLabels[id]}];fileOpenFolder(0);}));
      fileStatus('Choose a folder. Files are read only.');
    }else if(d.kind==='list'){
      filePage=d.page;fileView=d;fileRows=d.items||[];fileMode='folder';for(const r of fileRows)if(!r.folder){if(r.favorite)fileFavorites.set(r.id,r);else fileFavorites.delete(r.id);}fileRender();
    }else if(d.kind==='favorites'){
      fileFavoritesSupported=true;fileFavorites=new Map((d.items||[]).map(r=>[r.id,r]));
      if(p.action==='favorites')fileMode='favorites';
      fileRender();if(p.action==='favorite_add'||p.action==='favorite_remove')fileStatus('Favorites saved on your PC.');
    }else if(d.kind==='watches'){
      fileWatches=d.items||[];
      if(['watches','watch_clear'].includes(p.action))fileMode='watches';
      else if(p.record){p.record.watched=p.action==='watch_add';for(const r of [...fileRows,...fileRecents,...fileFavorites.values()])if(r.id===p.record.id)r.watched=p.record.watched;}
      fileRender();if(p.action!=='watches')fileStatus('Document subscriptions saved on your PC.');
    }else if(d.kind==='edit_ready'&&p.record){
      fileShowEditor(d,p.record);
    }else if(d.kind==='edit_saved'&&p.record){
      fileEditState=null;fileClosePreview();fileStatus('Edited copy saved: '+d.name);toast('Edited Word copy saved.');if(fileStack.length)setTimeout(()=>{if(fileVisible()&&!filePending)fileOpenFolder(filePage);},400);
    }else if(d.kind==='live'&&p.record){
      fileApplyLive(d,p.record);
    }else if(d.kind==='word'&&p.record){
      fileShowWordError('Update the Windows companion for exact Word page rendering.',p.record,p.page);
    }else if(d.kind==='text'||d.kind==='image'){
      if(p.record){fileRecents=[p.record,...fileRecents.filter(x=>x.id!==p.record.id)].slice(0,12);fileShowPreview(d,p.record);fileLiveSchedule();}
    }
  }catch{fail();}
}
function fileClosePreview(){
  fileEditState=null;
  clearTimeout(fileLiveTimer);fileLiveTimer=null;
  if(['preview','live','edit_prepare','edit_copy'].includes(filePending?.action)){clearTimeout(filePending.timer);filePending=null;fileEpoch++;}
  if(fileUrl)URL.revokeObjectURL(fileUrl);fileUrl=null;
  if(fileReader){if(fileReader.open)fileReader.close();fileReader.remove();fileReader=null;}
  fileReaderState=null;$('pcFilesPreview').replaceChildren();
}
function fileReaderLayout(){
  const s=fileReaderState;if(!s||!s.paper)return;
  const width=Math.max(100,s.viewport.clientWidth-16);
  const paperHeight=Math.max(1,s.paper.offsetHeight);
  const fit=Math.min(1,width/s.width,s.documentPage?Math.max(100,s.viewport.clientHeight-16)/paperHeight:1);
  const scale=fit*s.zoom;
  s.paper.style.transform='scale('+scale+')';
  s.frame.style.width=Math.ceil(s.width*scale)+'px';
  s.frame.style.height=Math.ceil(s.paper.offsetHeight*scale)+'px';
  s.zoomText.textContent=Math.round(s.zoom*100)+'%';
}
function fileReaderPage(index){
  const s=fileReaderState;if(!s||filePending||index<0||index>=s.pages)return;
  s.index=index;s.label.textContent=String(index+1)+' / '+s.pages;
  s.prev.disabled=index===0;s.next.disabled=index>=s.pages-1;
  if(s.localPages){s.paper=s.localPages[index];s.frame.replaceChildren(s.paper);fileReaderLayout();s.viewport.scrollTo(0,0);}
  else if(index!==s.loaded){s.label.textContent=phoneT('Loading page…');if(s.live&&fileLiveSupported)fileRequest('live',s.record.id,index,s.record,'');else{if(s.liveSource==='unsaved'){s.liveSource='';s.liveRevision='';}fileRequest('preview',s.record.id,index,s.record);}}
}
function fileOpenReader(r){
  if(fileReader&&fileReaderState?.record.id===r.id)return fileReaderState;
  fileClosePreview();const dialog=fileNode('dialog','pc-file-reader');fileReader=dialog;
  dialog.setAttribute('aria-label',r.name);
  const top=fileNode('div','pc-reader-top'),name=fileNode('strong','',r.name);
  const close=fileButton('Close preview',()=>{if(fileEditState&&!confirm(phoneT(fileEditState.saving?'Saving was already requested. Closing will not cancel it.':'Discard this editing session?')))return;fileClosePreview();});top.append(name,close);
  if(fileEditSupported&&r.ext==='.docx')top.append(fileButton('Edit Word copy',()=>{if(filePending||fileEditState)return;clearTimeout(fileLiveTimer);fileRequest('edit_prepare',r.id,0,r);}));
  const tools=fileNode('div','pc-reader-tools'),prev=fileButton('‹',()=>fileReaderPage(fileReaderState.index-1)),next=fileButton('›',()=>fileReaderPage(fileReaderState.index+1)),label=fileNode('span','pc-reader-page','1 / 1');
  prev.setAttribute('aria-label',phoneT('Previous page'));next.setAttribute('aria-label',phoneT('Next page'));
  const minus=fileButton('−',()=>{const s=fileReaderState;s.zoom=Math.max(1,s.zoom-.25);fileReaderLayout();}),plus=fileButton('+',()=>{const s=fileReaderState;s.zoom=Math.min(3,s.zoom+.25);fileReaderLayout();}),zoomText=fileButton('100%',()=>{fileReaderState.zoom=1;fileReaderLayout();});
  minus.setAttribute('aria-label',phoneT('Zoom out'));plus.setAttribute('aria-label',phoneT('Zoom in'));zoomText.setAttribute('aria-label',phoneT('Fit page'));
  tools.append(prev,label,next,minus,zoomText,plus);
  const note=fileNode('div','pc-reader-note'),viewport=fileNode('div','pc-reader-viewport'),frame=fileNode('div','pc-reader-frame');viewport.append(frame);
  const liveBar=fileNode('div','pc-reader-live'),presence=fileNode('span','pc-reader-presence','');
  const liveToggle=fileButton('Live updates: on',()=>{const s=fileReaderState;if(!s)return;s.live=!s.live;s.liveRevision='';s.liveToggle.textContent=phoneT(s.live?'Live updates: on':'Live updates: off');if(!s.live){clearTimeout(fileLiveTimer);s.presence.textContent=phoneT('Live updates paused');}else fileLiveSchedule(0);});
  liveBar.append(presence,liveToggle);liveBar.hidden=!fileLiveSupported;
  dialog.append(top,tools,liveBar,note,viewport);document.body.append(dialog);dialog.addEventListener('cancel',e=>{e.preventDefault();if(!fileEditState||confirm(phoneT(fileEditState.saving?'Saving was already requested. Closing will not cancel it.':'Discard this editing session?')))fileClosePreview();});
  fileReaderState={record:r,viewport,frame,note,label,prev,next,zoomText,zoom:1,index:0,pages:1,loaded:0,width:816,paper:null,localPages:null,live:true,liveRevision:'',liveSource:'',presence,liveToggle};
  dialog.showModal();return fileReaderState;
}
function fileMakeWordPages(d,s){
  const p=d.paper||{},width=Math.max(480,Math.min(1667,Number(p.width)||794)),height=Math.max(480,Math.min(2334,Number(p.height)||1123));
  const margins=[p.top,p.right,p.bottom,p.left].map(v=>Number.isFinite(v)?Math.max(0,Math.min(160,v)):72);
  s.width=width;s.localPages=[];
  const make=()=>{const el=fileNode('div','pc-file-paper');el.style.width=width+'px';el.style.minHeight=height+'px';el.style.padding=margins.map(n=>n+'px').join(' ');s.frame.replaceChildren(el);s.localPages.push(el);return el;};
  let page=make();
  const full=()=>page.scrollHeight>height+2;
  for(const b of d.blocks||[]){
    if(b.pageBreak&&page.children.length)page=make();
    fileWordBlock(page,b);
    const last=page.lastElementChild;if(!last)continue;
    if(full()&&page.children.length>1){last.remove();page=make();page.append(last);}
    // Split oversized tables between rows where possible, never squeeze columns.
    if(full()&&last.tagName==='TABLE'&&last.rows.length>1){
      const rows=Array.from(last.rows);const template=last.cloneNode(false);const cols=last.querySelector('colgroup');if(cols)template.append(cols.cloneNode(true));
      for(const row of rows)row.remove();
      let table=last;
      for(const row of rows){
        table.append(row);
        if(full()&&table.rows.length>1){row.remove();page=make();table=template.cloneNode(true);page.append(table);table.append(row);}
      }
    }
  }
  if(!s.localPages.length)make();s.pages=s.localPages.length;s.index=0;
}
window.addEventListener('resize',fileReaderLayout);

function fileOpenFolder(page=0){if(filePending||!fileStack.length)return;fileMode='folder';fileClosePreview();fileRequest('list',fileStack.at(-1).id,page);}
function fileWordBlock(parent,b){
  if(!b||typeof b!=='object')return;
  if(b.kind==='table'){
    const table=fileNode('table','pc-word-table');table.dir=b.rtl?'rtl':'auto';
    if(Array.isArray(b.columns)&&b.columns.length){const group=fileNode('colgroup');const sum=b.columns.reduce((a,n)=>a+(Number(n)||1),0);for(const n of b.columns){const col=fileNode('col');col.style.width=(100*(Number(n)||1)/sum)+'%';group.append(col);}table.append(group);}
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
function fileShowWordError(message,r,page=0){
  const s=fileOpenReader(r);if(fileUrl)URL.revokeObjectURL(fileUrl);fileUrl=null;
  s.paper=null;s.localPages=null;s.frame.replaceChildren();s.frame.style.width='100%';s.frame.style.height='auto';s.frame.style.overflow='visible';
  s.prev.disabled=true;s.next.disabled=true;s.label.textContent='—';s.note.textContent='';
  const card=fileNode('div','pc-reader-error');
  card.append(fileNode('strong','',phoneT('Original Word layout unavailable')),fileNode('p','',phoneT(message)),
    fileNode('p','',phoneT('No approximate document is shown. The original file was not changed.')),
    fileButton('Retry',()=>fileRequest('preview',r.id,page,r)));
  s.frame.append(card);$('pcFilesStatus').textContent=phoneT(message);
}
function fileLiveSchedule(delay=2500){
  clearTimeout(fileLiveTimer);const s=fileReaderState;
  if(fileEditState||!s||!s.live||!fileLiveSupported||!fileVisible()||!fileReader?.open)return;
  fileLiveTimer=setTimeout(()=>{
    if(fileReaderState!==s||!s.live||!fileVisible()||!fileReader?.open)return;
    if(!filePending)fileRequest('live',s.record.id,s.loaded,s.record,s.liveRevision);
    fileLiveSchedule(filePending?2500:delay);
  },delay);
}
function fileApplyLive(d,r){
  const s=fileReaderState;if(!s||s.record.id!==r.id||!s.live)return;
  const old=s.liveSource,scrollX=s.viewport.scrollLeft,scrollY=s.viewport.scrollTop;
  const changed=Number.isFinite(d.changedAt)&&d.changedAt>0&&d.revision!==s.liveRevision;
  if(changed)s.lastChange=Date.now();
  let status=d.open==='open'?(d.foreground?'In foreground on PC':'Open in Word on PC'):d.open==='closed'?'Word is closed':d.open==='unknown'?'Word activity unavailable':'Saved file sync';
  if(d.dirty===true)status+=' · '+phoneT('Unsaved changes');
  if(s.lastChange&&Date.now()-s.lastChange<8000)status+=' · '+phoneT('Changed recently');
  s.presence.textContent=phoneT(status.split(' · ')[0])+(status.includes(' · ')?' · '+status.split(' · ').slice(1).join(' · '):'');
  s.presence.dataset.active=d.open==='open'?'true':'false';
  if(d.preview?.error||d.error){
    s.liveRevision='';s.note.textContent=phoneT(d.preview?.error||d.error);
    if(old==='unsaved'&&d.source!=='unsaved'){fileShowWordError(d.preview?.error||d.error,r,s.loaded);s.liveSource='';}
    fileLiveSchedule(5000);return;
  }
  if(d.preview){
    const samePage=Number(d.preview.page??0)===s.loaded;
    fileShowPreview(d.preview,r);
    if(samePage){const restore=()=>{if(fileReaderState===s)s.viewport.scrollTo(scrollX,scrollY);};if(s.paper?.tagName==='IMG')s.paper.addEventListener('load',restore,{once:true});restore();}
  }
  s.liveRevision=d.revision||'';s.liveSource=d.source;
  s.note.textContent=phoneT(d.source==='unsaved'?'Live unsaved Word snapshot':d.snapshotFailed?'Unsaved snapshot unavailable · showing saved version':d.dirty===true&&!d.unsavedAllowed?'Saved version · unsaved preview disabled on PC':'Latest saved version');
  if(old==='unsaved'&&d.source==='saved'&&!d.preview){s.liveRevision='';}
  fileLiveSchedule();
}
function fileShowPreview(d,r){
  const s=fileOpenReader(r);
  if(fileUrl)URL.revokeObjectURL(fileUrl);fileUrl=null;
  s.localPages=null;s.documentPage=d.kind==='word'||d.documentPage===true;s.note.textContent='';s.frame.style.overflow='hidden';s.frame.replaceChildren();
  if(d.kind==='word'){
    s.note.textContent=phoneT('Approximate layout · original Word print layout unavailable');
    fileMakeWordPages(d,s);fileReaderPage(0);
  }else if(d.kind==='text'){
    s.note.textContent=d.approximate?phoneT('Text preview; original formatting may differ.'):'';
    const pre=fileNode('pre','pc-file-text',d.text);pre.dir='auto';s.paper=pre;s.width=794;pre.style.width=s.width+'px';s.frame.append(pre);s.pages=1;s.loaded=0;fileReaderPage(0);fileReaderLayout();
  }else if(['image/jpeg','image/png','image/gif','image/webp'].includes(d.mime)){
    fileUrl=URL.createObjectURL(new Blob([fileBytes(d.data)],{type:d.mime}));
    const img=fileNode('img','pc-file-image');img.src=fileUrl;img.alt=r.name;s.paper=img;s.pages=Math.max(1,Number(d.pages)||1);s.loaded=Number(d.page)||0;
    s.note.textContent=d.documentPage?phoneT('Original page layout'):'';
    s.width=1000;img.style.width=s.width+'px';s.frame.append(img);
    img.onload=()=>{if(fileReaderState===s&&s.paper===img){s.width=Math.max(1,img.naturalWidth);img.style.width=s.width+'px';fileReaderLayout();}};
    fileReaderPage(s.loaded);fileReaderLayout();s.viewport.scrollTo(0,0);
  }
  fileStatus('Read-only preview. Original file unchanged.');
}
function fileShowEditor(d,r){
  const s=fileReaderState;if(!s||s.record.id!==r.id)return;
  clearTimeout(fileLiveTimer);s.live=false;
  const state={key:d.editKey,revision:d.revision,operations:[],redo:[]};fileEditState=state;
  s.viewport.hidden=true;s.note.textContent=phoneT('Edit a new copy. The original and unsaved PC changes will not be modified.');
  const panel=fileNode('div','pc-word-edit'),title=fileNode('h3','',phoneT('Word editing studio')),source=fileNode('details','pc-edit-source'),summary=fileNode('summary','',phoneT('Saved document text')),preview=fileNode('pre','',d.text||'');
  preview.dir='auto';source.append(summary,preview);
  const select=fileNode('select');for(const [v,t] of [['replace','Find and replace first match'],['append','Append paragraph'],['format','Format first matching text'],['table','Append table']]){const o=fileNode('option','',phoneT(t));o.value=v;select.append(o);}
  select.setAttribute('aria-label',phoneT('Edit operation'));
  const find=fileNode('input');find.placeholder=phoneT('Exact text to find');find.maxLength=200;find.dir='auto';
  const value=fileNode('textarea');value.placeholder=phoneT('New text');value.maxLength=3000;value.rows=4;value.dir='auto';
  const format=fileNode('select');for(const [v,t] of [['','Keep formatting'],['bold','Bold'],['italic','Italic'],['underline','Underline'],['normal','Normal'],['size','Font size']]){const o=fileNode('option','',phoneT(t));o.value=v;format.append(o);}
  format.setAttribute('aria-label',phoneT('Formatting'));
  const size=fileNode('input');size.type='number';size.min=8;size.max=72;size.value=12;size.setAttribute('aria-label',phoneT('Font size'));
  const rows=fileNode('input');rows.type='number';rows.min=1;rows.max=10;rows.value=2;rows.setAttribute('aria-label',phoneT('Table rows'));
  const columns=fileNode('input');columns.type='number';columns.min=1;columns.max=6;columns.value=2;columns.setAttribute('aria-label',phoneT('Table columns'));
  const list=fileNode('div','pc-edit-list'),controls=fileNode('div','ops-actions'),status=fileNode('p','hint');
  function toggle(){const k=select.value;find.hidden=!['replace','format'].includes(k);value.hidden=!['replace','append'].includes(k);format.hidden=k==='table';size.hidden=k==='table'||format.value!=='size';rows.hidden=columns.hidden=k!=='table';}
  select.onchange=format.onchange=toggle;toggle();
  const add=fileButton('Add edit',()=>{if(state.operations.length>=12)return;const kind=select.value,op={kind,find:find.hidden?'':find.value,text:value.hidden?'':value.value,format:format.hidden?'':format.value,size:Number(size.value),rows:Number(rows.value),columns:Number(columns.value)};
    if((['replace','format'].includes(kind)&&(!op.find||op.find.includes('^')||/[\x00-\x1f]/.test(op.find)))||(kind==='append'&&!op.text)||(kind==='format'&&!op.format)||!size.checkValidity()||!rows.checkValidity()||!columns.checkValidity()){status.textContent=phoneT('Enter a valid edit.');return;}
    const next=[...state.operations,op];if(new TextEncoder().encode(JSON.stringify(next)).length>10000){status.textContent=phoneT('Editing batch is too large.');return;}
    state.operations=next;state.redo=[];find.value='';value.value='';draw();});
  const undo=fileButton('Undo',()=>{if(state.operations.length){state.redo.push(state.operations.pop());draw();}}),redo=fileButton('Redo',()=>{if(state.redo.length){state.operations.push(state.redo.pop());draw();}});
  const save=fileButton('Save edited copy',()=>{if(filePending||!state.operations.length||!state.key)return;if(!confirm(phoneT('Save a new edited Word copy on the PC? The original will remain unchanged.')))return;const draft={key:state.key,revision:state.revision,operations:state.operations.slice()};state.key='';state.saving=true;save.disabled=add.disabled=undo.disabled=redo.disabled=true;status.textContent=phoneT('Saving through Microsoft Word…');fileRequest('edit_copy',r.id,0,r,'',draft);});
  function draw(){list.replaceChildren();state.operations.forEach((op,i)=>list.append(fileNode('div','pc-edit-operation',String(i+1)+'. '+phoneT(op.kind==='replace'?'Replace':op.kind==='append'?'Append paragraph':op.kind==='format'?'Format':'Append table')+' · '+(op.find||op.text||op.rows+' × '+op.columns))));undo.disabled=!state.operations.length;redo.disabled=!state.redo.length;save.disabled=!state.operations.length||!state.key;status.textContent=state.operations.length+' '+phoneT('pending edits');}
  controls.append(add,undo,redo,save);panel.append(title,source,select,find,value,format,size,rows,columns,controls,status,list);fileReader.append(panel);draw();
}
function fileRender(){
  const items=fileMode==='watches'?fileWatches:fileMode==='favorites'?[...fileFavorites.values()]:fileMode==='recent'?fileRecents:fileRows;
  const q=$('pcFilesSearch').value.trim().toLowerCase(),sort=$('pcFilesSort').value;
  const root=$('pcFilesList');root.replaceChildren();
  const top=fileNode('div','ops-actions');if(fileMode==='folder'&&fileStack.length>1)top.append(fileButton('Back',()=>{if(!filePending){fileStack.pop();fileOpenFolder();}}));
  top.append(fileNode('strong','',fileMode==='watches'?phoneT('Watched documents'):fileMode==='favorites'?phoneT('Favorites'):fileMode==='recent'?phoneT('Recent'):fileStack.map(x=>phoneT(x.name)).join(' / ')));root.append(top);
  const sorted=items.filter(x=>x.name.toLowerCase().includes(q)).sort((a,b)=>Number(b.folder)-Number(a.folder)||(sort==='date'?b.modified-a.modified:sort==='size'?b.size-a.size:a.name.localeCompare(b.name)));
  for(const r of sorted){
    const row=fileNode('div','pc-file-row');const b=fileButton((r.folder?'📁 ':r.ext==='.pdf'?'PDF · ':'▤ ')+r.name,()=>{if(filePending)return;if(r.folder){fileStack.push({id:r.id,name:r.name});fileOpenFolder();}else fileRequest('preview',r.id,0,r);});
    b.classList.add('pc-file-open');row.append(b);
    if(!r.folder){const selected=fileFavorites.has(r.id);const fav=fileButton(selected?'★':'☆',()=>{if(!fileFavoritesSupported){fileStatus('Update the Windows companion to save favorites.');return;}if(!filePending)fileRequest(selected?'favorite_remove':'favorite_add',r.id);});fav.setAttribute('aria-label',phoneT(selected?'Remove from favorites':'Add to favorites'));fav.setAttribute('aria-pressed',String(selected));row.append(fav);}
    if(!r.folder&&r.ext==='.docx'&&fileAllowed!==false&&typeof aiDocsSource==='function'){const share=fileButton('AI sharing',()=>aiDocsSource(r));row.append(share);}
    if(!r.folder&&fileWatchesSupported){const watched=r.watched===true||fileMode==='watches';const bell=fileButton(watched?'🔔':'♧',()=>{if(filePending)return;if(!watched&&!confirm(phoneT('Watch saved changes to this document? Owner phones with notifications enabled may receive a generic alert.')))return;fileRequest(watched?'watch_remove':'watch_add',r.id,0,r);});bell.setAttribute('aria-label',phoneT(watched?'Stop watching document':'Watch document'));bell.setAttribute('aria-pressed',String(watched));row.append(bell);if(fileMode==='watches'&&r.changedAt)row.append(fileNode('small','hint',new Date(r.changedAt).toLocaleString()));}
    root.append(row);
  }
  if(fileMode==='watches'){root.append(fileNode('p','hint',phoneT('Saved changes only. The PC must be running; recent change times reset after a companion restart.')));root.append(fileButton('Clear all watches',()=>{if(!filePending&&confirm(phoneT('Remove all document subscriptions?')))fileRequest('watch_clear');}));}
  if(!sorted.length)root.append(fileNode('p','hint',phoneT('No matching files.')));
  if(fileMode==='folder'){const nav=fileNode('div','ops-actions');if(filePage>0)nav.append(fileButton('Previous page',()=>fileOpenFolder(filePage-1)));if(fileView?.more)nav.append(fileButton('Next page',()=>fileOpenFolder(filePage+1)));root.append(nav);}
  fileStatus('Read only · '+sorted.length+' '+phoneT('items'));
}
$('pcFilesWatches').onclick=()=>fileRequest('watches');
$('pcFilesPush').onclick=async()=>{if(!calendarSub){if(!('Notification' in window)||!('PushManager' in window)||!('serviceWorker' in navigator)){fileStatus('Push notifications are not supported here.');return;}try{if(await Notification.requestPermission()!=='granted')return fileStatus('Notification permission was not granted.');await syncPush(true);if(!calendarSub)return fileStatus('Could not enable owner notifications.');}catch{return fileStatus('Could not enable owner notifications.');}}fileStatus('Shared owner notifications requested. Manage them in Calendar notifications.');};
$('pcFilesRefresh').onclick=()=>fileMode==='watches'?fileRequest('watches'):fileMode==='favorites'?fileRequest('favorites'):fileMode==='recent'?fileRender():fileStack.length?fileOpenFolder(filePage):fileRequest('roots');
$('pcFilesSearch').oninput=()=>fileRender();
$('pcFilesSort').onchange=()=>fileRender();
$('pcFilesRecent').onclick=()=>{if(!filePending){fileMode='recent';fileRender();}};
$('pcFilesFavorites').onclick=()=>{if(!fileFavoritesSupported){fileStatus('Update the Windows companion to save favorites.');return;}fileRequest('favorites');};
function fileSectionChanged(section){if(section==='files'){if(typeof aiDocsShow==='function')aiDocsShow();if(!document.hidden&&fileVisible()&&fileAllowed!==false&&!fileAutoLoaded&&!filePending)fileRequest('roots');}else fileClear();}
document.addEventListener('visibilitychange',()=>{if(document.hidden)fileClear();else if(view==='pc'&&pcSection==='files')fileSectionChanged('files');});
