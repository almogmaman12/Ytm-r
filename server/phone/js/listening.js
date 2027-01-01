/* ---------- listening statistics ---------- */
let listeningPeriod='7',listeningPending=null,listeningTimer=null,listeningExport=null,listeningGeneration=0;
function listeningSession(sock,generation=listeningGeneration){
  return !!sock&&ws===sock&&sock.readyState===1&&sock.phoneAuthed===true&&!sock.relayDegraded&&!phonePaused&&phoneContextMatches(sock)&&$('listeningDlg').open&&generation===listeningGeneration;
}
function listeningClearDisplay(){
  for(const id of ['listeningMetrics','listeningDaily','listeningTracks','listeningArtists','listeningHistory','listeningHighlights','listeningHeatmap','listeningStory','listeningChartDetail'])$(id).replaceChildren();
  for(const id of ['listeningHighlights','listeningStory','listeningHeatmap','listeningChartDetail','listeningPrivacyJump'])$(id).hidden=true;
  $('listeningStatus').dataset.active='false';$('listeningStatus').textContent='';
  for(const id of ['listeningEnabled','listeningYoutube','listeningPaired'])$(id).checked=false;
  $('listeningRetention').value='';
}
function listeningInvalidate(close=false){
  listeningGeneration++;listeningPending=null;listeningExport=null;clearTimeout(listeningTimer);listeningTimer=null;
  listeningClearDisplay();$('listeningSettings').hidden=true;
  if(close&&$('listeningDlg').open)$('listeningDlg').close();
}
function listeningDate(ms){return new Date(ms).toISOString().slice(0,10);}
function listeningRange(){
  const to=listeningDate(Date.now());
  if(listeningPeriod==='custom')return {from:$('listeningFrom').value,to:$('listeningTo').value};
  return {from:listeningPeriod==='all'?'2000-01-01':listeningDate(Date.now()-(Number(listeningPeriod)-1)*86400000),to};
}
function listeningRequest(action,extra={}){
  const sock=ws,generation=listeningGeneration;
  if(listeningPending||!listeningSession(sock,generation)||(listeningExport&&action!=='export'))return false;
  const request=reqId();
  if(!rawCmd('listening_stats',{request,action,...extra}))return false;
  listeningPending={request,action,sock,generation};$('listeningStatus').textContent=action==='export'?'Preparing export…':'Loading…';
  const job=listeningPending;
  clearTimeout(listeningTimer);listeningTimer=setTimeout(()=>{if(listeningPending!==job||!listeningSession(sock,generation))return;listeningPending=null;listeningExport=null;if($('listeningMetrics').querySelector('.insight-loading'))$('listeningMetrics').replaceChildren();$('listeningStatus').textContent='Request timed out. Try again.';},25000);
  return true;
}
function listeningRefresh(){return listeningRequest('read',listeningRange());}
function openListening(){
  listeningInvalidate();
  if(!$('listeningDlg').open)$('listeningDlg').showModal();
  // Never expose cleared setting defaults before a fresh authenticated settings response.
  $('listeningSettings').hidden=true;$('listeningPrivacyJump').hidden=true;$('listeningStatus').dataset.active='false';$('listeningDlg').scrollTop=0;
  if(!$('listeningFrom').value)$('listeningFrom').value=listeningDate(Date.now()-6*86400000);if(!$('listeningTo').value)$('listeningTo').value=listeningDate(Date.now());
  for(let i=0;i<5;i++)$('listeningMetrics').append(sysEl('div','insight-loading'));
  if(!listeningRefresh()){$('listeningMetrics').replaceChildren();$('listeningStatus').textContent='Relay unavailable. Reconnect and refresh.';}
}
function listeningTime(ms){const sec=Math.max(0,Math.floor((Number(ms)||0)/1000));if(sec<60)return sec+(phoneLocale==='he'?' שנ׳':'s');const m=Math.floor(sec/60);if(phoneLocale==='he')return m>=60?Math.floor(m/60)+' שע׳ '+m%60+' דק׳':m+' דק׳';return m>=60?Math.floor(m/60)+'h '+m%60+'m':m+'m';}
function listeningSettingsDraw(p){
  if(!p||!getToken())return;
  $('listeningEnabled').checked=!!p.enabled;$('listeningYoutube').checked=!!p.includeYoutube;$('listeningPaired').checked=!!p.allowPaired;$('listeningRetention').value=String(p.retentionDays||0);
}
function insightIcon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('class','i');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+name);svg.append(use);return svg;
}
function insightArtwork(row,kind,cls){
  const art=sysEl('div',cls);art.dataset.kind=kind;art.append(insightIcon(kind==='artist'?'user':'bars'));
  const urls=[];
  try{const u=new URL(row?.art||'');if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['ytimg.com','googleusercontent.com','ggpht.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))urls.push(u.href);}catch{}
  if(/^[A-Za-z0-9_-]{11}$/.test(row?.video_id||''))urls.push('https://i.ytimg.com/vi/'+row.video_id+'/mqdefault.jpg');
  const unique=[...new Set(urls)];
  if(unique.length){const img=document.createElement('img');img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';let i=0;img.onerror=()=>{if(++i<unique.length)img.src=unique[i];else img.remove();};img.src=unique[0];art.append(img);}
  return art;
}
function insightEmpty(root,icon,message){const box=sysEl('div','insight-empty-visual');box.append(insightIcon(icon),sysEl('span','',message));root.append(box);}
function listeningDraw(d){
  const metrics=$('listeningMetrics');metrics.replaceChildren();
  const range=listeningRange(),days=Math.max(1,Math.round((Date.parse(range.to)-Date.parse(range.from))/86400000)+1);
  const active=Math.max(0,Number(d.days)||0),plays=Math.max(0,Number(d.plays)||0),short=Math.max(0,Number(d.short)||0),total=Math.max(0,Number(d.ms)||0);
  const avg=total/(listeningPeriod==='all'?Math.max(1,active):days);
  const hero=sysEl('div','listening-metric'),copy=sysEl('div','insight-metric-copy'),ring=sysEl('div','insight-ring'),ringCopy=sysEl('div','insight-ring-copy');
  copy.append(sysEl('small','','Total listening time'),sysEl('strong','',listeningTime(total)),sysEl('span','',active+' active '+(active===1?'day':'days')+' · '+listeningTime(avg)+' average'));
  const ratio=listeningPeriod==='all'?(plays+short?plays/(plays+short):0):Math.min(1,active/days);
  ring.style.setProperty('--share',Math.round(100*ratio)+'%');
  ringCopy.append(sysEl('strong','',Math.round(100*ratio)+'%'),sysEl('small','',listeningPeriod==='all'?'qualified':'active days'));ring.append(ringCopy);hero.append(copy,ring);metrics.append(hero);
  for(const [label,value,ic,share] of [['Qualified plays',plays,'play',plays/(plays+short||1)],['Unique songs',d.tracks,'bars',null],['Unique artists',d.artists,'user',null],['Short listens',short,'next',short/(plays+short||1)]]){
    const card=sysEl('div','listening-metric'),head=sysEl('div','insight-tile-head'),badge=sysEl('span','insight-tile-icon');badge.append(insightIcon(ic));head.append(sysEl('small','',label),badge);card.append(head,sysEl('strong','',Number(value||0).toLocaleString()));if(share!==null){const rail=sysEl('div','insight-mini-track'),fill=sysEl('i');fill.style.width=Math.round(100*share)+'%';rail.append(fill);card.append(rail);}metrics.append(card);
  }
  const highlights=$('listeningHighlights');highlights.replaceChildren();
  for(const [r,kind,label] of [[d.topTracks?.[0],'track','TOP SONG'],[d.topArtists?.[0],'artist','TOP ARTIST']]){
    if(!r)continue;const feature=sysEl('div','insight-feature');feature.append(insightArtwork(r,kind,'insight-feature-cover'),sysEl('span','insight-feature-label',label),sysEl('strong','',kind==='artist'?r.artist||phoneT('Unknown artist'):r.title||phoneT('Unknown song')),sysEl('small','',listeningTime(r.ms)+(kind==='track'&&r.artist?' · '+r.artist:'')));highlights.append(feature);
  }highlights.hidden=!highlights.children.length;
  const story=$('listeningStory');story.replaceChildren();story.hidden=!(total>0);
  if(total>0){
    const head=sysEl('div','insight-story-head'),title=sysEl('div');title.append(sysEl('span','page-eyebrow','YOUR LISTENING MIX'),sysEl('strong','','How you listen'));head.append(title,insightIcon('pulse'));story.append(head);
    const tiles=sysEl('div','insight-story-tiles'),artists=(d.topArtists||[]).filter(r=>Number(r.ms)>0),top=artists[0],topShare=top?Math.min(100,Math.round(100*Number(top.ms)/total)):0;
    for(const [label,value,sub,ic] of [['Average active day',listeningTime(total/Math.max(1,active)),active+' days with music','clock'],['Top artist share',topShare+'%',top?.artist||'Unknown artist','user']]){
      const tile=sysEl('div','insight-story-tile');tile.append(insightIcon(ic),sysEl('small','',label),sysEl('strong','',value),sysEl('span','',sub));tiles.append(tile);
    }
    story.append(tiles);
    const colors=['var(--accent)','#5ecac0','#e6ad73','#d898d8','#85a6ec'],parts=artists.slice(0,4).map((r,i)=>({label:r.artist||'Unknown artist',ms:Number(r.ms),color:colors[i]})),remaining=Math.max(0,total-parts.reduce((n,r)=>n+r.ms,0));
    if(remaining>0)parts.push({label:'Other listening',ms:remaining,color:'var(--muted)'});
    const bar=sysEl('div','insight-share-bar'),legend=sysEl('div','insight-share-legend');bar.setAttribute('aria-label','Listening time by artist');
    for(const p of parts){const share=Math.max(0,Math.min(100,p.ms/total*100)),segment=sysEl('i'),row=sysEl('div','insight-share-row'),dot=sysEl('i');segment.style.flex=String(share);segment.style.background=p.color;segment.title=p.label+' · '+Math.round(share)+'%';dot.style.background=p.color;row.append(dot,sysEl('span','',p.label),sysEl('strong','',Math.round(share)+'%'));bar.append(segment);legend.append(row);}
    story.append(sysEl('div','insight-subhead','Share of listening time by artist'),bar,legend);
  }
  const list=(id,rows,kind)=>{
    const root=$(id);root.replaceChildren();if(!rows?.length){insightEmpty(root,kind==='artist'?'user':kind==='history'?'clock':'bars','Your '+(kind==='artist'?'favorite artists':kind==='history'?'recent listening':'top songs')+' will appear here.');return;}
    const max=Math.max(1,...rows.map(r=>Number(r.ms)||0));
    for(const [i,r] of rows.entries()){
      const row=sysEl('div','listening-row'),left=sysEl('div'),art=insightArtwork(r,kind,'insight-row-art');
      if(kind!=='history')art.append(sysEl('span','insight-rank-badge',String(i+1)));
      left.append(sysEl('strong','',kind==='artist'?r.artist||phoneT('Unknown artist'):r.title||phoneT('Unknown song')));
      if(kind!=='artist')left.append(sysEl('small','',r.artist||phoneT('Unknown artist')));
      if(kind==='history'){const from=new Date(Number(r.started)),to=new Date(Number(r.ended));const time=from.toLocaleDateString(phoneLocale==='he'?'he-IL':undefined)+' · '+from.toLocaleTimeString(phoneLocale==='he'?'he-IL':[],{hour:'2-digit',minute:'2-digit'})+(Number(r.segments)>1&&Number.isFinite(to.getTime())?'–'+to.toLocaleTimeString(phoneLocale==='he'?'he-IL':[],{hour:'2-digit',minute:'2-digit'}):'');left.append(sysEl('small','',time));if(Number(r.segments)>1)left.append(sysEl('small','insight-group-tag',r.segments+' sessions combined'));}
      if(kind!=='history'){const progress=sysEl('div','listening-row-progress'),fill=sysEl('i');fill.style.width=100*Math.max(0,Number(r.ms)||0)/max+'%';progress.append(fill);left.append(progress);}row.append(art,left,sysEl('span','',listeningTime(r.ms)));root.append(row);
    }
  };
  list('listeningTracks',d.topTracks,'track');list('listeningArtists',d.topArtists,'artist');list('listeningHistory',d.history,'history');
  const chart=$('listeningDaily'),detail=$('listeningChartDetail'),heat=$('listeningHeatmap');chart.replaceChildren();detail.replaceChildren();heat.replaceChildren();detail.hidden=true;heat.hidden=true;
  // The server returns at most 366 active days. Only fill calendar gaps within
  // a bounded 31-day window where the complete set is known.
  const byDay=new Map((d.daily||[]).map(r=>[String(r.day),Number(r.ms)||0]));
  const end=Date.parse(range.to),begin=Math.max(Date.parse(range.from),end-30*86400000);
  const rows=Number.isFinite(begin)&&Number.isFinite(end)?Array.from({length:Math.max(0,Math.min(31,Math.round((end-begin)/86400000)+1))},(_,i)=>{const day=listeningDate(begin+i*86400000);return {day,ms:byDay.get(day)||0};}):[];
  const max=Math.max(1,...rows.map(r=>r.ms));if(!rows.some(r=>r.ms>0)){insightEmpty(chart,'pulse','No listening recorded in the last '+rows.length+' days of this period.');return;}
  function selectDay(r,button){
    for(const b of chart.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));
    detail.replaceChildren(sysEl('span','',new Date(r.day+'T12:00:00Z').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'})),sysEl('strong','',listeningTime(r.ms)));detail.hidden=false;for(const c of heat.querySelectorAll('.insight-heat-cell'))c.setAttribute('aria-pressed',String(c.dataset.day===r.day));
  }
  let best=null;
  for(const r of rows){const row=sysEl('button','listening-bar-row'),track=sysEl('div','listening-bar-track'),fill=sysEl('div','listening-bar-fill');row.type='button';row.setAttribute('aria-pressed','false');row.setAttribute('aria-label',r.day+' UTC: '+listeningTime(r.ms));fill.style.height=100*r.ms/max+'%';track.append(fill);row.append(sysEl('span','listening-bar-value',r.ms?listeningTime(r.ms):'—'),track,sysEl('span','',r.day.slice(5)));row.onclick=()=>selectDay(r,row);chart.append(row);if(!best||r.ms>=best.r.ms)best={r,row};}
  if(best)selectDay(best.r,best.row);
  chart.scrollLeft=chart.scrollWidth;
  const grid=sysEl('div','insight-heatmap'),legend=sysEl('div','insight-heat-legend');
  const offset=(new Date(rows[0].day+'T12:00:00Z').getUTCDay()+6)%7;
  for(const day of ['M','T','W','T','F','S','S'])grid.append(sysEl('span','insight-heat-label',day));
  for(let i=0;i<offset;i++)grid.append(sysEl('span',''));
  for(const [i,r] of rows.entries()){const cell=sysEl('button','insight-heat-cell');cell.type='button';cell.dataset.day=r.day;cell.style.setProperty('--heat',r.ms?Math.round(22+78*r.ms/max):0);cell.title=r.day+' · '+listeningTime(r.ms);cell.setAttribute('aria-label',cell.title);cell.setAttribute('aria-pressed',String(r===best?.r));cell.onclick=()=>{for(const c of grid.querySelectorAll('button'))c.setAttribute('aria-pressed',String(c===cell));const b=chart.children[i];selectDay(r,b);b?.scrollIntoView({block:'nearest',inline:'nearest'});};grid.append(cell);}
  const scale=sysEl('span');scale.append(sysEl('small','','Less'));for(const n of [0,25,50,75,100]){const box=sysEl('i');box.style.setProperty('--heat',n);scale.append(box);}scale.append(sysEl('small','','More'));legend.append(sysEl('span','','Activity calendar · UTC'),scale);heat.append(grid,legend);heat.hidden=false;
}
function listeningDownload(rows,format){
  const keys=['day','title','artist','site','video_id','art','duration','started','ended','listened','plays','short'];
  const cell=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const content=format==='json'?JSON.stringify(rows,null,2):[keys.join(','),...rows.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\r\n');
  const url=URL.createObjectURL(new Blob([content],{type:format==='json'?'application/json':'text/csv;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='ytmr-listening-'+listeningDate(Date.now())+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function listeningReceive(m,sock){
  if(!listeningPending||m.request!==listeningPending.request||sock!==listeningPending.sock||!listeningSession(sock,listeningPending.generation))return;
  const {action,generation}=listeningPending;listeningPending=null;clearTimeout(listeningTimer);
  if(m.error){listeningExport=null;listeningClearDisplay();$('listeningSettings').hidden=true;$('listeningStatus').textContent=m.error;return;}
  if(m.settings){$('listeningSettings').hidden=!getToken()||!getCode();listeningSettingsDraw(m.settings);}
  if(action==='export'){
    if(!listeningExport||listeningExport.sock!==sock||listeningExport.generation!==generation)return;listeningExport.rows.push(...(m.rows||[]));
    if(m.next&&listeningExport.rows.length<100000){const job=listeningExport;setTimeout(()=>{if(listeningExport!==job)return;if(!listeningSession(job.sock,job.generation)||!listeningRequest('export',{...job.range,cursor:m.next}))listeningExport=null;},550);return;}
    if(m.next){listeningExport=null;$('listeningStatus').textContent='Export too large. Select a shorter date range.';return;}
    listeningDownload(listeningExport.rows,listeningExport.format);listeningExport=null;$('listeningStatus').textContent='Export ready.';return;
  }
  if(m.stats){listeningDraw(m.stats);$('listeningStatus').dataset.active=String(!!m.settings?.enabled);$('listeningPrivacyJump').hidden=!!m.settings?.enabled||$('listeningSettings').hidden;$('listeningStatus').textContent=m.settings?.enabled?'Tracking enabled · charts show the last 31 calendar days of your selected period (UTC)':'Tracking is off. Enable it to begin your listening history.';}
  else{$('listeningStatus').textContent=m.cleared?'History cleared.':'Settings saved.';setTimeout(()=>{if(listeningSession(sock,generation))listeningRefresh();},550);}
}
$('dashListening').onclick=openListening;$('libListening').onclick=openListening;
$('listeningClose').onclick=()=>$('listeningDlg').close();$('listeningRefreshBtn').onclick=listeningRefresh;$('listeningPrivacyJump').onclick=()=>{$('listeningSettings').open=true;$('listeningSettings').scrollIntoView({block:'start'});};
$('listeningDlg').addEventListener('close',()=>{if(!$('listeningDlg').open)listeningInvalidate();});
$('listeningPeriods').onclick=e=>{const b=e.target.closest('[data-period]');if(!b||listeningPending||listeningExport)return;listeningPeriod=b.dataset.period;$('listeningDates').hidden=listeningPeriod!=='custom';for(const x of $('listeningPeriods').querySelectorAll('button'))x.setAttribute('aria-pressed',String(x===b));if(listeningPeriod!=='custom')listeningRefresh();};
$('listeningApplyDates').onclick=()=>{const r=listeningRange();if(!r.from||!r.to||r.from>r.to){$('listeningStatus').textContent='Choose a valid date range.';return;}listeningRefresh();};
$('listeningSave').onclick=()=>!$('listeningSettings').hidden&&listeningRequest('configure',{settings:{enabled:$('listeningEnabled').checked,includeYoutube:$('listeningYoutube').checked,allowPaired:$('listeningPaired').checked,retentionDays:Number($('listeningRetention').value)}});
$('listeningClear').onclick=()=>{if(confirm(phoneT('Permanently delete all listening history for this room?')))listeningRequest('clear',{confirm:true});};
for(const [id,format] of [['listeningCsv','csv'],['listeningJson','json']])$(id).onclick=()=>{if(listeningPending||listeningExport)return;listeningExport={format,range:listeningRange(),rows:[],sock:ws,generation:listeningGeneration};if(!listeningRequest('export',listeningExport.range))listeningExport=null;};

