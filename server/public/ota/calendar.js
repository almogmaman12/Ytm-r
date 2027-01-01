// ytmr-payload
// Read only rendered Google Calendar event chips; no network access to Google, no OAuth.
(() => {
  if (location.hostname !== 'calendar.google.com') return;
  if (globalThis.__YTMR_CALENDAR_STOP__) globalThis.__YTMR_CALENDAR_STOP__();
  let stopped = false, debounce, interval;
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  function dateOf(node) {
    let n=node.closest('[data-datekey],[data-date]');
    if(!n){
      // Agenda groups can have a separate date header. Search preceding siblings
      // before ascending; never scan an entire calendar container for a date.
      for(let p=node,depth=0;p&&depth<4&&!n;p=p.parentElement,depth++){
        if(depth>0&&p.querySelectorAll){const candidates=p.querySelectorAll('[data-datekey],[data-date]');if(candidates.length===1)n=candidates[0];}
        for(let q=p.previousElementSibling,i=0;q&&!n&&i<20;q=q.previousElementSibling,i++){
          if(q.matches?.('[data-datekey],[data-date]'))n=q;
          else {const a=q.querySelectorAll?.('[data-datekey],[data-date]');if(a?.length===1)n=a[0];}
        }
      }
    }
    if(!n)return '';
    let y, m, d;
    const key = n.getAttribute('data-datekey');
    const raw = n.getAttribute('data-date');
    if (raw && /^\d{8}$/.test(raw)) { y = +raw.slice(0,4); m = +raw.slice(4,6); d = +raw.slice(6); }
    else if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) { [y,m,d] = raw.split('-').map(Number); }
    else if (key && /^-?\d+$/.test(key)) { const k = Number(key); y = 1970 + (k >> 9); m = (k >> 5) & 15; d = k & 31; }
    else return '';
    const check = new Date(y,m-1,d);
    if (check.getFullYear() !== y || check.getMonth() !== m-1 || check.getDate() !== d) return '';
    return [y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
  }
  // Only unambiguous clocks: 9:30 AM, 14:30, 9 AM. Do not invent an hour from a title.
  function readClock(value) {
    const text = clean(value).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
    // For a displayed range, use its first clock only when it is independently unambiguous.
    const first = text.split(/\s*(?:[\u2013\u2014-]|\bto\b|עד)\s*/i)[0];
    const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(first);
    if (first !== text && !match?.[3] && /\b(am|pm)\b/i.test(text)) return null;
    if (!match || (!match[2] && !match[3])) return null;
    let hour = +match[1], minute = +(match[2] || 0);
    if (minute > 59) return null;
    if (match[3]) { if (hour < 1 || hour > 12) return null; hour = hour % 12 + (/pm/i.test(match[3]) ? 12 : 0); }
    else if (hour > 23) return null;
    return { hour, minute };
  }
  function readEnd(value) {
    const v=clean(value).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
    const parts=v.split(/\s*(?:[\u2013\u2014-]|\bto\b|עד)\s*/i);
    return parts.length===2&&readClock(parts[0])&&readClock(parts[1])&&readClock(v)?readClock(parts[1]):null;
  }
  function grab() {
    const grid = document.querySelector('[role="main"]') || document.querySelector('main');
    if (!grid || !/\/(week|day|month|customday|schedule|agenda)(\/|$)/.test(location.pathname))
      return { status: 'unsupported', items: [] };
    const chips = Array.from(grid.querySelectorAll('[data-eventid]'));
    const items = [], seen = new Set(), days=new Set();
    const agenda=/\/(agenda|schedule)(\/|$)/.test(location.pathname);
    for (const chip of chips) {
      if (chip.getAttribute('aria-hidden') === 'true' || !chip.getClientRects().length) continue;
      if (chip.parentElement?.closest('[data-eventid]')) continue;
      const date = dateOf(chip);
      if (!date) continue;
      let lines=(chip.innerText||'').split(/\n+/).map(clean).filter(Boolean);
      if(agenda&&lines.length===1){
        const raw=lines[0].replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
        const range='\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?\\s*(?:[–—-]|\\bto\\b|עד)\\s*\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?';
        const first=new RegExp('^('+range+')\\s+(.+)$','i').exec(raw),last=new RegExp('^(.+?)\\s+('+range+')$','i').exec(raw);
        if(first)lines=[first[1],first[2]];else if(last)lines=[last[2],last[1]];
      }
      const timeNode = chip.querySelector('time,[data-event-time]');
      const candidate = clean(timeNode?.innerText || timeNode?.textContent || '');
      const allDay=/^(all day|all-day|כל היום)$/i.test(candidate||lines[0]||'');
      const timeText=readClock(candidate)?candidate:(lines.find(x=>readClock(x))||'');
      const clock=readClock(timeText);
      // The accessibility label sometimes includes the full range even if the chip shows only a start.
      const aria=clean(chip.getAttribute('aria-label')).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
      const range=aria.match(/(?:\d{1,2}:\d{2}(?:\s*(?:am|pm))?|\d{1,2}\s*(?:am|pm))\s*(?:[–—-]|\bto\b|עד)\s*(?:\d{1,2}:\d{2}(?:\s*(?:am|pm))?|\d{1,2}\s*(?:am|pm))/i)?.[0]||'';
      const endClock=readEnd(timeText)||((!clock|| (readClock(range)?.hour===clock.hour&&readClock(range)?.minute===clock.minute))?readEnd(range):null);
      const explicitTitle = clean(chip.querySelector('[data-event-title]')?.textContent);
      const title = explicitTitle || ((clock && readClock(lines[0]) || allDay) && lines.length > 1 ? lines.slice(1).join(' ') : lines.join(' '));
      if (!title) continue;
      const [y,m,d] = date.split('-').map(Number);
      // The Calendar display timezone must match the PC timezone for inferred clock times.
      let start = null;
      const dt = timeNode?.getAttribute('datetime');
      if (dt && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(dt) && Number.isFinite(Date.parse(dt))) start = Date.parse(dt);
      else if (clock) start = new Date(y,m-1,d,clock.hour,clock.minute).getTime();
      else if (readClock(range)) { const a=readClock(range);start=new Date(y,m-1,d,a.hour,a.minute).getTime(); }
      let end=null;
      if(Number.isFinite(start)&&endClock){const d2=new Date(start);d2.setHours(endClock.hour,endClock.minute,0,0);if(+d2<start)d2.setDate(d2.getDate()+1);if(+d2>start)end=+d2;}
      const endNode=chip.querySelector('[data-event-end],time[data-end],time[data-role="end"]');
      const endDt=endNode?.getAttribute('datetime');
      if(endDt&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(endDt)&&Number.isFinite(start)&&Date.parse(endDt)>start)end=Date.parse(endDt);
      const id = date + '|' + (chip.getAttribute('data-eventid') || '') + '|' + title + '|' + start;
      if (seen.has(id)) continue; seen.add(id);
      days.add(date);
      items.push({ title: title.slice(0,160), date, start, end, time: timeText||range, allDay });
      if (items.length >= 80) break;
    }
    // A changed layout must not silently report an empty calendar.
    if (chips.length && !items.length) return { status: 'unsupported', items: [] };
    if (!chips.length && !grid.querySelector('[data-datekey],[data-date]')) return { status: 'unsupported', items: [] };
    items.sort((a,b) => a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0));
    if(!agenda)for(const cell of grid.querySelectorAll('[data-datekey],[data-date]')){const d=dateOf(cell);if(d)days.add(d);}
    return {status:'ok',items,days:[...days].slice(0,62)};
  }
  // Coalesce one mutation-only duplicate in a hidden tab after a successful
  // local grab. Never suppress periodic scans or empty-view confirmation.
  let lastGrab=null,pendingGrabs=0,activeScans=0,latestScan=null;
  async function scan(mutation=false) {
    if (stopped) return;
    const token={},exclusiveScan=activeScans===0;latestScan=token;activeScans++;
    try {
      const allowed = await chrome.runtime.sendMessage({ type: 'calendar-check' });
      if (stopped || !allowed?.ok) {lastGrab=null;return;}
      const data=grab();
      let wire=null;try{if(data.status==='ok'&&data.items.length>0)wire=JSON.stringify(data);}catch{}
      const at=globalThis.performance?.now?.();
      if(mutation===true&&document.hidden===true&&exclusiveScan&&activeScans===1&&latestScan===token&&pendingGrabs===0&&wire!==null&&lastGrab&&!lastGrab.skipped&&lastGrab.wire===wire&&
        Number.isFinite(at)&&at>=lastGrab.at&&at-lastGrab.at<10000){lastGrab.skipped=true;return;}
      lastGrab=null;const alone=pendingGrabs===0;pendingGrabs++;
      try{
        const ack=await chrome.runtime.sendMessage({type:'calendar-grab',...data});
        const confirmedAt=globalThis.performance?.now?.();
        if(!stopped&&ack?.ok===true&&exclusiveScan&&activeScans===1&&alone&&pendingGrabs===1&&latestScan===token&&wire!==null&&Number.isFinite(confirmedAt))lastGrab={wire,at:confirmedAt,skipped:false};
      }finally{pendingGrabs--;}
    } catch {lastGrab=null;}finally{activeScans--;}
  }
  const observer = new MutationObserver(() => { clearTimeout(debounce); debounce = setTimeout(()=>scan(true), 1200); });
  observer.observe(document.documentElement, { childList:true, subtree:true, characterData:true });
  interval = setInterval(scan, 30000);
  globalThis.__YTMR_CALENDAR_STOP__ = () => { stopped = true; observer.disconnect(); clearInterval(interval); clearTimeout(debounce); };
  setTimeout(scan, 2000);
})();
