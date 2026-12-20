
// Secrets are retained only in this open panel, never in browser persistence.
const aiDocsLabels={
 'AI sharing':'שיתוף עם AI','Smart Work Schedule':'סידור עבודה חכם','Document sharing':'שיתוף מסמך',
 'Selected source':'מסמך שנבחר','Choose a DOCX above to create a link.':'בחרו קובץ DOCX ברשימה למעלה.',
 'Favorite the DOCX first, then tap AI sharing again.':'סמנו את קובץ ה־DOCX כמועדף ואז לחצו שוב על שיתוף עם AI.',
 'Enable subscription for this schedule only':'לאפשר מינוי ליומן של הסידור הזה בלבד',
 'Weekly filename prefix (optional)':'תחילת שם קובץ לסידור שבועי (רשות)',
 'With a prefix, allow matching saved DOCX files in this document’s folder only. Leave blank to share just the selected document.':'תחילית מאשרת קריאת קובצי DOCX שמורים התואמים לה, רק בתיקייה של המסמך הזה. השאירו ריק לשיתוף המסמך שנבחר בלבד.',
 'Enter a literal filename prefix without path or wildcard characters.':'הזינו תחילת שם קובץ בלי נתיב או תווים כלליים.',
 'Revocation cannot delete copies already retrieved.':'ביטול הקישור לא מוחק עותקים שכבר נקראו.',
 'Manage link settings':'ניהול הגדרות השיתוף','Save link settings':'שמירת הגדרות השיתוף','Revisions to retain':'מספר גרסאות לשמירה','Role aliases must be 40 characters or fewer.':'כל כינוי לתפקיד יכול להכיל עד 40 תווים.',
 'Schedule change history':'היסטוריית שינויים בסידור','Added':'נוסף','Removed':'הוסר','Changed':'השתנה',
 'last access':'גישה אחרונה','full requests':'בקשות מלאות','change requests':'בקשות לשינויים','snapshot bytes':'בתים בשמירה','estimated tokens saved':'טוקנים שנחסכו (הערכה)','sync failures':'כשלי סנכרון',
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
 'Copy the new link now. For safety, it is not shown again.':'העתיקו את הקישור עכשיו. מטעמי אבטחה הוא לא יוצג שוב.',
 'Link copied. Keep it private.':'הקישור הועתק. שמרו עליו פרטי.','Copy the link from the field.':'העתיקו את הקישור מהשדה.',
 'The previous link will stop working. Continue?':'הקישור הקודם יפסיק לפעול. להמשיך?',
 'No active links.':'אין קישורים פעילים.','Awaiting first synchronization':'ממתין לסנכרון ראשון',
 'Latest snapshot may be stale':'ייתכן שהגרסה האחרונה לא עדכנית','Last synchronized':'סנכרון אחרון','Revision':'גרסה',
 'Next shift':'משמרת הבאה','Weekly hours':'שעות שבועיות','Monthly hours in current snapshot':'שעות החודש לפי הגרסה הנוכחית',
 'Access statistics':'נתוני גישה','requests':'בקשות','bytes':'בתים','estimated tokens':'טוקנים משוערים',
 'Send request again after reconnecting.':'התחברו מחדש ונסו שוב.','Working…':'מעבד…',
 'Could not complete this request. Check the connection and permissions.':'הבקשה לא הושלמה. בדקו חיבור והרשאות.'
};
function aiT(s){return phoneLocale==='he'?(aiDocsLabels[s]||phoneT(s)):s;}
let aiDocSource=null,aiDocPending=null,aiDocLinks=[],aiDocIssued=null,aiDocIdentity=null;
function aiDocsClear(){
  clearTimeout(aiDocPending?.timer);aiDocPending=null;aiDocSource=null;aiDocLinks=[];aiDocIssued=null;aiDocIdentity=null;
  const root=$('aiDocs');root.replaceChildren();root.hidden=true;
}
function aiDocsAllowed(){return typeof fileVisible==='function'&&fileVisible()&&location.protocol==='https:'&&ws.directGuarded===true;}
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
  wrap.addEventListener('toggle',()=>{if(wrap.open&&!aiDocPending)aiDocsRequest('list');else if(!wrap.open&&aiDocIssued){aiDocIssued=null;aiDocsDrawLinks();}});
  root.append(wrap);aiDocsDrawEditor();aiDocsDrawLinks();
}
function aiDocsSource(source){
  if(!aiDocsAllowed()){fileStatus('Connect to your Windows PC first.');return;}
  aiDocsShow();
  if(!fileFavorites.has(source.id)){const root=$('aiDocs');root.querySelector('details').open=true;fileStatus(aiT('Favorite the DOCX first, then tap AI sharing again.'));return;}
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
  if(!aiDocSource)return;
  const form=fileNode('fieldset'),m=fileNode('select','pc-version-input');m.setAttribute('aria-label',aiT('Document sharing'));
  for(const [v,l] of [['document','Document sharing'],['schedule','Smart Work Schedule']]){const opt=fileNode('option','',aiT(l));opt.value=v;m.append(opt);}
  const settings=fileNode('fieldset');settings.hidden=true;
  const ics=aiCheck(settings,'Enable subscription for this schedule only');
  const weekly=aiTextInput(settings,'Weekly filename prefix (optional)','',64);
  settings.append(fileNode('p','hint',aiT('With a prefix, allow matching saved DOCX files in this document’s folder only. Leave blank to share just the selected document.')));
  const employee=aiTextInput(settings,'Employee name','',80);
  const reception=aiTextInput(settings,'Reception aliases','קבלה',180),tech=aiTextInput(settings,'Technician aliases','טכנאי, טכנאים',180);
  settings.append(fileNode('p','hint',aiT('Only the selected employee’s shifts are shared in schedule mode.')));
  m.onchange=()=>{settings.hidden=m.value!=='schedule';employee.required=!settings.hidden;};
  form.append(m,settings,fileNode('p','hint',aiT('Anyone with this link can read the shared content. The relay stores readable snapshots even if offline access is off. You can revoke it at any time.')),fileNode('p','hint',aiT('Revocation cannot delete copies already retrieved.')));
  const offline=aiCheck(form,'Allow access to the last snapshot while the PC is offline');
  const unsaved=aiCheck(form,'Include unsaved changes, only if Windows already allows it');
  function weeklyState(){const savedOnly=m.value==='schedule'&&!!weekly.value.trim();unsaved.disabled=savedOnly;if(savedOnly)unsaved.checked=false;}
  weekly.oninput=weeklyState;m.addEventListener('change',weeklyState);
  const consent=aiCheck(form,'I authorize sharing this selected content by link');
  const aliases=i=>i.value.split(',').map(x=>x.trim()).filter(Boolean).slice(0,10);
  const create=aiBtn('Create permanent AI link',()=>{
    if(!consent.checked||!aiDocSource)return;
    if(m.value==='schedule'&&!employee.value.trim()){employee.reportValidity();return;}
    if(filePending||aiDocPending)return;
    const weeklyPrefix=m.value==='schedule'?weekly.value.trim():'';
    if(weeklyPrefix&&(weeklyPrefix==='.'||weeklyPrefix==='..'||/[\\/:*?"<>|\x00-\x1f]/.test(weeklyPrefix))){$('aiDocsStatus').textContent=aiT('Enter a literal filename prefix without path or wildcard characters.');return;}
    if([...aliases(reception),...aliases(tech)].some(v=>v.length>40)){ $('aiDocsStatus').textContent=aiT('Role aliases must be 40 characters or fewer.');return; }
    const grant={mode:m.value,employee:employee.value.trim(),aliases:{'קבלה':aliases(reception),'טכנאי':aliases(tech)},
      allowOffline:offline.checked,allowUnsaved:unsaved.checked,allowIcs:m.value==='schedule'&&ics.checked,weeklyPrefix,consent:true};
    fileRequest('ai_authorize',aiDocSource.id,0,null,'',null,grant);consent.checked=false;create.disabled=true;
  });
  create.disabled=true;consent.onchange=()=>create.disabled=!consent.checked;form.append(create);panel.append(form);
}
function aiDocsAuthorized(d,grant){
  if(!grant||d.mode!==grant.mode||!(/^[a-f0-9]{32}$/.test(d.source||'')))return;
  aiDocsRequest('create',{...grant,source:d.source});
}
function aiDocsRequest(action,more={}){
  const status=$('aiDocsStatus');if(!status||!aiDocsAllowed()||aiDocPending)return;
  const request=reqId(),identity=commandIdentity();
  if(!rawCmd('ai_share',{action,request,...more})){status.textContent=aiT('Send request again after reconnecting.');return;}
  status.textContent=aiT('Working…');
  aiDocPending={request,identity,action,timer:setTimeout(()=>{aiDocPending=null;status.textContent=aiT('Could not complete this request. Check the connection and permissions.');},18000)};
}
function aiDocsReceive(m){
  const p=aiDocPending;if(!p||p.request!==m.request||p.identity!==commandIdentity()||!aiDocsAllowed())return;
  clearTimeout(p.timer);aiDocPending=null;
  const status=$('aiDocsStatus');if(!status)return;
  status.textContent=m.error?aiT('Could not complete this request. Check the connection and permissions.'):'';
  if(m.error)return;
  if(Array.isArray(m.shares))aiDocLinks=m.shares;
  if(typeof m.url==='string'){
    try{const candidate=new URL(m.url,location.origin);if(candidate.origin===location.origin&&/^\/ai\/v1\/[A-Za-z0-9_-]{43}$/.test(candidate.pathname)&&!candidate.search&&!candidate.hash)aiDocIssued={id:m.share?.id,url:candidate.href,mode:m.share?.mode,allowIcs:m.share?.allowIcs===true};}catch{}
  }
  if(p.action==='revoke'&&aiDocIssued?.id===m.revoked)aiDocIssued=null;
  if(p.action==='update'&&aiDocIssued?.id===m.share?.id&&aiDocIssued)aiDocIssued.allowIcs=m.share.allowIcs===true;
  aiDocsDrawLinks();if(p.action!=='list')aiDocsRequest('list');
}
function aiShiftLabel(x){return [x.date,x.start+'–'+x.end,x.role].filter(Boolean).join(' · ');}
function aiDocsDrawLinks(){
  const host=$('aiDocsLinks');if(!host)return;host.replaceChildren();
  if(aiDocIssued){
    const box=fileNode('div','ai-share-card'),field=fileNode('input','pc-version-input');
    field.type='text';field.readOnly=true;field.dir='ltr';field.autocomplete='off';field.spellcheck=false;field.value=aiDocIssued.url;field.setAttribute('aria-label',aiT('Copy AI link'));
    const actions=fileNode('div','ops-actions');
    function copy(label,query=''){
      actions.append(aiBtn(label,async()=>{const url=aiDocIssued?.url;if(!url)return;try{await navigator.clipboard.writeText(url+query);$('aiDocsStatus').textContent=aiT('Link copied. Keep it private.');}catch{field.value=url+query;field.select();$('aiDocsStatus').textContent=aiT('Copy the link from the field.');}}));
    }
    copy('Copy AI link');copy('Copy JSON link','?format=json');copy('Copy text link','?format=text');
    if(aiDocIssued.mode==='schedule'&&aiDocIssued.allowIcs)copy('Copy calendar subscription','?view=ics');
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
    {const stats=d.stats||d;const bits=[['requests','requests'],['bytes','bytes'],['tokens','estimated tokens'],['fullRequests','full requests'],['changeRequests','change requests'],['storageBytes','snapshot bytes'],['estimatedTokensSaved','estimated tokens saved'],['failures','sync failures']].filter(([k])=>Number.isFinite(stats[k])).map(([k,l])=>stats[k]+' '+aiT(l));if(Number.isFinite(stats.lastAccess)&&stats.lastAccess>0)bits.push(aiT('last access')+' '+new Date(stats.lastAccess).toLocaleString(phoneLocale==='he'?'he-IL':'en'));
      if(bits.length){const metrics=fileNode('details');metrics.append(fileNode('summary','',aiT('Access statistics')),fileNode('p','hint',bits.join(' · ')));card.append(metrics);}}
    const settings=fileNode('details'), prefs=fileNode('fieldset');
    settings.append(fileNode('summary','',aiT('Manage link settings')),prefs);
    const offline=aiCheck(prefs,'Allow access to the last snapshot while the PC is offline');offline.checked=d.allowOffline===true;
    const ics=aiCheck(prefs,'Enable subscription for this schedule only');ics.checked=d.allowIcs===true;ics.parentElement.hidden=d.mode!=='schedule';
    const retention=fileNode('input','pc-version-input');retention.type='number';retention.min='1';retention.max='8';retention.value=String(d.retainRevisions||4);aiField(prefs,'Revisions to retain',retention);
    prefs.append(aiBtn('Save link settings',()=>{if(retention.reportValidity())aiDocsRequest('update',{id:d.id,allowOffline:offline.checked,allowIcs:d.mode==='schedule'&&ics.checked,retainRevisions:Number(retention.value)});}));
    card.append(settings);
    for(const [op,label] of [['rotate','Regenerate'],['revoke','Revoke']])actions.append(aiBtn(label,()=>{if(confirm(aiT('The previous link will stop working. Continue?')))aiDocsRequest(op,{id:d.id,consent:true});}));
    card.append(actions);host.append(card);
  }
}
