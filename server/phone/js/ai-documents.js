
// Secrets are retained only in this open panel, never in browser persistence.
const aiDocsLabels={
 'AI sharing':'שיתוף עם AI','Smart Work Schedule':'סידור עבודה חכם','Document sharing':'שיתוף מסמך',
 'Selected source':'מסמך שנבחר','Choose a DOCX above to create a link.':'בחרו קובץ DOCX ברשימה למעלה.',
 'Favorite the DOCX first, then tap AI sharing again.':'סמנו את קובץ ה־DOCX כמועדף ואז לחצו שוב על שיתוף עם AI.',
 'Enable subscription for this schedule only':'לאפשר מינוי ליומן של הסידור הזה בלבד',
 'Weekly filename prefix (optional)':'תחילת שם קובץ לסידור שבועי (רשות)',
 'Use a partial name only to match multiple saved DOCX files in this folder. A blank field or the selected document’s full name shares just that document.':'שם חלקי משמש רק לחיפוש בכמה מסמכי DOCX שמורים באותה תיקייה. כדי לשתף רק את המסמך שנבחר, הזינו את שמו המלא או השאירו ריק.',
 'Enter a literal filename prefix without path or wildcard characters.':'הזינו תחילת שם קובץ בלי נתיב או תווים כלליים.',
 'Revocation cannot delete copies already retrieved.':'ביטול הקישור לא מוחק עותקים שכבר נקראו.',
 'Manage link settings':'ניהול הגדרות השיתוף','Save link settings':'שמירת הגדרות השיתוף','Revisions to retain':'מספר גרסאות לשמירה','Role aliases must be 40 characters or fewer.':'כל כינוי לתפקיד יכול להכיל עד 40 תווים.',
 'Schedule change history':'היסטוריית שינויים בסידור','Added':'נוסף','Removed':'הוסר','Changed':'השתנה',
 'last access':'גישה אחרונה','full requests':'בקשות מלאות','change requests':'בקשות לשינויים','snapshot bytes':'בתים בשמירה','estimated tokens saved':'טוקנים שנחסכו (הערכה)','sync failures':'כשלי סנכרון',
 'Dates assume the current week in Asia/Jerusalem; the document heading was not used.':'התאריכים מבוססים על ההנחה שזה השבוע הנוכחי בישראל, ולא על הכותרת במסמך.',
 'Some shifts could not be extracted unambiguously.':'חלק מהמשמרות לא היו חד־משמעיות.', 'Document sync repeatedly failed; showing the last successful snapshot.':'הסנכרון נכשל מספר פעמים. מוצגת הגרסה האחרונה שנקראה בהצלחה.',
 'Anyone with this link can read the shared content. The relay stores readable snapshots even if offline access is off. You can revoke it at any time.':'כל מי שמחזיק בקישור יכול לקרוא את התוכן ששותף. הממסר שומר גרסאות קריאות גם כשהגישה במצב לא מקוון כבויה. אפשר לבטל בכל רגע.',
 'Only the selected employee’s shifts are shared in schedule mode.':'במצב סידור עבודה משותפות רק המשמרות של העובד שנבחר.',
 'Allow access to the last snapshot while the PC is offline':'לאפשר קריאת הגרסה האחרונה כשהמחשב לא מחובר',
 'Include unsaved changes, only if Windows already allows it':'לכלול שינויים שלא נשמרו, רק אם Windows כבר מאפשר זאת',
 'I authorize sharing this selected content by link':'אני מאשר שיתוף של התוכן שנבחר באמצעות קישור',
 'Create permanent AI link':'יצירת קישור קבוע ל־AI','Refresh links':'רענון קישורים',
 'Employee name':'שם העובד','Reception aliases':'כינויים לקבלה','Technician aliases':'כינויים לטכנאי',
 'Copy AI link':'העתקת קישור ל־AI','Copy JSON link':'העתקת קישור JSON','Copy text link':'העתקת קישור טקסט',
 'Copy calendar subscription':'העתקת קישור ליומן','Revoke':'ביטול קישור','Regenerate':'יצירת קישור חלופי',
 'Copy the new link now. For safety, it is not shown again.':'העתיקו את הקישור עכשיו.',
 'Link saved on this phone.':'הקישור נשמר בטלפון הזה.',
 'This link was not saved on this phone. To copy it again, regenerate it.':'הקישור לא נשמר בטלפון הזה. כדי להעתיק אותו מחדש, צרו קישור חלופי.',
 'The link was created, but could not be saved on this phone. Copy it now.':'הקישור נוצר אבל לא ניתן היה לשמור אותו בטלפון הזה. העתיקו אותו עכשיו.',
 'Show link':'הצגת קישור','Sync now':'סנכרון עכשיו','Synchronizing document…':'מסנכרן את המסמך…',
 'Document synchronized.':'המסמך סונכרן.','Document is up to date. No changes found.':'המסמך עדכני. לא נמצאו שינויים.',
 'Update the Windows companion to use Sync now.':'צריך לעדכן את ה־Companion ב־Windows כדי לסנכרן עכשיו.',
 'A document sync was just requested. Try again shortly.':'כבר נשלחה בקשת סנכרון. נסו שוב בעוד רגע.',
 'Windows did not finish synchronization in time. Try again.':'הסנכרון לא הסתיים בזמן. נסו שוב.',
 'Windows companion disconnected.':'ה־Companion של Windows התנתק.',
 'Windows no longer authorizes this document for sharing.':'המסמך הזה כבר לא מורשה לשיתוף ב־Windows.',
 'No unambiguous shifts could be read from the selected document.':'לא ניתן היה לחלץ משמרות חד־משמעיות מהמסמך שנבחר.',
 'Windows could not read the selected document. Check that it is available and try again.':'Windows לא הצליח לקרוא את המסמך שנבחר. ודאו שהוא זמין ונסו שוב.',
 'Document synchronization failed.':'סנכרון המסמך נכשל.', 'Share not found.':'הקישור לא נמצא.',
 'Link copied. Keep it private.':'הקישור הועתק. שמרו עליו פרטי.','Copy the link from the field.':'העתיקו את הקישור מהשדה.',
 'The previous link will stop working. Continue?':'הקישור הקודם יפסיק לפעול. להמשיך?',
 'No active links.':'אין קישורים פעילים.','Awaiting first synchronization':'ממתין לסנכרון ראשון',
 'Latest snapshot may be stale':'ייתכן שהגרסה האחרונה לא עדכנית','Last synchronized':'סנכרון אחרון','Revision':'גרסה',
 'Next shift':'משמרת הבאה','Weekly hours':'שעות שבועיות','Monthly hours in current snapshot':'שעות החודש לפי הגרסה הנוכחית',
 'Access statistics':'נתוני גישה','requests':'בקשות','bytes':'בתים','estimated tokens':'טוקנים משוערים',
 'Send request again after reconnecting.':'התחברו מחדש ונסו שוב.','Working…':'מעבד…',
 'Reading Windows document permissions…':'בודק את הרשאות המסמכים ב־Windows…',
 'Windows does not allow reading unsaved Word changes.':'הרשאת הקריאה של שינויים שלא נשמרו כבויה ב־Windows.',
 'Filename matching supports saved documents only.':'התאמה לפי שם קובץ תומכת רק במסמכים שנשמרו.',
 'Authorizing the selected document on Windows…':'מאשר את המסמך שנבחר מול Windows…',
 'The PC is busy with another document request. Try again shortly.':'המחשב מטפל בבקשת מסמך אחרת. נסו שוב בעוד רגע.',
 'Windows did not return a valid sharing authorization.':'Windows לא החזיר אישור שיתוף תקין.',
 'Windows did not answer the document authorization request.':'Windows לא ענה לבקשת אישור השיתוף.',
 'The relay did not answer. It may need the AI sharing update. Refresh links before trying again.':'הממסר לא ענה. ייתכן שנדרש עדכון לשיתוף AI. רעננו את רשימת הקישורים לפני שתנסו שוב.',
 'The relay did not return a valid link. Refresh links before trying again.':'הממסר לא החזיר קישור תקין. רעננו את רשימת הקישורים לפני שתנסו שוב.',
 'Link created. Copy it now and keep it private.':'הקישור נוצר. העתיקו אותו עכשיו ושמרו עליו פרטי.',
 'AI document storage is not configured on this relay.':'אחסון מסמכי AI לא מוגדר בממסר הזה.',
 'AI document storage is unavailable. Try again shortly.':'אחסון מסמכי AI אינו זמין. נסו שוב בעוד רגע.',
 'Windows companion is offline.':'ה־Companion של Windows לא מחובר.',
 'File access is disabled on Windows.':'הגישה לקבצים כבויה ב־Windows.',
 'Could not request files securely.':'לא ניתן היה לשלוח בקשה מאובטחת למחשב.',
 'Could not read the secure response from Windows.':'לא ניתן היה לקרוא את התשובה המאובטחת מ־Windows.',
 'Could not read the selected DOCX. Check that the file is available and inside an allowed folder.':'לא ניתן לקרוא את מסמך ה־DOCX שנבחר. בדקו שהוא זמין ונמצא בתיקייה מורשית.',
 'Could not read unsaved changes from Word. Try again or share saved changes only.':'לא ניתן לקרוא מ־Word שינויים שלא נשמרו. נסו שוב או שתפו רק את הגרסה השמורה.',
 'Another file request is in progress.':'בקשת מסמך אחרת עדיין מתבצעת.',
 'Too many document sharing requests. Try again shortly.':'נשלחו יותר מדי בקשות שיתוף. נסו שוב בעוד רגע.',
 'Document sharing requires the owner connection.':'שיתוף מסמכים אפשרי רק בחיבור של בעל החשבון.',
 'Persistent document sharing is unavailable.':'שיתוף מסמכים קבוע אינו זמין.',
 'Could not complete this request. Check the connection and permissions.':'הבקשה לא הושלמה. בדקו חיבור והרשאות.'
};
function aiT(s){return phoneLocale==='he'?(aiDocsLabels[s]||phoneT(s)):s;}
let aiDocSource=null,aiDocPending=null,aiDocLinks=[],aiDocIssued=null,aiDocIdentity=null,aiDocAuth=null,aiDocList=null,aiDocPermission=null,aiDocForm=null,aiDocWallet=new Map(),aiDocWalletRefresh=0,aiDocMutation=0,aiDocSyncNotice=null;
function aiDocsClear(){
  clearTimeout(aiDocPending?.timer);clearTimeout(aiDocList?.timer);aiDocPending=null;aiDocList=null;aiDocAuth=null;aiDocForm=null;aiDocPermission=null;aiDocWallet.clear();aiDocWalletRefresh++;aiDocSource=null;aiDocSyncNotice=null;aiDocLinks=[];aiDocIssued=null;aiDocIdentity=null;
  const root=$('aiDocs');root.replaceChildren();root.hidden=true;
}
function aiDocsAllowed(){return typeof fileVisible==='function'&&fileVisible()&&location.protocol==='https:'&&ws.directGuarded===true;}
function aiDocsPermission(allowed){
  aiDocPermission=typeof allowed==='boolean'?allowed:null;
  aiDocForm?.policy();
}
function aiDocsStatus(message){const el=$('aiDocsStatus');if(el)el.textContent=aiT(message);}
function aiDocsSyncStatus(id,message){
  aiDocSyncNotice={id,message};
  for(const el of $('aiDocsLinks')?.querySelectorAll('[data-ai-sync-status]')||[])
    el.textContent=el.dataset.aiSyncStatus===id?aiT(message):'';
}
function aiDocsReady(){
  aiDocForm?.ready();
  for(const button of $('aiDocsLinks')?.querySelectorAll('[data-ai-sync]')||[])button.disabled=!!(aiDocPending||aiDocAuth);
}
function aiBtn(label,fn){return fileButton(aiT(label),fn);}
function aiDocsShow(){
  if(!aiDocsAllowed())return;
  const root=$('aiDocs');
  if(aiDocIdentity!==commandIdentity()){aiDocsClear();aiDocIdentity=commandIdentity();}
  if(root.childElementCount)return;
  root.hidden=false;
  const wrap=fileNode('details'),summary=fileNode('summary','',aiT('AI sharing'));
  const editor=fileNode('div'),list=fileNode('div'),status=fileNode('p','hint');status.id='aiDocsStatus';status.setAttribute('role','status');
  editor.id='aiDocsEditor';list.id='aiDocsLinks';
  wrap.append(summary,editor,status,list,aiBtn('Refresh links',()=>aiDocsRequest('list')));
  wrap.addEventListener('toggle',()=>{if(wrap.open&&!aiDocPending&&!aiDocAuth)aiDocsRequest('list');else if(!wrap.open&&aiDocIssued){aiDocIssued=null;aiDocsDrawLinks();}});
  root.append(wrap);aiDocsDrawEditor();aiDocsDrawLinks();
}
function aiDocsSource(source){
  if(!aiDocsAllowed()){fileStatus('Connect to your Windows PC first.');return;}
  aiDocsShow();
  if(!fileFavorites.has(source.id)){const root=$('aiDocs');root.querySelector('details').open=true;fileStatus(aiT('Favorite the DOCX first, then tap AI sharing again.'));return;}
  if(aiDocAuth||aiDocPending){aiDocsStatus('Working…');return;}
  aiDocSource={id:source.id,name:source.name,folder:fileView?.entry||fileStack.at(-1)?.id};
  aiDocsDrawEditor();const root=$('aiDocs');root.querySelector('details').open=true;root.scrollIntoView({block:'nearest'});
}
function aiCheck(parent,label){
  const l=fileNode('label','ai-check'),input=fileNode('input');input.type='checkbox';l.append(input,fileNode('span','',aiT(label)));parent.append(l);return input;
}
function aiField(parent,label,input){
  const l=fileNode('label');l.append(fileNode('span','',aiT(label)),input);parent.append(l);return input;
}
function aiTextInput(parent,label,value,max){
  const i=fileNode('input','pc-version-input');i.type='text';i.value=value;i.maxLength=max;i.autocomplete='off';i.dir='auto';return aiField(parent,label,i);
}
function aiDocsDrawEditor(){
  const panel=$('aiDocsEditor');if(!panel)return;
  panel.replaceChildren(fileNode('p','hint',aiDocSource?aiT('Selected source')+': '+aiDocSource.name:aiT('Choose a DOCX above to create a link.')));
  aiDocForm=null;if(!aiDocSource)return;
  const form=fileNode('fieldset'),m=fileNode('select','pc-version-input');m.setAttribute('aria-label',aiT('Document sharing'));
  for(const [v,l] of [['document','Document sharing'],['schedule','Smart Work Schedule']]){const opt=fileNode('option','',aiT(l));opt.value=v;m.append(opt);}
  const settings=fileNode('fieldset');settings.hidden=true;
  const ics=aiCheck(settings,'Enable subscription for this schedule only');
  const weekly=aiTextInput(settings,'Weekly filename prefix (optional)','',64);
  settings.append(fileNode('p','hint',aiT('Use a partial name only to match multiple saved DOCX files in this folder. A blank field or the selected document’s full name shares just that document.')));
  const employee=aiTextInput(settings,'Employee name','',80);
  const reception=aiTextInput(settings,'Reception aliases','קבלה',180),tech=aiTextInput(settings,'Technician aliases','טכנאי, טכנאים',180);
  settings.append(fileNode('p','hint',aiT('Only the selected employee’s shifts are shared in schedule mode.')));
  m.onchange=()=>{settings.hidden=m.value!=='schedule';employee.required=!settings.hidden;};
  form.append(m,settings,fileNode('p','hint',aiT('Anyone with this link can read the shared content. The relay stores readable snapshots even if offline access is off. You can revoke it at any time.')),fileNode('p','hint',aiT('Revocation cannot delete copies already retrieved.')));
  const offline=aiCheck(form,'Allow access to the last snapshot while the PC is offline');
  const unsaved=aiCheck(form,'Include unsaved changes, only if Windows already allows it');
  const permissionNote=fileNode('p','hint');form.append(permissionNote);
  function folderPrefix(){
    const entered=weekly.value.trim();
    const sourceName=aiDocSource?.name||'';
    const exact=[sourceName,sourceName.replace(/\.docx$/i,'')].some(n=>n.toLowerCase()===entered.toLowerCase());
    return m.value==='schedule'&&!exact?entered:'';
  }
  function weeklyState(){
    const savedOnly=!!folderPrefix();
    unsaved.disabled=savedOnly||aiDocPermission!==true;if(unsaved.disabled)unsaved.checked=false;
    permissionNote.textContent=aiT(savedOnly?'Filename matching supports saved documents only.':aiDocPermission===false?'Windows does not allow reading unsaved Word changes.':aiDocPermission===null?'Reading Windows document permissions…':'');
    permissionNote.hidden=!permissionNote.textContent;
  }
  weekly.oninput=weeklyState;m.addEventListener('change',weeklyState);
  const consent=aiCheck(form,'I authorize sharing this selected content by link');
  const aliases=i=>i.value.split(',').map(x=>x.trim()).filter(Boolean).slice(0,10);
  const create=aiBtn('Create permanent AI link',()=>{
    if(!consent.checked||!aiDocSource)return;
    if(m.value==='schedule'&&!employee.value.trim()){employee.reportValidity();return;}
    if(aiDocAuth||aiDocPending)return;
    if(filePending){aiDocsStatus('The PC is busy with another document request. Try again shortly.');return;}
    const weeklyPrefix=folderPrefix();
    if(weeklyPrefix&&(weeklyPrefix==='.'||weeklyPrefix==='..'||/[\\/:*?"<>|\x00-\x1f]/.test(weeklyPrefix))){$('aiDocsStatus').textContent=aiT('Enter a literal filename prefix without path or wildcard characters.');return;}
    if([...aliases(reception),...aliases(tech)].some(v=>v.length>40)){ $('aiDocsStatus').textContent=aiT('Role aliases must be 40 characters or fewer.');return; }
    const grant={mode:m.value,employee:employee.value.trim(),aliases:{'קבלה':aliases(reception),'טכנאי':aliases(tech)},
      allowOffline:offline.checked,allowUnsaved:unsaved.checked,allowIcs:m.value==='schedule'&&ics.checked,weeklyPrefix,consent:true};
    aiDocAuth={grant,identity:commandIdentity()};
    aiDocsStatus('Authorizing the selected document on Windows…');aiDocsReady();
    fileRequest('ai_authorize',aiDocSource.id,0,null,'',null,grant);
  });
  aiDocForm={policy:weeklyState,ready:()=>create.disabled=!consent.checked||!!aiDocAuth||!!aiDocPending,
    clearConsent:()=>{consent.checked=false;}};
  consent.onchange=aiDocsReady;weeklyState();aiDocsReady();form.append(create);panel.append(form);
}
function aiDocsAuthorizeError(message,grant){
  if(!aiDocAuth||aiDocAuth.grant!==grant||aiDocAuth.identity!==commandIdentity())return;
  aiDocAuth=null;aiDocsStatus(message);aiDocsReady();
}
function aiDocsAuthorized(d,grant){
  if(!aiDocAuth||aiDocAuth.grant!==grant||aiDocAuth.identity!==commandIdentity())return;
  if(d.mode!==grant.mode||!(/^[a-f0-9]{32}$/.test(d.source||'')))return aiDocsAuthorizeError('Windows did not return a valid sharing authorization.',grant);
  aiDocAuth=null;
  aiDocsRequest('create',{...grant,source:d.source});
}
function aiDocsRequest(action,more={}){
  const list=action==='list';
  const sync=action==='sync_now';
  const status=message=>sync?aiDocsSyncStatus(more.id,message):aiDocsStatus(message);
  if(!$('aiDocsStatus')||!aiDocsAllowed()){if(!list)status('Send request again after reconnecting.');aiDocsReady();return;}
  if(list?aiDocList:aiDocPending||aiDocAuth)return;
  const request=reqId(),identity=commandIdentity();
  const quiet=list&&(more.quiet===true||!!aiDocAuth||!!aiDocPending);
  const {quiet:_quiet,...params}=more;
  const show=()=>!quiet&&(!list||(!aiDocPending&&!aiDocAuth));
  if(!rawCmd('ai_share',{action,request,...params})){if(show())status('Send request again after reconnecting.');aiDocsReady();return;}
  if(show())status(sync?'Synchronizing document…':'Working…');
  const pending={request,identity,action,shareId:more.id,quiet,mutation:aiDocMutation,timer:setTimeout(()=>{
    if(list){if(aiDocList!==pending)return;aiDocList=null;}else{if(aiDocPending!==pending)return;aiDocPending=null;}
    if(show())status(sync?'Windows did not finish synchronization in time. Try again.':'The relay did not answer. It may need the AI sharing update. Refresh links before trying again.');
    aiDocsReady();
  },action==='sync_now'?34000:18000)};
  if(list)aiDocList=pending;else aiDocPending=pending;
  aiDocsReady();
}
function aiDocsLinkUrl(raw){
  if(typeof raw!=='string')return null;
  try{
    const u=new URL(raw,location.origin);
    if(u.origin===location.origin&&/^\/ai\/v1\/[A-Za-z0-9_-]{43}$/.test(u.pathname)&&!u.search&&!u.hash)return u.href;
  }catch{}
  return null;
}
function aiDocsRestoreLinks(identity,rows){
  const epoch=++aiDocWalletRefresh;
  const active=new Map(rows.map(d=>[d.id,d.linkVersion]));
  for(const [id,link] of aiDocWallet)if(!active.has(id)||active.get(id)!==link.version)aiDocWallet.delete(id);
  if(aiDocIssued?.version&&active.get(aiDocIssued.id)!==aiDocIssued.version)aiDocIssued=null;
  if(typeof aiLinkRecall!=='function')return;
  void Promise.all(rows.map(async d=>{
    try{
      const url=aiDocsLinkUrl(await aiLinkRecall(identity,d));
      if(url&&epoch===aiDocWalletRefresh&&identity===commandIdentity())
        aiDocWallet.set(d.id,{id:d.id,version:d.linkVersion,url});
    }catch{}
  })).then(()=>{if(epoch===aiDocWalletRefresh&&identity===commandIdentity()&&rows.some(d=>aiDocWallet.has(d.id)))aiDocsDrawLinks();});
}
function aiDocsReceive(m){
  const p=[aiDocPending,aiDocList].find(x=>x?.request===m.request);
  if(!p||p.identity!==commandIdentity()||!aiDocsAllowed())return;
  const list=p.action==='list',show=!p.quiet&&(!list||(!aiDocPending&&!aiDocAuth));
  clearTimeout(p.timer);if(list)aiDocList=null;else aiDocPending=null;
  if(list&&p.mutation!==aiDocMutation){aiDocsRequest('list',{quiet:true});return;}
  if(p.action!=='sync_now'&&show&&(!list||$('aiDocsStatus')?.textContent===aiT('Working…')||(m.error&&!$('aiDocsStatus')?.textContent)))aiDocsStatus(m.error||'');
  aiDocsReady();
  if(m.error){if(p.action==='sync_now'){aiDocsSyncStatus(p.shareId,m.error);aiDocsRequest('list',{quiet:true});}return;}
  if(p.action==='sync_now'&&m.synced===true){
    aiDocMutation++;
    aiDocsSyncStatus(p.shareId,m.changed?'Document synchronized.':'Document is up to date. No changes found.');
  }
  if(Array.isArray(m.shares)){aiDocLinks=m.shares;aiDocsRestoreLinks(p.identity,m.shares);}
  if(p.action==='create'||p.action==='rotate'){
    const url=aiDocsLinkUrl(m.url);
    if(!url||!/^[a-f0-9]{32}$/.test(m.share?.id||'')){aiDocsStatus('The relay did not return a valid link. Refresh links before trying again.');return;}
    const issued={id:m.share.id,version:m.share.linkVersion,url,mode:m.share.mode,allowIcs:m.share.allowIcs===true};
    aiDocWalletRefresh++;aiDocMutation++;
    aiDocIssued=issued;
    aiDocWallet.set(issued.id,issued);
    aiDocLinks=[m.share,...aiDocLinks.filter(d=>d.id!==issued.id)];
    if(p.action==='create'){aiDocForm?.clearConsent();aiDocsReady();}
    aiDocsStatus('Link created. Copy it now and keep it private.');
    if(typeof aiLinkKeep==='function')void aiLinkKeep(p.identity,issued).then(()=>{
      if(p.identity===commandIdentity()&&aiDocIssued===issued)aiDocsStatus('Link saved on this phone.');
    }).catch(()=>{
      if(p.identity===commandIdentity()&&aiDocIssued===issued)aiDocsStatus('The link was created, but could not be saved on this phone. Copy it now.');
    });
  }
  if(p.action==='revoke'){
    aiDocWalletRefresh++;aiDocMutation++;
    if(aiDocIssued?.id===m.revoked)aiDocIssued=null;
    aiDocWallet.delete(m.revoked);aiDocLinks=aiDocLinks.filter(d=>d.id!==m.revoked);
    if(typeof aiLinkForget==='function')void aiLinkForget(p.identity,m.revoked).catch(()=>{});
  }
  if(p.action==='update'&&aiDocIssued?.id===m.share?.id&&aiDocIssued)aiDocIssued.allowIcs=m.share.allowIcs===true;
  aiDocsDrawLinks();if(!list)aiDocsRequest('list',{quiet:true});
}
function aiShiftLabel(x){return [x.date,x.start+'–'+x.end,x.role].filter(Boolean).join(' · ');}
function aiDocsLinkButtons(item,d,target,field=null){
  const copy=(label,query='')=>target.append(aiBtn(label,async()=>{
    if(aiDocWallet.get(d.id)!==item||!aiDocsAllowed())return;
    const value=item.url+query;
    try{await navigator.clipboard.writeText(value);aiDocsStatus('Link copied. Keep it private.');}
    catch{
      const input=field||fileNode('input','pc-version-input');input.type='text';input.readOnly=true;input.dir='ltr';input.autocomplete='off';input.value=value;
      if(!input.parentElement)target.append(input);input.select();aiDocsStatus('Copy the link from the field.');
    }
  }));
  copy('Copy AI link');copy('Copy JSON link','?format=json');copy('Copy text link','?format=text');
  if(d.mode==='schedule'&&d.allowIcs)copy('Copy calendar subscription','?view=ics');
}
function aiDocsDrawLinks(){
  const host=$('aiDocsLinks');if(!host)return;host.replaceChildren();
  if(aiDocIssued){
    const box=fileNode('div','ai-share-card'),field=fileNode('input','pc-version-input');
    field.type='text';field.readOnly=true;field.dir='ltr';field.autocomplete='off';field.spellcheck=false;field.value=aiDocIssued.url;field.setAttribute('aria-label',aiT('Copy AI link'));
    const actions=fileNode('div','ops-actions');
    aiDocsLinkButtons(aiDocWallet.get(aiDocIssued.id),aiDocIssued,actions,field);
    box.append(fileNode('p','hint',aiT('Copy the new link now. For safety, it is not shown again.')),field,actions);host.append(box);
  }
  if(!aiDocLinks.length){host.append(fileNode('p','hint',aiT('No active links.')));return;}
  for(const d of aiDocLinks){
    const card=fileNode('article','ai-share-card'),actions=fileNode('div','ops-actions');
    card.append(fileNode('strong','',aiT(d.mode==='schedule'?'Smart Work Schedule':'Document sharing')));
    const synced=d.syncedAt||d.lastSyncAt;if(synced){const dt=new Date(synced);if(Number.isFinite(dt.getTime()))card.append(fileNode('p','hint',aiT('Last synchronized')+': '+dt.toLocaleString(phoneLocale==='he'?'he-IL':'en')));}
    else card.append(fileNode('p','hint',aiT('Awaiting first synchronization')));
    if(d.stale)card.append(fileNode('p','hint',aiT('Latest snapshot may be stale')));
    if(Number.isInteger(d.revision))card.append(fileNode('p','hint',aiT('Revision')+': '+d.revision));
    if(d.mode==='schedule'&&d.schedule&&Array.isArray(d.schedule.shifts)){
      const ul=fileNode('ul','ai-shift-list');for(const shift of d.schedule.shifts.slice(0,35))ul.append(fileNode('li','',aiShiftLabel(shift)));card.append(ul);
      for(const [key,label] of [['totalHours','Weekly hours'],['monthlyHours','Monthly hours in current snapshot']])if(Number.isFinite(d.schedule[key]))card.append(fileNode('p','hint',aiT(label)+': '+d.schedule[key]));
      if(d.schedule.nextShift){const q=d.schedule.nextShift;card.append(fileNode('p','hint',aiT('Next shift')+': '+[q.date,q.start,q.role].filter(Boolean).join(' · ')));}
    }
    if(Array.isArray(d.scheduleHistory)&&d.scheduleHistory.length){
      const history=fileNode('details');history.append(fileNode('summary','',aiT('Schedule change history')));
      for(const rev of d.scheduleHistory.slice(0,3)){
        const ul=fileNode('ul','ai-shift-list');
        for(const [key,label] of [['added','Added'],['removed','Removed'],['changed','Changed']])for(const row of (rev[key]||[]).slice(0,10)){
          const info=key==='changed'?aiShiftLabel(row.before)+' → '+aiShiftLabel(row.after):aiShiftLabel(row);ul.append(fileNode('li','',aiT(label)+': '+info));
        }
        if(ul.childElementCount)history.append(fileNode('strong','',aiT('Revision')+' '+rev.revision),ul);
      }
      if(history.childElementCount>1)card.append(history);
    }
    const warnings=[...(d.warnings||[]),...(d.schedule?.warnings||[])];
    if(Array.isArray(warnings))for(const warning of warnings.slice(0,5))if(typeof warning==='string')card.append(fileNode('p','hint',aiT(warning)));
    const sync=aiBtn('Sync now',()=>aiDocsRequest('sync_now',{id:d.id}));
    sync.dataset.aiSync='';sync.disabled=!!(aiDocPending||aiDocAuth);
    const syncActions=fileNode('div','ops-actions');syncActions.append(sync);
    const syncStatus=fileNode('p','hint',aiDocSyncNotice?.id===d.id?aiT(aiDocSyncNotice.message):'');
    syncStatus.dataset.aiSyncStatus=d.id;syncStatus.setAttribute('role','status');
    card.append(syncActions,syncStatus);
    {const stats=d.stats||d;const bits=[['requests','requests'],['bytes','bytes'],['tokens','estimated tokens'],['fullRequests','full requests'],['changeRequests','change requests'],['storageBytes','snapshot bytes'],['estimatedTokensSaved','estimated tokens saved'],['failures','sync failures']].filter(([k])=>Number.isFinite(stats[k])).map(([k,l])=>stats[k]+' '+aiT(l));if(Number.isFinite(stats.lastAccess)&&stats.lastAccess>0)bits.push(aiT('last access')+' '+new Date(stats.lastAccess).toLocaleString(phoneLocale==='he'?'he-IL':'en'));
      if(bits.length){const metrics=fileNode('details');metrics.append(fileNode('summary','',aiT('Access statistics')),fileNode('p','hint',bits.join(' · ')));card.append(metrics);}}
    const settings=fileNode('details'), prefs=fileNode('fieldset');
    settings.append(fileNode('summary','',aiT('Manage link settings')),prefs);
    const offline=aiCheck(prefs,'Allow access to the last snapshot while the PC is offline');offline.checked=d.allowOffline===true;
    const ics=aiCheck(prefs,'Enable subscription for this schedule only');ics.checked=d.allowIcs===true;ics.parentElement.hidden=d.mode!=='schedule';
    const retention=fileNode('input','pc-version-input');retention.type='number';retention.min='1';retention.max='8';retention.value=String(d.retainRevisions||4);aiField(prefs,'Revisions to retain',retention);
    prefs.append(aiBtn('Save link settings',()=>{if(retention.reportValidity())aiDocsRequest('update',{id:d.id,allowOffline:offline.checked,allowIcs:d.mode==='schedule'&&ics.checked,retainRevisions:Number(retention.value)});}));
    card.append(settings);
    const saved=aiDocWallet.get(d.id);
    if(saved&&saved.version===d.linkVersion&&aiDocIssued?.id!==d.id){
      actions.append(aiBtn('Show link',()=>{if(!aiDocsAllowed()||aiDocWallet.get(d.id)!==saved)return;aiDocIssued={...d,...saved};aiDocsDrawLinks();}));
      aiDocsLinkButtons(saved,d,actions);
    }else if(d.linkVersion&&!saved){
      card.append(fileNode('p','hint',aiT('This link was not saved on this phone. To copy it again, regenerate it.')));
    }
    for(const [op,label] of [['rotate','Regenerate'],['revoke','Revoke']])actions.append(aiBtn(label,()=>{if(confirm(aiT('The previous link will stop working. Continue?')))aiDocsRequest(op,{id:d.id,consent:true});}));
    card.append(actions);host.append(card);
  }
}
