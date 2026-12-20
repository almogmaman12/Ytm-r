'use strict';

const DAY = 86400000;
const DATE = /(?<![\p{N}])(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})(?![\p{N}])/gu;
const TIME = /(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:[-–—−]|עד|to)\s*([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)/giu;
const clean = (value) => String(value ?? '').normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u0591-\u05c7]/gu, '').trim();
const words = (value) => clean(value).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const includesWords = (haystack, needle) => needle.length > 0 && haystack.some((_, i) => needle.every((x, j) => haystack[i + j] === x));
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const dateMs = (s) => Date.parse(s + 'T00:00:00Z');
const add = (s, n) => iso(dateMs(s) + n * DAY);
function dates(s) {
  return [...s.matchAll(DATE)].map(([v]) => {
    const p = v.split(/[./-]/).map(Number);
    const [y, m, d] = v.slice(0, 4).length === 4 && /^\d{4}-/.test(v) ? p : [p[2], p[1], p[0]];
    const stamp = new Date(Date.UTC(y, m - 1, d));
    return stamp.getUTCFullYear() === y && stamp.getUTCMonth() === m - 1 &&
      stamp.getUTCDate() === d ? iso(stamp) : null;
  }).filter(Boolean);
}
const hhmm = (h, m) => h.padStart(2, '0') + ':' + m;
const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const times = (s) => [...s.matchAll(TIME)].map(([, a, b, c, d]) => [hhmm(a, b), hhmm(c, d)]);
const uniq = (values) => [...new Set(values)];
const only = (values) => { const u = uniq(values); return u.length === 1 ? u[0] : null; };
const dayNames = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];
const enDays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const weekStart = (s) => add(s, -new Date(dateMs(s)).getUTCDay());
const weekKey = (s) => { const w = weekStart(s); return w + '/' + add(w, 6); };
const key = (x) => JSON.stringify([x.date,x.start,x.end,x.role]);
const hours = (mins) => Number((mins / 60).toFixed(4));
function dateInZone(timezone) {
  const parts = new Intl.DateTimeFormat('en', {timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  return ['year','month','day'].map(k => parts.find(p => p.type === k).value).join('-');
}
function roleLookup(aliases) {
  const defaults = Object.assign(Object.create(null), { 'קבלה':['קבלה','reception'], 'טכנאי':['טכנאי','טכנאים','technician','technicians'] });
  for (const [role, values] of Object.entries(aliases || {})) {
    if (Array.isArray(values)) defaults[role] = uniq([...(defaults[role] || []), ...values]);
  }
  return (text) => Object.entries(defaults).filter(([role, a]) =>
    [role, ...a].some(x => includesWords(words(text), words(x)))).map(([role]) => role);
}
function grid(rows) {
  const map = [], origins = [];
  for (let y=0; y<Math.min(512, rows.length); y++) {
    map[y] ??= [];
    let x = 0;
    for (const value of (Array.isArray(rows[y]) ? rows[y] : []).slice(0, 128)) {
      while (map[y][x]) x++;
      if (x >= 128) break;
      const cell = typeof value === 'string' ? {text:value} : value || {};
      const cols = Math.max(1, Math.min(128, Math.trunc(Number(cell.colSpan ?? cell.span)||1)));
      const span = Math.max(1, Math.min(512-y, Math.trunc(Number(cell.rowSpan)||1)));
      if (Number.isInteger(cell.col) && cell.col >= 0 && cell.col < 128) x=cell.col;
      if (cell.merge === 'continue') {
        const previous=map[y-1]?.[x];
        if (previous && (previous.merge==='restart'||previous.y<y-1)) {
          for (let k=x;k<Math.min(x+cols,128);k++) map[y][k] = previous;
        }
        x+=cols;
        continue;
      }
      const node = {text: clean(cell.text).slice(0, 8192), x, y, cols, merge:cell.merge};
      origins.push(node);
      for(let j=y;j<y+span;j++){
        map[j] ??= [];
        for(let k=x;k<Math.min(x+cols,128);k++) map[j][k] ??= node;
      }
      x += cols;
    }
  }
  return {map, origins};
}
function parseWorkSchedule(document, options = {}) {
  const name = clean(options.employeeName).slice(0, 128);
  const timezone = options.timezone || 'Asia/Jerusalem';
  let referenceDate = options.referenceDate || dateInZone(timezone);
  if (!/^\d{4}-\d\d-\d\d$/.test(referenceDate) || !Number.isFinite(dateMs(referenceDate))) referenceDate = dateInZone(timezone);
  const warnings = new Set(), found = new Map(), weekSet = new Set(), who = words(name);
  const roles = roleLookup(options.roleAliases);
  const tables = Array.isArray(document) ? document : document?.tables || [];
  if (!who.length) warnings.add('employee_not_configured');
  if (!tables.length) warnings.add('no_tables');
  if (tables.length > 64) warnings.add('table_limit');
  for (const table of tables.slice(0, 64)) {
    const rows = (Array.isArray(table) ? table : table?.rows || []).map(row=>Array.isArray(row)?row:row?.cells||[]);
    if (rows.length > 512 || rows.some(row => row.length > 128)) warnings.add('table_limit');
    const {map,origins} = grid(rows);
    // A single explicit week range in the document can resolve abbreviated column headings.
    // Several ranges cannot safely be associated with a particular table without headings.
    const anchors=Array.isArray(document?.paragraphs)?document.paragraphs.slice(0,256).map(clean).filter(t=>{
      const d=dates(t);return d.length===2&&dateMs(d[1])-dateMs(d[0])===6*DAY;
    }):[];
    const context=clean(table?.context || only(anchors) || '').slice(0,8192);
    const contextDates = uniq(dates(context));
    const range = contextDates.length === 2 && dateMs(contextDates[1]) - dateMs(contextDates[0]) === 6*DAY ? contextDates[0] : null;
    const foundWeek = [...contextDates, ...origins.flatMap(x => dates(x.text))];
    for (const d of foundWeek) weekSet.add(weekKey(d));
    for (const cell of origins) {
      if (!includesWords(words(cell.text), who)) continue;
      const peers = [...new Set(map[cell.y])].filter(x => x && x !== cell);
      const above = [];
      for (let y=cell.y-1;y>=0;y--) {
        for(let x=cell.x;x<cell.x+cell.cols;x++) {
          const v = map[y]?.[x];
          if (v && !above.includes(v) && v !== cell) above.push(v);
        }
      }
      const near = (getter) => {
        for (let i=0;i<above.length;) {
          const y=above[i].y, layer=[];
          while (i<above.length && above[i].y===y) layer.push(...getter(above[i++].text));
          if (layer.length) return layer;
        }
        return [];
      };
      const dateLabels = (s) => {
        const ds=dates(s);
        if (ds.length || !range) return ds;
        const short = [...s.matchAll(/(?<![\d.:/-])(\d{1,2})[./](\d{1,2})(?![\d.:/-])/g)];
        if(short.length){
          const matches=Array.from({length:7},(_,i)=>add(range,i));
          return uniq(short.flatMap(([,d,m])=>matches.filter(day=>Number(day.slice(5,7))===Number(m)&&Number(day.slice(8))===Number(d))));
        }
        const w=words(s);
        return dayNames.flatMap((x,i) => includesWords(w,words(x)) || includesWords(w,words(enDays[i])) ?
          [add(range,(i-new Date(dateMs(range)).getUTCDay()+7)%7)] : []);
      };
      const rowDates=peers.flatMap(x=>dateLabels(x.text)), colDates=near(dateLabels);
      const date=only(dateLabels(cell.text)) || only(rowDates.length ? rowDates : colDates) ||
        (rowDates.length || colDates.length ? null : only(contextDates));
      const otherRoles = peers.flatMap(x=>roles(x.text));
      const role=only(roles(cell.text)) || only(otherRoles.length ? otherRoles : near(roles)) ||
        (otherRoles.length || near(roles).length ? null : only(roles(context)));
      const ownRanges = times(cell.text), rowRanges=peers.flatMap(x=>times(x.text));
      const pairs = ownRanges.length ? ownRanges : rowRanges.length ? rowRanges : near(times);
      const distinct = uniq(pairs.map(x=>JSON.stringify(x))).map(x=>JSON.parse(x));
      // An employee occurrence cannot safely claim time ranges attached to other names.
      const nonScheduleWords = words(cell.text.replace(TIME,'')).filter(x => /\p{L}/u.test(x));
      const extraWords = nonScheduleWords.filter(x=>!who.includes(x) && !roles(x).length && !dayNames.includes(x) && !enDays.some(d=>d.toLowerCase()===x));
      if (!date) warnings.add('ambiguous_or_missing_date');
      if (!role) warnings.add('ambiguous_or_missing_role');
      if (!pairs.length) warnings.add('ambiguous_or_missing_time');
      if (distinct.length > 1 && (extraWords.length || !ownRanges.length) ||
          ownRanges.length && extraWords.length ||
          !ownRanges.length && peers.some(x=>times(x.text).length && words(x.text.replace(TIME,'')).some(w=>/\p{L}/u.test(w) && !roles(w).length))) {
        warnings.add('ambiguous_employee_time_assignment');
        continue;
      }
      if (!date || !role || !pairs.length) continue;
      weekSet.add(weekKey(date));
      for (const [start,end] of distinct) {
        const m = minutes(end)-minutes(start);
        if (!m) {warnings.add('ambiguous_shift_duration');continue;}
        const durationMinutes=m<0?m+1440:m;
        const shift={date,day:dayNames[new Date(dateMs(date)).getUTCDay()],start,end,endDate:m<0?add(date,1):date,role,durationMinutes};
        found.set(key(shift),shift);
      }
    }
  }
  const all=[...found.values()].sort((a,b)=>key(a).localeCompare(key(b)));
  const weeks=[...weekSet].sort().map(week=>{
    const shifts=all.filter(x=>weekKey(x.date)===week);
    return {week,shifts,totalHours:hours(shifts.reduce((sum,x)=>sum+x.durationMinutes,0))};
  });
  const months=Object.entries(all.reduce((acc,x)=>{
    const month=x.date.slice(0,7);acc[month]=(acc[month]||0)+x.durationMinutes;return acc;
  },{})).map(([month,m])=>({month,totalHours:hours(m)}));
  const current=weeks.find(x=>x.week===weekKey(referenceDate));
  const {week,shifts,totalHours}=current || {week:weekKey(referenceDate),shifts:[],totalHours:0};
  if (!current && weeks.length) warnings.add('reference_week_not_found');
  return {name,timezone,week,shifts,totalHours,weeks,months,warnings:[...warnings]};
}
function diffWorkSchedules(previous, current) {
  const flatten=s=>Array.isArray(s?.weeks)&&s.weeks.length?s.weeks.flatMap(x=>x.shifts||[]):s?.shifts||[];
  const before=new Map(flatten(previous).map(x=>[key(x),x]));
  const after=new Map(flatten(current).map(x=>[key(x),x]));
  const removed=[...before].filter(([k])=>!after.has(k)).map(([,v])=>v);
  const added=[...after].filter(([k])=>!before.has(k)).map(([,v])=>v);
  const changed=[];
  for(let i=removed.length-1;i>=0;i--){
    const a=removed[i];
    const score=(x,y)=>x.date!==y.date?0:(x.start===y.start?4:0)+(x.end===y.end?2:0)+(x.role===y.role?1:0);
    const best=Math.max(0,...added.map(b=>score(a,b)));
    const candidates=added.filter(b=>best>0&&score(a,b)===best);
    if(candidates.length!==1)continue;
    const b=candidates[0];
    const reverse=Math.max(...removed.map(x=>score(x,b)));
    if(reverse!==best||removed.filter(x=>score(x,b)===reverse).length!==1)continue;
    changed.unshift({before:a,after:b});
    removed.splice(i,1);added.splice(added.indexOf(b),1);
  }
  return {added,removed,changed};
}
function formatScheduleText(s) {
  return s.shifts.map(x=>[s.name,x.date.split('-').reverse().join('/'),x.start+'–'+x.end,x.role].join(' | ')).join('\n');
}
function formatScheduleIcs(s) {
  const tz=String(s.timezone||'Asia/Jerusalem').replace(/[^\w/+_-]/g,'');
  const escape=v=>String(v).replace(/[\\;,]/g,'\\$&').replace(/[\r\n]+/g,' ');
  const timestamp=(date,time)=>date.replace(/-/g,'')+'T'+time.replace(':','')+'00';
  const stamp=new Date(s.syncedAt || 0).toISOString().replace(/[-:]/g,'').split('.')[0]+'Z';
  const {createHash}=require('node:crypto');
  const shifts=s.weeks?.flatMap(x=>x.shifts)||s.shifts;
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//YTM Remote//Smart Work Schedule//EN','CALSCALE:GREGORIAN',
    ...shifts.flatMap(x=>['BEGIN:VEVENT','UID:'+createHash('sha256').update(key(x)).digest('hex')+'@ytm-remote','DTSTAMP:'+stamp,
      'DTSTART;TZID='+tz+':'+timestamp(x.date,x.start),'DTEND;TZID='+tz+':'+timestamp(x.endDate||x.date,x.end),'SUMMARY:'+escape(x.role),'END:VEVENT']),
    'END:VCALENDAR',''].join('\r\n');
}
module.exports={parseWorkSchedule,diffWorkSchedules,formatScheduleText,formatScheduleIcs};
