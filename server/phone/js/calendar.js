/* ---------- Google Calendar grabber and Web Push ---------- */
let calendarKey = '', calendarSub = null, calendarAllowed = false, calendarEpoch = 0;
let calendarData = null, calendarSelected = '', calendarWeek = '', calendarFreshTimer = null;
let calendarConnected=false, calendarOwnerToken='', calendarMode='week', calendarRemaining=false, calendarExpanded='';
const CAL_DISPLAY_TTL=14*86400000;
// A transport outage may preserve only the previously authorized, in-memory owner view.
// This is not a calendar permission and cannot authorize a relay request.
let calendarAuthorizedIdentity='',calendarSnapshotIdentity='',calendarProtectedSnapshot=false;
function calendarCanDisplay(){return calendarAllowed||calendarProtectedSnapshot&&!phonePaused&&!!getToken()&&!!getCode()&&calendarSnapshotIdentity===commandIdentity()&&!!cachedPhoneData();}
function calendarRecoveryLink(active){const link=$('recoveryCalendarBtn'),label=phoneLocale==='he'?'פתיחת Google Calendar':'Open Google Calendar';link.title=label;link.setAttribute('aria-label',label);link.hidden=!(active&&getToken()&&getCode()&&!phonePaused);}
function calendarEnterProtected(){
  const snapshot=!phonePaused&&!!getToken()&&!!getCode()&&calendarSnapshotIdentity===commandIdentity()&&calendarOwnerToken===calendarIdentity()?cachedPhoneData():null;
  calendarDisconnect(!snapshot);
  calendarAllowed=false;calendarConnected=false;calendarKey='';calendarSub=null;
  calendarProtectedSnapshot=!!snapshot;calendarData=snapshot;
  $('calendarBtn').hidden=!snapshot;calendarRecoveryLink(true);
  $('calendarRefresh').disabled=true;pushUI();calendarSyncUI();
  if(snapshot)drawCalendar();else if($('calendarDlg').open)$('calendarDlg').close();
  drawUpcomingEvent();return !!snapshot;
}
let calendarSyncJob=null,calendarSyncTimer=null,calendarSyncWait=null;
function calendarSyncUI(){
  const owner=calendarAllowed&&!calendarProtectedSnapshot&&!!getToken()&&!!getCode();
  $('calendarSyncPanel').hidden=!owner;
  $('calendarSyncPC').disabled=!owner||!calendarConnected||!!calendarSyncJob;
}
function calendarSyncFinish(message){
  clearTimeout(calendarSyncTimer);clearInterval(calendarSyncWait);
  calendarSyncJob=null;calendarSyncTimer=null;calendarSyncWait=null;
  $('calendarSyncStatus').textContent=message;
  calendarSyncUI();
}
function calendarSyncSend(){
  if(!calendarSyncJob||!calendarConnected||calendarSyncJob.identity!==calendarIdentity())return calendarSyncFinish('Connection changed. Try again.');
  clearTimeout(calendarSyncTimer);clearInterval(calendarSyncWait);
  calendarSyncJob.stage='sync';calendarSyncJob.request=reqId();
  $('calendarSyncStatus').textContent='Opening Calendar and waiting for fresh events…';
  if(!rawCmd('chrome_tabs',{request:calendarSyncJob.request,action:'calendar_sync'}))return calendarSyncFinish('Relay offline. Saved events are still available.');
  calendarSyncTimer=setTimeout(()=>calendarSyncFinish('No sync confirmation from Chrome. Saved events are unchanged.'),70000);
}
function calendarSyncStart(){
  if(calendarSyncJob||!calendarAllowed||!calendarConnected||!getToken()||!getCode())return;
  calendarSyncJob={identity:calendarIdentity(),request:reqId(),stage:'launch'};
  calendarSyncUI();
  const profile=chosenChromeProfile();
  if(profile){
    calendarSyncJob.stage='profileLaunch';calendarSyncJob.before=calendarData?.at||0;
    $('calendarSyncStatus').textContent='Opening Calendar in the selected Chrome profile…';
    if(!rawCmd('native_action',{request:calendarSyncJob.request,action:'chrome_profile_open',value:{profile,site:'calendar'}}))return calendarSyncFinish('Relay offline. Saved events are still available.');
    calendarSyncTimer=setTimeout(()=>calendarSyncFinish('Windows did not confirm Calendar launch.'),15000);return;
  }
  if(helperOn)return calendarSyncSend();
  $('calendarSyncStatus').textContent='Launching Chrome on the PC…';
  if(!rawCmd('native_action',{request:calendarSyncJob.request,action:'chrome_open',value:null}))return calendarSyncFinish('Relay offline. Saved events are still available.');
  calendarSyncTimer=setTimeout(()=>calendarSyncFinish('Windows did not confirm launch. Check the PC connection.'),15000);
}
function calendarSyncReceive(m){
  const job=calendarSyncJob;
  if(!job||job.request!==m.request)return false;
  if(job.identity!==calendarIdentity()){calendarSyncFinish('Connection changed. Try again.');return true;}
  if(job.stage==='profileLaunch'&&m.type==='native_status'){
    clearTimeout(calendarSyncTimer);
    if(m.error||m.actionOk!==true){calendarSyncFinish(m.error||m.actionMessage||'Windows could not launch Calendar.');return true;}
    job.stage='profileScan';
    $('calendarSyncStatus').textContent='Calendar launch confirmed. Waiting for the connected helper to report fresh events…';
    if(calendarData?.status==='ok'&&calendarData.at>job.before){calendarSyncFinish('Fresh events received from the connected helper (profile not verified).');return true;}
    rawCmd('calendar_get');
    calendarSyncTimer=setTimeout(()=>calendarSyncFinish('Calendar launch confirmed, but no fresh events received. Check that the selected profile has the extension configured.'),90000);return true;
  }
  if(job.stage==='launch'&&m.type==='native_status'){
    clearTimeout(calendarSyncTimer);
    if(m.error||m.actionOk!==true){calendarSyncFinish(m.error||m.actionMessage||'Windows could not launch Chrome.');return true;}
    job.stage='wait';
    $('calendarSyncStatus').textContent='Waiting for the Chrome helper…';
    if(helperOn||m.data?.browserOnline===true){calendarSyncSend();return true;}
    calendarSyncWait=setInterval(()=>{if(helperOn)calendarSyncSend();},500);
    calendarSyncTimer=setTimeout(()=>calendarSyncFinish('Chrome started, but the helper did not connect. Check extension setup.'),45000);
    return true;
  }
  if(job.stage==='sync'&&m.type==='chrome_tabs'){
    if(m.error||m.synced!==true)calendarSyncFinish(m.error||'No fresh Calendar scan confirmed. Saved events are unchanged.');
    else {calendarSyncFinish('Calendar synced successfully.');rawCmd('calendar_get');}
    return true;
  }
  return false;
}
$('calendarSyncPC').onclick=calendarSyncStart;
try{localStorage.removeItem('ytmrCalendarSaved');}catch{}
// The relay owns the cache; only keep the current in-memory view during a transient disconnect.
function forgetSavedCalendar(){calendarData=null;drawUpcomingEvent();}
function cachedPhoneData(){return calendarData&&['ok','cached'].includes(calendarData.status)&&Date.now()-calendarData.at<CAL_DISPLAY_TTL?{...calendarData,status:'cached',items:calendarData.items.map(x=>({...x,live:false}))}:null;}
const calDayKey = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
function calDate(key) { const [y,m,d]=key.split('-').map(Number); return new Date(y,m-1,d,12); }
function calAdd(key,n) { const d=calDate(key); d.setDate(d.getDate()+n); return calDayKey(d); }
function calWeek(key) { const d=calDate(key); return calAdd(key,-d.getDay()); }
const calToday = () => calDayKey(new Date());
function calMonth(key){return key.slice(0,7)+'-01';}
function calShiftMonth(key,n){const d=calDate(calMonth(key));d.setMonth(d.getMonth()+n);return calDayKey(d);}
function calPeriod(key){return calendarMode==='month'?calMonth(key):calWeek(key);}
function calPeriodEnd(key){return calendarMode==='month'?calAdd(calShiftMonth(key,1),-1):calAdd(key,6);}
function calScrollTop(){const scroll=$('calendarItems').closest('.cal-scroll');if(scroll)scroll.scrollTop=0;if(window.matchMedia('(max-width:740px)').matches)$('calendarDlg').scrollTop=0;}
function calSelectDay(date){calendarExpanded='';calendarRemaining=false;calendarSelected=date;calendarWeek=calPeriod(date);drawCalendar();calScrollTop();}
function calMove(n){calendarExpanded='';calendarRemaining=false;calendarWeek=calendarMode==='month'?calShiftMonth(calendarWeek,n):calAdd(calendarWeek,n*7);calendarSelected='';drawCalendar();calScrollTop();}
function calMoveDay(n){if(!calendarSelected)return;const date=calAdd(calendarSelected,n);const periods=[calPeriod(calToday()),...calItems().map(e=>calPeriod(e.date))].sort();if(date<periods[0]||date>calPeriodEnd(periods[periods.length-1]))return;calSelectDay(date);}
function calSetMode(mode){
  if(calendarMode===mode)return;
  const anchor=calendarSelected||(calToday()>=calendarWeek&&calToday()<=calPeriodEnd(calendarWeek)?calToday():calendarWeek);
  calendarMode=mode;calendarWeek=calPeriod(anchor);drawCalendar();calScrollTop();
}
function calItems() {
  return (['ok','cached'].includes(calendarData?.status) && Number.isFinite(calendarData.at) && Date.now()-calendarData.at<CAL_DISPLAY_TTL && Array.isArray(calendarData.items) ? calendarData.items : [])
    .filter(x=>x && typeof x.title==='string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && calDayKey(calDate(x.date))===x.date)
    .slice(0,80).sort((a,b)=>a.date.localeCompare(b.date)||(a.start??0)-(b.start??0));
}
function calDuration(ms) {
  const minutes=Math.max(1,Math.ceil(ms/60000)), days=Math.floor(minutes/1440), hours=Math.floor(minutes%1440/60), mins=minutes%60;
  return [days?days+'d':'',hours?hours+'h':'',mins?mins+'m':''].filter(Boolean).join(' ');
}
// Clip known intervals to local midnight boundaries, merging overlaps so booked time isn't double-counted.
function calDayMapData(date,events) {
  const start=calDate(date);start.setHours(0,0,0,0);
  const end=calDate(calAdd(date,1));end.setHours(0,0,0,0);
  const lo=+start,hi=+end,intervals=[],points=[];
  for(const e of events){
    if(e.allDay||!Number.isFinite(e.start))continue;
    if(Number.isFinite(e.end)&&e.end>e.start){
      const a=Math.max(lo,e.start),b=Math.min(hi,e.end);
      if(b>a)intervals.push([a,b]);
    }else if(e.start>=lo&&e.start<hi)points.push(e.start);
  }
  intervals.sort((a,b)=>a[0]-b[0]);const merged=[];
  for(const v of intervals){const last=merged[merged.length-1];if(last&&v[0]<=last[1])last[1]=Math.max(last[1],v[1]);else merged.push(v.slice());}
  return {lo,hi,merged,points,total:merged.reduce((s,v)=>s+v[1]-v[0],0)};
}
function calDrawDayMap(date,events,now,today,saved) {
  const map=$('calendarDayMap'),blocks=$('calendarMapBlocks'),labels=$('calendarMapLabels'),marker=$('calendarMapNow');
  blocks.textContent='';labels.textContent='';marker.hidden=true;map.hidden=true;
  $('calendarMapTotal').textContent='';$('calendarMapNote').textContent='';
  if(!saved||!date)return;
  const data=calDayMapData(date,events),span=data.hi-data.lo,percent=t=>100*(t-data.lo)/span;
  if(!data.merged.length&&!data.points.length)return;
  map.hidden=false;
  for(const [a,b] of data.merged){const block=document.createElement('span');block.className='cal-map-block';block.style.left=percent(a)+'%';block.style.width=(percent(b)-percent(a))+'%';blocks.append(block);}
  for(const t of data.points){const block=document.createElement('span');block.className='cal-map-block point';block.style.left=percent(t)+'%';blocks.append(block);}
  const fmt=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{hour:'2-digit',minute:'2-digit'});
  for(let i=0;i<=4;i++){const label=document.createElement('span');label.textContent=fmt.format(new Date(data.lo+span*i/4));labels.append(label);}
  if(date===today&&now>=data.lo&&now<data.hi){marker.hidden=false;marker.style.left=percent(now)+'%';}
  $('calendarMapTotal').textContent=data.total?calDuration(data.total)+' scheduled':'Start times only';
  $('calendarMapNote').textContent='Saved timed events'+(data.points.length?' · Gold marks: unknown end time':'')+(date===today?' · White line: current time':'')+'. Gaps may contain unsynced events.';
}
function calEventKey(e){return JSON.stringify([e.date,e.title,e.start??null,e.end??null,!!e.allDay,e.time||'']);}
function drawCalendar() {
  applyCalendarPrefs();
  calendarSyncUI();
  if (!calendarCanDisplay()) { if(calendarProtectedSnapshot){calendarDisconnect(true);calendarRecoveryLink(!!ws?.relayDegraded);} return; }
  if (!$('calendarDlg').open) return;
  const now=Date.now(), today=calToday(), items=calItems(), week=calendarWeek||calPeriod(today), end=calPeriodEnd(week);
  const monthMode=calendarMode==='month', current=calPeriod(today);
  const periods=[current,...items.map(x=>calPeriod(x.date))].sort();
  const shortDay=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{weekday:'short'});
  const dateLabel=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{month:'short',day:'numeric'});
  const longDay=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{weekday:'long',month:'short',day:'numeric'});
  const monthLabel=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{month:'long',year:'numeric'});
  const clock=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{hour:'numeric',minute:'2-digit'});
  const formatTime=e=>!e.allDay&&Number.isFinite(e.start)&&Number.isFinite(+new Date(e.start));
  const hasEnd=e=>formatTime(e)&&Number.isFinite(e.end)&&e.end>e.start&&Number.isFinite(+new Date(e.end));
  const timeText=e=>e.allDay?'All day':formatTime(e)?clock.format(new Date(e.start))+(hasEnd(e)?' · '+(calDayKey(new Date(e.end))!==calDayKey(new Date(e.start))?dateLabel.format(new Date(e.end))+' ':'')+clock.format(new Date(e.end)):''):e.time||'Time unknown';
  const rangeFmt=new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':undefined,{month:'short',day:'numeric'});
  $('calendarMonthTitle').textContent=monthLabel.format(calDate(monthMode?week:(today>=week&&today<=end?today:week)));
  $('calendarRange').textContent=monthMode?'Monthly overview':rangeFmt.formatRange?rangeFmt.formatRange(calDate(week),calDate(end)):rangeFmt.format(calDate(week))+' · '+rangeFmt.format(calDate(end));
  $('calendarMonthTitle').dir=$('calendarRange').dir='auto';
  $('calendarPrev').disabled=week<=periods[0];
  $('calendarNext').disabled=week>=periods[periods.length-1];
  $('calendarPrev').setAttribute('aria-label','Previous '+calendarMode);
  $('calendarNext').setAttribute('aria-label','Next '+calendarMode);
  $('calendarWeekMode').setAttribute('aria-pressed',String(!monthMode));
  $('calendarMonthMode').setAttribute('aria-pressed',String(monthMode));
  $('calendarAll').textContent=monthMode?'Whole month':'Whole week';
  $('calendarAll').setAttribute('aria-pressed',String(!calendarSelected));
  $('calendarToday').setAttribute('aria-pressed',String(calendarSelected===today));
  $('calendarDayStep').hidden=!calendarSelected;
  $('calendarDayPrev').disabled=!calendarSelected||calendarSelected<=periods[0];
  $('calendarDayNext').disabled=!calendarSelected||calendarSelected>=calPeriodEnd(periods[periods.length-1]);
  const days=$('calendarDays'), focusedDate=days.contains(document.activeElement)?document.activeElement.dataset.date:'';
  const labels=$('calendarWeekLabels'); labels.textContent='';days.textContent='';days.dataset.mode=calendarMode;
  for(let i=0;i<7;i++){const label=document.createElement('span');label.textContent=shortDay.format(calDate(calAdd(calWeek(week),i)));labels.append(label);}
  if(monthMode)for(let i=0;i<calDate(week).getDay();i++){const blank=document.createElement('span');blank.setAttribute('aria-hidden','true');days.append(blank);}
  for(let date=week;date<=end;date=calAdd(date,1)){
    const d=calDate(date), btn=document.createElement('button'), count=items.filter(e=>e.date===date).length;
    btn.type='button';btn.dataset.date=date;btn.className='cal-day'+(date===today?' today':'')+(count?' has-events':'')+(date<today?' past-date':'');
    btn.setAttribute('aria-label',longDay.format(d)+(date===today?', today':'')+', '+count+' saved '+(count===1?'event':'events'));
    if(date===today)btn.setAttribute('aria-current','date');
    btn.setAttribute('aria-pressed',String(calendarSelected===date));
    const number=document.createElement('strong'),dots=document.createElement('i');
    number.textContent=d.getDate();dots.setAttribute('aria-hidden','true');
    for(let i=0;i<Math.min(count,3);i++)dots.append(document.createElement('b'));
    if(count>3)dots.append('+');btn.append(number,dots);
    btn.onclick=()=>calSelectDay(date);days.append(btn);
    if(focusedDate===date)btn.focus({preventScroll:true});
  }
  const status=$('calendarStatus'),list=$('calendarItems');
  const fresh=calendarConnected&&calendarData?.status==='ok'&&Number.isFinite(calendarData.at)&&now-calendarData.at<180000;
  const saved=['ok','cached'].includes(calendarData?.status);
  status.dataset.state=fresh?'ok':saved?'cached':'';
  const statusText=calendarProtectedSnapshot?(phoneLocale==='he'?'עותק מקומי לקריאה בלבד · עדכון אחרון: ':'Read-only saved snapshot · Last sync: ')+new Date(calendarData.at).toLocaleString():fresh?'Synced from PC':
    calendarData?.status==='unsupported'?'Calendar layout could not be read. Try Agenda or Week view on your PC.':
    saved?'Saved events · '+(calendarData.at?new Date(calendarData.at).toLocaleString():'Last sync unknown'):
    calendarData?.status==='disabled'?'Calendar sharing is disabled on the PC.':calendarData?'No saved events yet. Open Calendar on your PC.':'Waiting for calendar data…';
  if(status.textContent!==statusText)status.textContent=statusText;
  const shown=items.filter(x=>calendarSelected?x.date===calendarSelected:x.date>=week&&x.date<=end)
    .sort((a,b)=>a.date.localeCompare(b.date)||Number(!!b.allDay)-Number(!!a.allDay)||(a.start??Infinity)-(b.start??Infinity));
  calDrawDayMap(calendarSelected,shown,now,today,saved);
  const filter=$('calendarAgendaFilter'),todayFilter=saved&&calendarSelected===today;
  filter.hidden=!todayFilter;
  if(!todayFilter)calendarRemaining=false;
  $('calendarFilterAll').setAttribute('aria-pressed',String(!calendarRemaining));
  $('calendarFilterRemaining').setAttribute('aria-pressed',String(calendarRemaining));
  const agenda=calendarRemaining?shown.filter(e=>!hasEnd(e)||e.end>now):shown;
  $('calendarOverview').hidden=!saved;
  $('calendarStatEvents').textContent=String(shown.length);
  $('calendarStatDaysLabel').textContent=calendarSelected?'Timed events':'Days with events';
  $('calendarStatDays').textContent=String(calendarSelected?shown.filter(formatTime).length:new Set(shown.map(e=>e.date)).size);
  $('calendarStatAllDay').textContent=String(shown.filter(e=>e.allDay).length);
  const timed=shown.filter(formatTime).sort((a,b)=>a.start-b.start);
  const ongoing=fresh?timed.find(e=>e.live!==false&&hasEnd(e)&&e.start<=now&&now<e.end):null;
  const later=calendarSelected===today?items.filter(e=>e.date>today&&formatTime(e)&&e.start>now).sort((a,b)=>a.start-b.start)[0]:null;
  const upcoming=ongoing||timed.find(e=>e.start>now)||later;
  const jump=$('calendarHeroJump'), outside=!!upcoming&&!!calendarSelected&&upcoming.date!==calendarSelected;
  jump.hidden=!outside;jump.onclick=outside?()=>calSelectDay(upcoming.date):null;
  const hero=$('calendarHero');hero.hidden=!upcoming;
  $('calendarHeroTitle').textContent=upcoming?.title||'';
  $('calendarHeroLabel').textContent=ongoing?'Happening now':fresh&&upcoming?.live!==false?'Up next':'Next saved event';
  $('calendarHeroTime').textContent=upcoming?(upcoming.date===today?'Today':longDay.format(calDate(upcoming.date)))+' · '+timeText(upcoming):'';
  const heroMeta=$('calendarHeroMeta'), heroTrack=$('calendarHeroTrack'), heroDetail=$('calendarHeroDetail');
  const liveHighlight=!!upcoming&&fresh&&upcoming.live!==false;
  heroMeta.hidden=!liveHighlight;heroTrack.hidden=!ongoing;heroDetail.textContent='';
  $('calendarHeroProgress').style.width='0%';heroTrack.removeAttribute('aria-valuenow');
  if(ongoing){
    const percent=Math.max(0,Math.min(100,Math.round((now-ongoing.start)/(ongoing.end-ongoing.start)*100)));
    $('calendarHeroProgress').style.width=percent+'%';heroTrack.setAttribute('aria-valuenow',String(percent));
    heroDetail.textContent=calDuration(ongoing.end-now)+' remaining';
  }else if(liveHighlight){
    heroDetail.textContent='Starts in '+calDuration(upcoming.start-now);
  }
  $('calendarViewLabel').textContent=calendarSelected?(calendarSelected===today?'Today':longDay.format(calDate(calendarSelected))):(week===current?(monthMode?'This month':'This week'):(monthMode?'Month agenda':'Week agenda'));
  $('calendarViewLabel').dir='auto';
  const viewDate=$('calendarViewDate');viewDate.hidden=calendarSelected!==today;
  viewDate.textContent=calendarSelected===today?longDay.format(calDate(today)):'';
  viewDate.dir='auto';
  $('calendarCount').textContent=saved?(calendarRemaining?agenda.length+' of '+shown.length+' saved events':shown.length+' saved '+(shown.length===1?'event':'events')):'Agenda not synced';
  const focusedEvent=list.contains(document.activeElement)?document.activeElement.dataset.eventKey:'';
  list.textContent='';
  if(!agenda.length){
    const empty=document.createElement('div'),title=document.createElement('strong'),desc=document.createElement('div');
    empty.className='cal-empty';
    empty.innerHTML='<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 4v3m-1.5-1.5h3"/></svg>';
    title.textContent=calendarRemaining&&shown.length?'No remaining saved events':saved?(calendarSelected===today?'No events saved for today':'No saved events'):'Your agenda is waiting';
    desc.textContent=calendarRemaining&&shown.length?'Switch to All events to see earlier events.':saved?'Open Calendar on your PC to sync more dates.':'Open any Google Calendar tab on your PC to sync events.';
    empty.append(title,desc);list.append(empty);return;
  }
  let lastDate='',body,nowMarker=false;
  for(const event of agenda){
    if(event.date!==lastDate){
      lastDate=event.date;const group=document.createElement('section');group.className='cal-group'+(lastDate===today?' today':'')+(calendarSelected?' single-day':'');
      const heading=document.createElement('h3'),day=document.createElement('strong'),name=document.createElement('span');
      heading.setAttribute('aria-label',longDay.format(calDate(lastDate)));day.textContent=calDate(lastDate).getDate();
      name.textContent=lastDate===today?'Today':shortDay.format(calDate(lastDate));heading.append(day,name);
      body=document.createElement('div');body.className='cal-group-body';group.append(heading,body);list.append(group);
    }
    const row=document.createElement('article'),info=document.createElement('div'),title=document.createElement('strong'),time=document.createElement('div');
    const past=event.date<today||(hasEnd(event)&&event.end<=now);
    const active=fresh&&event.live!==false&&hasEnd(event)&&event.start<=now&&now<event.end;
    const soon=fresh&&event.live!==false&&formatTime(event)&&event.start>now&&event.start-now<600000;
    row.className='cal-event'+(event.allDay?' all-day':'')+(past?' past':'')+(active?' active':'')+(soon?' soon':'');
    info.className='cal-info';time.className='cal-time';
    title.textContent=event.title||'Untitled event';title.dir='auto';
    time.innerHTML=event.allDay?'<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>':'<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    const label=document.createElement('span');label.textContent=timeText(event);label.dir='auto';time.append(label);
    if(hasEnd(event)){const duration=document.createElement('span');duration.className='cal-duration';duration.textContent=calDuration(event.end-event.start);time.append(duration);}
    info.append(title,time);
    const key=calEventKey(event),expanded=calendarExpanded===key,main=document.createElement('button'),side=document.createElement('span'),chevron=document.createElement('span'),details=document.createElement('div');
    main.type='button';main.className='cal-event-main';main.dataset.eventKey=key;main.setAttribute('aria-expanded',String(expanded));
    side.className='cal-event-side';
    if(active||soon){const state=document.createElement('small');state.className='cal-state';state.textContent=active?'In progress':'In '+Math.ceil((event.start-now)/60000)+' min';side.append(state);}
    chevron.innerHTML='<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';side.append(chevron);main.append(info,side);row.append(main);
    details.className='cal-event-details';details.hidden=!expanded;
    if(expanded){
      const fields=document.createElement('dl'),add=(name,value)=>{const cell=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value;dd.dir='auto';cell.append(dt,dd);fields.append(cell);};
      add('Date',longDay.format(calDate(event.date)));
      add('Starts',event.allDay?'All day':formatTime(event)?clock.format(new Date(event.start)):event.time||'Unknown');
      if(!event.allDay){add('Ends',hasEnd(event)?(calDayKey(new Date(event.end))!==calDayKey(new Date(event.start))?dateLabel.format(new Date(event.end))+' ':'')+clock.format(new Date(event.end)):'Not available');add('Duration',hasEnd(event)?calDuration(event.end-event.start):'Not available');}
      details.append(fields);const note=document.createElement('p');note.textContent=(fresh&&event.live!==false?'Synced from your PC.':'Saved calendar event; details may be out of date.')+' Times shown in your device’s timezone.';details.append(note);
    }
    row.append(details);
    main.onclick=()=>{calendarExpanded=expanded?'':key;drawCalendar();};
    if(!nowMarker&&calendarSelected===today&&fresh&&event.live!==false&&formatTime(event)&&event.start>now){
      const marker=document.createElement('div');marker.className='cal-now-line';marker.textContent='Now · '+clock.format(new Date(now));body.append(marker);nowMarker=true;
    }
    const wrap=document.createElement('div'),rail=document.createElement('div'),railTime=document.createElement('span');wrap.className='cal-timeline-entry';rail.className='cal-timeline-rail';railTime.textContent=event.allDay?'All day':formatTime(event)?clock.format(new Date(event.start)):'Unknown';rail.append(railTime);wrap.append(rail,row);body.append(wrap);if(focusedEvent===key)main.focus({preventScroll:true});
  }
}
function calendarIdentity(){return getToken()||getDevice()||'';}
function renderCalendar(m) {
  if(!calendarAllowed||!calendarConnected||ws?.relayDegraded||calendarOwnerToken!==calendarIdentity())return;
  if(getToken()&&(!calendarAuthorizedIdentity||calendarAuthorizedIdentity!==commandIdentity())){calendarDisconnect(true);return;}
  calendarData=m;
  calendarSnapshotIdentity=getToken()&&getCode()&&cachedPhoneData()?calendarAuthorizedIdentity:'';
  if(calendarSyncJob?.stage==='profileScan'&&m.status==='ok'&&m.at>calendarSyncJob.before)calendarSyncFinish('Fresh events received from the connected helper (profile not verified).');
  drawCalendar();drawUpcomingEvent();
}
function clearCalendarView() {
  calendarSelected='';calendarWeek='';calendarMode='week';calendarRemaining=false;calendarExpanded='';
  $('calendarDayMap').hidden=true;$('calendarMapBlocks').textContent='';$('calendarMapLabels').textContent='';$('calendarMapNote').textContent='';$('calendarMapTotal').textContent='';$('calendarMapNow').hidden=true;$('calendarAgendaFilter').hidden=true;
  $('calendarHero').hidden=true;$('calendarHeroTitle').textContent='';$('calendarHeroTime').textContent='';
  $('calendarHeroMeta').hidden=true;$('calendarHeroDetail').textContent='';$('calendarHeroTrack').hidden=true;$('calendarHeroTrack').removeAttribute('aria-valuenow');$('calendarHeroProgress').style.width='0%';
  $('calendarHeroJump').hidden=true;$('calendarHeroJump').onclick=null;
  $('calendarOverview').hidden=true;for(const id of ['calendarStatEvents','calendarStatDays','calendarStatAllDay'])$(id).textContent='0';
  clearInterval(calendarFreshTimer);calendarFreshTimer=null;
  $('calendarItems').textContent='';$('calendarDays').textContent='';
}
function pushUI() {
  $('calendarReminders').hidden=!getToken()||calendarProtectedSnapshot||!!ws?.relayDegraded;
  $('calendarEnablePush').hidden = !!calendarSub;
  $('calendarTestPush').hidden = $('calendarDisablePush').hidden = !calendarSub;
}
function keyBytes(key) {
  return Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-key.length%4)%4)),c=>c.charCodeAt(0));
}
function sameKey(sub,key) {
  const a = sub.options.applicationServerKey && new Uint8Array(sub.options.applicationServerKey);
  const b = keyBytes(key); return !!a && a.length===b.length && a.every((v,i)=>v===b[i]);
}
async function syncPush(create, epoch=calendarEpoch) {
  if (!calendarAllowed || !calendarConnected || !calendarKey || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  if (epoch !== calendarEpoch || !calendarAllowed) return;
  let sub = await reg.pushManager.getSubscription();
  if(sub&&!sameKey(sub,calendarKey)){
    const oldEndpoint=sub.endpoint;
    await sub.unsubscribe();sub=null;create=true;
    if(epoch!==calendarEpoch||!calendarAllowed)return;
    rawCmd('calendar_push_unsub',oldEndpoint);
  }
  if (!sub && create) sub = await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(calendarKey)});
  if (epoch !== calendarEpoch || !calendarAllowed) return;
  calendarSub = sub; pushUI();
  if (sub){const json=sub.toJSON();rawCmd('calendar_push_sub',json.keys?{endpoint:sub.endpoint,keys:json.keys}:sub.endpoint);}
}
function calendarDisconnect(revoked) {
  calendarEpoch++;calendarConnected=false;calendarKey='';calendarSub=null;calendarAuthorizedIdentity='';calendarProtectedSnapshot=false;calendarRecoveryLink(false);$('calendarRefresh').disabled=false;pushUI();
  if(calendarSyncJob)calendarSyncFinish('Disconnected. Saved events are still available.');
  calendarSyncUI();
  if(revoked||!getToken()||!getCode()||calendarOwnerToken!==calendarIdentity()||(calendarSnapshotIdentity&&calendarSnapshotIdentity!==commandIdentity())){
    calendarAllowed=false;calendarOwnerToken='';calendarSnapshotIdentity='';forgetSavedCalendar();clearCalendarView();$('calendarBtn').hidden=true;
    if($('calendarDlg').open)$('calendarDlg').close();
  }else{calendarData=cachedPhoneData()||calendarData;if(!calendarAllowed){$('calendarBtn').hidden=true;if($('calendarDlg').open)$('calendarDlg').close();}else drawCalendar();}
  drawUpcomingEvent();
}
function calendarAuth(m) {
  if(ws?.relayDegraded){calendarDisconnect(true);calendarRecoveryLink(true);return;}
  calendarProtectedSnapshot=false;calendarRecoveryLink(false);$('calendarRefresh').disabled=false;
  calendarEpoch++;calendarConnected=true;calendarAllowed=m.calendar===true&&!!calendarIdentity();calendarKey=getToken()?(m.pushKey||''):'';pushUI();
  $('calendarBtn').hidden=!calendarAllowed;
  if(!calendarAllowed){calendarDisconnect(true);return;}
  if(calendarOwnerToken!==calendarIdentity()){if(calendarSyncJob)calendarSyncFinish('Connection changed. Try again.');forgetSavedCalendar();}
  if(calendarSnapshotIdentity&&calendarSnapshotIdentity!==commandIdentity()){calendarSnapshotIdentity='';forgetSavedCalendar();}
  calendarOwnerToken=calendarIdentity();calendarAuthorizedIdentity=getToken()&&getCode()?commandIdentity():'';calendarData=cachedPhoneData()||calendarData;
  drawCalendar();drawUpcomingEvent();rawCmd('calendar_get');syncPush(false).catch(()=>{});
}
$('calendarBtn').onclick=()=>{
  if(!calendarCanDisplay())return;
  clearCalendarView(); calendarMode=phoneRead('calDefault','week')==='month'?'month':'week';calendarSelected=calToday(); calendarWeek=calPeriod(calendarSelected); $('calendarDlg').showModal();
  drawCalendar(); calScrollTop(); if(calendarConnected)rawCmd('calendar_get'); calendarFreshTimer=setInterval(drawCalendar,30000);
};
$('calendarRefresh').onclick=()=>{ if(calendarConnected){$('calendarStatus').textContent='Refreshing…';rawCmd('calendar_get');}else{drawCalendar();toast('Offline. Showing saved events.');} };
$('calendarClose').onclick=()=> $('calendarDlg').close();
$('calendarDlg').addEventListener('close',()=>{if (!$('calendarDlg').open) clearCalendarView();});
$('calendarToday').onclick=()=>calSelectDay(calToday());
$('calendarAll').onclick=()=>{calendarRemaining=false;calendarExpanded='';calendarSelected='';drawCalendar();calScrollTop();};
$('calendarFilterAll').onclick=()=>{calendarRemaining=false;drawCalendar();};
$('calendarFilterRemaining').onclick=()=>{calendarRemaining=true;drawCalendar();};
$('calendarDayPrev').onclick=()=>calMoveDay(-1);
$('calendarDayNext').onclick=()=>calMoveDay(1);
$('calendarPrev').onclick=()=>calMove(-1);
$('calendarNext').onclick=()=>calMove(1);
$('calendarWeekMode').onclick=()=>calSetMode('week');
$('calendarMonthMode').onclick=()=>calSetMode('month');
$('calendarEnablePush').onclick=async()=>{
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) { $('calendarPushStatus').textContent='This browser does not support Web Push. On iOS install the web app first.'; return; }
  try {
    if (await Notification.requestPermission() !== 'granted') { $('calendarPushStatus').textContent='Notification permission was not granted.'; return; }
    await syncPush(true);
  } catch { $('calendarPushStatus').textContent='Could not subscribe. Check HTTPS and browser notification settings.'; }
};
$('calendarTestPush').onclick=()=>{ if (calendarSub) rawCmd('calendar_push_test',calendarSub.endpoint); };
$('calendarDisablePush').onclick=async()=>{
  if (!calendarSub) return;
  try { const sub=calendarSub; await sub.unsubscribe(); rawCmd('calendar_push_unsub',sub.endpoint); calendarSub=null; pushUI(); }
  catch { $('calendarPushStatus').textContent='Unable to unsubscribe. Try again.'; }
};

