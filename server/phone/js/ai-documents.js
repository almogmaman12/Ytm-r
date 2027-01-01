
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
 'Verify pending revocation':'אימות ביטול קישור ממתין',
 'Previous revocation did not take effect. Refresh and explicitly choose the current link.':'הביטול הקודם לא בוצע. יש לרענן ולבחור במפורש את הקישור הנוכחי.',
 'The native receipt journal is unavailable. Revoke this exact current link without a receipt?':'יומן הקבלות המקומי אינו זמין. לבטל את הקישור הנוכחי המדויק ללא קבלה?',
 'Revoke without native receipt':'ביטול קישור ללא קבלה מקומית',
 'The receipt journal is full. Revoke this exact current link without a native receipt?':'יומן הקבלות מלא. לבטל את הקישור הנוכחי המדויק ללא קבלה מקומית?',
 'Refresh links before confirming ordinary revocation.':'רעננו את הקישורים לפני אישור ביטול רגיל.',
 'Link is revoked on the current database; no native receipt.':'הקישור מבוטל במסד הנתונים הנוכחי; אין קבלה מקומית.',
 'Native revocation receipt is unavailable or unconfirmed. Verify the same request.':'קבלת הביטול המקומית לא זמינה או טרם אומתה. יש לאמת את אותה הבקשה.',
 'Native receipt journal is full. No change was made.':'יומן הקבלות המקומי מלא. לא בוצע שינוי.',
 'Link revocation verified on the current database.':'ביטול הקישור אומת במסד הנתונים הנוכחי.',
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
let aiDocNativeAdmission=null,aiDocNativePending=[],aiDocNativeListAt=0;
let aiDocSource=null,aiDocPending=null,aiDocLinks=[],aiDocIssued=null,aiDocIdentity=null,aiDocAuth=null,aiDocList=null,aiDocPermission=null,aiDocForm=null,aiDocWallet=new Map(),aiDocWalletRefresh=0,aiDocMutation=0,aiDocSyncNotice=null;
function aiDocsClear(){
  clearTimeout(aiDocPending?.timer);clearTimeout(aiDocList?.timer);aiDocPending=null;aiDocList=null;aiDocAuth=null;aiDocForm=null;aiDocPermission=null;aiDocWallet.clear();aiDocWalletRefresh++;aiDocSource=null;aiDocSyncNotice=null;aiDocNativeAdmission=null;aiDocNativePending=[];aiDocNativeListAt=0;aiDocLinks=[];aiDocIssued=null;aiDocIdentity=null;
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
// Only the non-secret immutable owner-selected link generation and intent
// identity are persisted. A native frame can never silently downgrade.
const aiNativeMessage='Native revocation receipt is unavailable or unconfirmed. Verify the same request.';
const aiNativeExact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const aiNativeScope=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const aiNativeGrant=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const aiNativeLink=x=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x);
const aiNativeUUID=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
function aiNativeRecord(v){
  if(!v||v.version!==1||!aiNativeUUID(v.operationId)||!aiNativeGrant(v.shareId)||!aiNativeGrant(v.configVersion)||!aiNativeLink(v.linkVersion)||
     !['pending','confirmed','not_admitted_capacity','ordinary_pending','ordinary_confirmed','current_revoked','not_admitted_stale','ordinary_no_effect'].includes(v.phase))throw Error();
  const out={version:1,operationId:v.operationId,shareId:v.shareId,configVersion:v.configVersion,linkVersion:v.linkVersion,phase:v.phase};
  if(v.phase==='confirmed'){if(!aiNativeScope(v.receiptDigest))throw Error();out.receiptDigest=v.receiptDigest;}
  if(!aiNativeExact(v,Object.keys(out)))throw Error();
  return out;
}
const aiNativeTerminal=v=>['confirmed','ordinary_confirmed','current_revoked','not_admitted_stale','ordinary_no_effect'].includes(v?.phase);
const aiNativeActions=['revoke_native','revoke_ordinary_after_capacity','revoke_ordinary_unavailable','verify_ordinary_revocation'];
function aiNativeKeys(scope){return {marker:'ytmr:native-share-revoke-ever-v1:'+scope,pending:'ytmr:native-share-revoke-intent-v1:'+scope};}
function aiNativeDocument(records){return {version:1,records:Object.fromEntries(Object.entries(records).sort(([a],[b])=>a<b?-1:a>b?1:0))};}
function aiNativeStored(keys){
  const marker=localStorage.getItem(keys.marker),stored=localStorage.getItem(keys.pending);
  if(marker!==null&&marker!=='1'||marker==='1'&&stored===null)throw Error();
  let records={};
  if(stored!==null){
    const doc=JSON.parse(stored);
    if(!aiNativeExact(doc,['version','records'])||doc.version!==1||!doc.records||typeof doc.records!=='object'||Array.isArray(doc.records)||Object.keys(doc.records).length>1024)throw Error();
    records=Object.fromEntries(Object.entries(doc.records).map(([id,value])=>{
      const record=aiNativeRecord(value);if(!aiNativeGrant(id)||record.shareId!==id)throw Error();return [id,record];
    }));
    if(JSON.stringify(aiNativeDocument(records))!==stored)throw Error();
  }
  return {marker,stored,records};
}
const aiNativeUnresolved=records=>Object.values(records).filter(v=>!aiNativeTerminal(v));
function aiNativeTarget(records,id,phase=null){
  if(id!==null&&id!==undefined){if(!aiNativeGrant(id))throw Error();return records[id]||null;}
  const choices=aiNativeUnresolved(records).filter(r=>phase===null||r.phase===phase);
  if(choices.length!==1)throw Error();return choices[0];
}
function aiNativeSaveRecord(ctx,stored,records,record){
  const next={...records,[record.shareId]:record};
  // This is only phone retry bookkeeping, never production data or
  // server receipt retention. Resolved metadata can be discarded only
  // at the local bound; unresolved intents always remain intact.
  while(Object.keys(next).length>1024){
    const terminal=Object.keys(next).find(id=>id!==record.shareId&&aiNativeTerminal(next[id]));
    if(!terminal)throw Error();delete next[terminal];
  }
  const raw=JSON.stringify(aiNativeDocument(next));
  localStorage.setItem(ctx.keys.marker,'1');
  if(localStorage.getItem(ctx.keys.marker)!=='1'||localStorage.getItem(ctx.keys.pending)!==stored)throw Error();
  localStorage.setItem(ctx.keys.pending,raw);
  if(localStorage.getItem(ctx.keys.pending)!==raw||!aiNativeCurrent(ctx))throw Error();
  aiDocNativePending=aiNativeUnresolved(next);
}
function aiNativeLock(scope,fn){
  const locks=typeof navigator!=='undefined'?navigator.locks:null;
  if(!locks||typeof locks.request!=='function')return Promise.resolve().then(()=>fn(false));
  return locks.request('ytmr-native-share-revoke-v1:'+scope,{mode:'exclusive',ifAvailable:true},lock=>{if(!lock)throw Error();return fn(true);});
}
async function aiNativeContext(){
  const token=typeof getToken==='function'?getToken():null,identity=commandIdentity();
  if(!token||typeof getCode!=='function'||!getCode()||typeof cloudWarningScope!=='function'||!aiDocsAllowed())throw Error();
  const scope=await cloudWarningScope(token);
  if(!aiNativeScope(scope)||!aiDocsAllowed()||getToken()!==token||commandIdentity()!==identity)throw Error();
  return {token,identity,scope,keys:aiNativeKeys(scope)};
}
function aiNativeCurrent(ctx){return aiDocsAllowed()&&getToken()===ctx.token&&getCode()&&commandIdentity()===ctx.identity;}
async function aiDocsLoadNativePending(){
  // Missing native features on older relays do not prevent the ordinary
  // list from rendering; persistent state is checked before any revoke.
  if(typeof getToken!=='function'||!getToken()||typeof cloudWarningScope!=='function')return;
  try{
    const ctx=await aiNativeContext(),{records}=aiNativeStored(ctx.keys);
    if(aiNativeCurrent(ctx)){
      aiDocNativePending=aiNativeUnresolved(records);
      aiDocsDrawLinks();
    }
  }catch{if(aiDocsAllowed()){aiDocsStatus(aiNativeMessage);}}
}
async function requestNativeShareRevoke(share=null,pendingId=null,explicitOrdinary=false){
  try{
    if(aiDocPending||aiDocAuth)throw Error();
    const ctx=await aiNativeContext();
    await aiNativeLock(ctx.scope,locked=>{
      if(!aiNativeCurrent(ctx)||aiDocPending||aiDocAuth)throw Error();
      // Inaccessible/corrupt durable pending state is not proof of absence.
      // The updated client never downgrades an unknown earlier native intent.
      const {stored,records}=aiNativeStored(ctx.keys),previous=aiNativeTarget(records,share?.id??pendingId);
      if(previous&&!aiNativeTerminal(previous)){
        // A newer list item or another link cannot replace a pending intent.
        if(share&&(share.id!==previous.shareId||share.configVersion!==previous.configVersion||share.linkVersion!==previous.linkVersion))throw Error();
      }else if(aiDocNativeAdmission===null){
        if(!share||!aiNativeGrant(share.id))throw Error();
        aiDocsRequest('revoke',{id:share.id,consent:true});return;
      }
      if(!locked)throw Error();
      if(aiDocNativeAdmission!==null&&(!aiNativeExact(aiDocNativeAdmission,['version','mode','scope'])||
         aiDocNativeAdmission.version!==1||!['native_only','ordinary_only','unavailable'].includes(aiDocNativeAdmission.mode)||aiDocNativeAdmission.scope!==ctx.scope))throw Error();
      const existing=previous&&!aiNativeTerminal(previous);
      const freshOrdinary=!existing&&explicitOrdinary===true&&aiDocNativeAdmission?.mode==='ordinary_only';
      if(!existing&&aiDocNativeAdmission?.mode!=='native_only'&&!freshOrdinary)throw Error();
      if(freshOrdinary&&(!share||aiDocNativeListAt<=0||Date.now()-aiDocNativeListAt>60000||aiDocLinks.filter(s=>s.id===share.id&&s.configVersion===share.configVersion&&s.linkVersion===share.linkVersion).length!==1))throw Error();
      // After an ordinary no-receipt attempt, every retry is read-only
      // tombstone verification. Never replay the ambiguous mutation.
      const verifyingOrdinary=previous?.phase==='ordinary_pending';
      const record=previous&&!aiNativeTerminal(previous)?aiNativeRecord({...previous,phase:verifyingOrdinary?'ordinary_pending':'pending'}):
        aiNativeRecord({version:1,operationId:crypto.randomUUID(),shareId:share?.id,configVersion:share?.configVersion,linkVersion:share?.linkVersion,phase:freshOrdinary?'ordinary_pending':'pending'});
      aiNativeSaveRecord(ctx,stored,records,record);
      const {phase,...intent}=record;
      if(!aiDocsRequest(freshOrdinary?'revoke_ordinary_unavailable':verifyingOrdinary?'verify_ordinary_revocation':'revoke_native',{id:intent.shareId,consent:true,nativeReceiptIntent:intent},{...ctx,record}))throw Error();
      aiDocsDrawLinks();
    });
  }catch{aiDocsStatus(aiNativeMessage);void aiDocsLoadNativePending();}
}
// This is a distinct deliberate security operation, not a retry or
// automatic fallback. The server will independently check capacity/absence
// and the exact selected generation inside the current writer guard.
async function requestOrdinaryShareRevokeAfterCapacity(explicit=false,pendingId=null){
  try{
    if(explicit!==true||aiDocPending||aiDocAuth)throw Error();
    const ctx=await aiNativeContext();
    await aiNativeLock(ctx.scope,locked=>{
      if(!locked||!aiNativeCurrent(ctx)||aiDocPending||aiDocAuth)throw Error();
      const {marker,stored,records}=aiNativeStored(ctx.keys),previous=aiNativeTarget(records,pendingId,'not_admitted_capacity');
      if(marker!=='1'||previous?.phase!=='not_admitted_capacity')throw Error();
      const active=aiDocLinks.filter(s=>s.id===previous.shareId&&s.configVersion===previous.configVersion&&s.linkVersion===previous.linkVersion);
      if(active.length!==1||!Number.isFinite(aiDocNativeListAt)||aiDocNativeListAt<=0||Date.now()<aiDocNativeListAt||Date.now()-aiDocNativeListAt>60000){
        aiDocsStatus('Refresh links before confirming ordinary revocation.');return;
      }
      const record=aiNativeRecord({...previous,phase:'ordinary_pending'});
      aiNativeSaveRecord(ctx,stored,records,record);
      const {phase,...intent}=record;
      if(!aiDocsRequest('revoke_ordinary_after_capacity',{id:intent.shareId,consent:true,nativeReceiptIntent:intent},{...ctx,record}))throw Error();
      aiDocsDrawLinks();
    });
  }catch{aiDocsStatus(aiNativeMessage);void aiDocsLoadNativePending();}
}
async function aiDocsConfirmNativeRevoke(p,m){
  let ok=false,full=false,ordinary=false,nonadmitted=false;
  const ctx=p.nativeContext;
  try{
    if(!ctx||!aiNativeCurrent(ctx))throw Error();
    await aiNativeLock(ctx.scope,locked=>{
      if(!locked||!aiNativeCurrent(ctx))throw Error();
      const {marker,stored,records}=aiNativeStored(ctx.keys);
      const prior=ctx.record,fields=['operationId','shareId','configVersion','linkVersion'];
      if(marker!=='1'||JSON.stringify(records[prior.shareId])!==JSON.stringify(prior))throw Error();
      if(['not_admitted_stale','current_revoked','ordinary_no_effect'].includes(m.outcome)){
        const r=m.nativeRevocationState,outcome=m.outcome;
        if(m.error||!aiNativeExact(r,['version','scope',...fields,'currentState','currentConfigVersion','currentLinkVersion','receiptAbsent','mutationDispatched','independentAcceptance','durableJournalAck'])||
           r.version!==1||r.scope!==ctx.scope||fields.some(k=>r[k]!==prior[k])||r.receiptAbsent!==true||r.mutationDispatched!==false||
           r.independentAcceptance!==false||r.durableJournalAck!==false)throw Error();
        if(outcome==='current_revoked'){
          if(m.revoked!==prior.shareId||r.currentState!=='revoked'||r.currentConfigVersion!==null||r.currentLinkVersion!==null)throw Error();
          ok=true;ordinary=true;
        }else{
          if(m.revoked!==undefined||r.currentState!=='active'||!aiNativeGrant(r.currentConfigVersion)||!aiNativeLink(r.currentLinkVersion))throw Error();
          const same=r.currentConfigVersion===prior.configVersion&&r.currentLinkVersion===prior.linkVersion;
          if(outcome==='not_admitted_stale'?same:(!same||prior.phase!=='ordinary_pending'))throw Error();
          nonadmitted=true;
        }
        aiNativeSaveRecord(ctx,stored,records,aiNativeRecord({...prior,phase:outcome}));return;
      }
      if(prior.phase==='ordinary_pending'){
        const r=m.ordinaryRevocation;
        if(m.error||m.outcome!==undefined||m.revoked!==prior.shareId||
           !aiNativeExact(r,['version','kind',...fields,'currentTombstoneVerified','nativeReceipt','independentAcceptance','durableJournalAck'])||
           r.version!==1||r.kind!=='legacy-ordinary-current-tombstone'||fields.some(k=>r[k]!==prior[k])||
           r.currentTombstoneVerified!==true||r.nativeReceipt!==false||r.independentAcceptance!==false||r.durableJournalAck!==false)throw Error();
        aiNativeSaveRecord(ctx,stored,records,aiNativeRecord({...prior,phase:'ordinary_confirmed'}));
        ok=true;ordinary=true;return;
      }
      if(m.outcome==='not_admitted_capacity'){
        const r=m.nativeReceiptFull;
        if(!aiNativeExact(r,['version','scope',...fields,'limit','mutationDispatched','independentAcceptance','durableJournalAck'])||r.version!==1||r.scope!==ctx.scope||
           fields.some(k=>r[k]!==prior[k])||r.limit!==512||r.mutationDispatched!==false||r.independentAcceptance!==false||r.durableJournalAck!==false)throw Error();
        aiNativeSaveRecord(ctx,stored,records,aiNativeRecord({...prior,phase:'not_admitted_capacity'}));
        full=true;return;
      }
      const r=m.nativeReceipt;
      if(m.error||m.outcome!==undefined||m.revoked!==prior.shareId||
         !aiNativeExact(r,['version','kind',...fields,'receiptDigest','verified','independentAcceptance','durableJournalAck'])||
         r.version!==1||r.kind!=='legacy-native-only-ai-share-revoke'||fields.some(k=>r[k]!==prior[k])||
         r.verified!==true||r.independentAcceptance!==false||r.durableJournalAck!==false||!aiNativeScope(r.receiptDigest))throw Error();
      aiNativeSaveRecord(ctx,stored,records,aiNativeRecord({...prior,phase:'confirmed',receiptDigest:r.receiptDigest}));
      ok=true;
    });
  }catch{/* same persisted intent is retained on every uncertain response */}
  if(!ctx||!aiNativeCurrent(ctx))return;
  if(ok){
    aiDocsApplyRevocation(p.identity,ctx.record.shareId);aiDocsStatus(ordinary?'Link is revoked on the current database; no native receipt.':'Link revocation verified on the current database.');
    aiDocsDrawLinks();aiDocsRequest('list',{quiet:true});
  }else if(nonadmitted){aiDocsStatus('Previous revocation did not take effect. Refresh and explicitly choose the current link.');aiDocsDrawLinks();aiDocsRequest('list',{quiet:true});}
  else{aiDocsStatus(full?'Native receipt journal is full. No change was made.':aiNativeMessage);aiDocsDrawLinks();}
}
function aiDocsRequest(action,more={},nativeContext=null){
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
  const pending={request,identity,action,shareId:more.id,quiet,mutation:aiDocMutation,nativeContext,timer:setTimeout(()=>{
    if(list){if(aiDocList!==pending)return;aiDocList=null;}else{if(aiDocPending!==pending)return;aiDocPending=null;}
    if(show())status(aiNativeActions.includes(action)?aiNativeMessage:sync?'Windows did not finish synchronization in time. Try again.':'The relay did not answer. It may need the AI sharing update. Refresh links before trying again.');
    aiDocsReady();
  },action==='sync_now'?34000:18000)};
  if(list)aiDocList=pending;else {aiDocPending=pending;aiDocNativeListAt=0;}
  aiDocsReady();
  return true;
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
  if(aiNativeActions.includes(p.action)){aiDocsReady();void aiDocsConfirmNativeRevoke(p,m);return;}
  if(list&&p.mutation!==aiDocMutation){aiDocsRequest('list',{quiet:true});return;}
  if(p.action!=='sync_now'&&show&&(!list||$('aiDocsStatus')?.textContent===aiT('Working…')||(m.error&&!$('aiDocsStatus')?.textContent)))aiDocsStatus(m.error||'');
  aiDocsReady();
  if(m.error){if(p.action==='sync_now'){aiDocsSyncStatus(p.shareId,m.error);aiDocsRequest('list',{quiet:true});}return;}
  if(p.action==='sync_now'&&m.synced===true){
    aiDocMutation++;
    aiDocsSyncStatus(p.shareId,m.changed?'Document synchronized.':'Document is up to date. No changes found.');
  }
  if(Array.isArray(m.shares)){aiDocLinks=m.shares;aiDocsRestoreLinks(p.identity,m.shares);if(list){aiDocNativeListAt=Date.now();aiDocNativeAdmission=Object.hasOwn(m,'nativeShareRevokeReceipt')?m.nativeShareRevokeReceipt:null;void aiDocsLoadNativePending();}}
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
  if(p.action==='revoke')aiDocsApplyRevocation(p.identity,m.revoked);
  if(p.action==='update'&&aiDocIssued?.id===m.share?.id&&aiDocIssued)aiDocIssued.allowIcs=m.share.allowIcs===true;
  aiDocsDrawLinks();if(!list)aiDocsRequest('list',{quiet:true});
}
function aiDocsApplyRevocation(identity,id){
  aiDocNativeListAt=0;aiDocWalletRefresh++;aiDocMutation++;
  if(aiDocIssued?.id===id)aiDocIssued=null;
  aiDocWallet.delete(id);aiDocLinks=aiDocLinks.filter(d=>d.id!==id);
  if(typeof aiLinkForget==='function')void aiLinkForget(identity,id).catch(()=>{});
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
  for(const pending of aiDocNativePending){
    const waiting=fileNode('div','ai-share-card'),verify=aiBtn('Verify pending revocation',()=>void requestNativeShareRevoke(null,pending.shareId));
    verify.disabled=!!(aiDocPending||aiDocAuth);
    waiting.append(fileNode('p','hint',aiT(pending.phase==='not_admitted_capacity'?'Native receipt journal is full. No change was made.':aiNativeMessage)),verify);
    if(pending.phase==='not_admitted_capacity'){
      const ordinary=aiBtn('Revoke without native receipt',()=>{
        if(confirm(aiT('The receipt journal is full. Revoke this exact current link without a native receipt?')))void requestOrdinaryShareRevokeAfterCapacity(true,pending.shareId);
      });
      ordinary.disabled=!!(aiDocPending||aiDocAuth);waiting.append(ordinary);
    }
    host.append(waiting);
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
    actions.append(aiBtn('Regenerate',()=>{if(confirm(aiT('The previous link will stop working. Continue?')))aiDocsRequest('rotate',{id:d.id,consent:true});}),
      aiBtn('Revoke',()=>{const ordinary=aiDocNativeAdmission?.mode==='ordinary_only';if(confirm(aiT(ordinary?'The native receipt journal is unavailable. Revoke this exact current link without a receipt?':'The previous link will stop working. Continue?')))void requestNativeShareRevoke(d,null,ordinary);}));
    card.append(actions);host.append(card);
  }
}
