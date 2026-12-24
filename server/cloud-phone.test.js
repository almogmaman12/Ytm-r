'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readPhoneShell } = require('./phone-shell');

const shell = readPhoneShell();
assert.match(shell, /data-system-owner-group><h3>Database & troubleshooting<\/h3>.*?data-system-tab="cloud"/s);
assert.match(shell, /m\.type\.startsWith\('ops_'\)\)opsReceive\(m\)/);

function scriptSection(from, to) {
  const start = shell.indexOf(from);
  const end = shell.indexOf(to, start);
  assert(start >= 0 && end > start, from);
  return shell.slice(start, end);
}

class Element {
  children = [];
  content = '';
  disabled = false;
  attrs = {};
  style = { setProperty() {} };

  constructor(tag) { this.tag = tag; }

  setAttribute(name, value) { this.attrs[name] = value; }

  get textContent() {
    return this.content + this.children.map(child => child.textContent).join(' ');
  }

  set textContent(value) {
    this.content = value;
    this.children = [];
  }

  append(...children) {
    this.children.push(...children);
  }
}

const nodes = new Map();
function element(id) {
  if (!nodes.has(id)) nodes.set(id, new Element());
  return nodes.get(id);
}

const sent = [];
let ownerCode = '';
let nextRequest = 0;
const menuEntry = element('cloudMenuEntry');
menuEntry.dataset = { systemTab: 'cloud' };
const context = vm.createContext({
  $: element,
  document: {
    querySelectorAll: selector => selector === '[data-system-tab]' ? [menuEntry] : [],
    createElement: tag => new Element(tag)
  },
  getToken: () => 'test-room',
  getCode: () => ownerCode,
  localStorage: { getItem: () => 'en' },
  dateTime: value => String(value),
  rawCmd: (cmd, value) => { sent.push({ cmd, value }); return true; },
  reqId: () => String(++nextRequest),
  setTimeout: () => 1,
  clearTimeout: () => {},
  settingsBody: {},
  buzz: () => {}
});
const viewScripts=[
  'let systemId="",systemTab="",systemTimer,settingsSystemScroll,opsData,opsSearch,opsSeverity,opsReport,opsPendingAction,opsLive;',
  scriptSection('const systemTitles=', 'function nativeAction('),
  scriptSection('function opsMetric(', 'function opsEvents('),
  scriptSection('function opsDraw(){', "setInterval(()=>{if(systemTab==='")
].join('\n');
const localization=scriptSection('const phoneLocale=', 'document.documentElement.lang=phoneLocale');
vm.runInContext(localization+viewScripts, context);

menuEntry.onclick();
assert.equal(sent.length, 0, 'Paired phones cannot open owner Cloud Manager');
ownerCode = 'owner-code';
menuEntry.onclick();
assert.equal(sent[0].cmd, 'ops_cloud');
assert.equal(sent[0].value.action, undefined);
const now = Date.now();
const report = {
  primary: 'Supabase',
  checkedAt: now,
  providers: [
    {
      name: 'Neon', role: 'Standby', status: 'connected', limit: 100, used: 91, forecast: 145, latency: 32, pressure: 'critical',
      diagnostic: 'partial', computeState: 'idle', lastIdleAt: now-60000, providerPressure: 'normal',
      lastSuccessAt: now-60000, nextRefreshAt: now+60000, exhaustAt: now+10000,
      history: [{at:now-10000,value:52},{at:now,value:91}],
      metrics: [
        {key:'compute',unit:'CUh',limit:100,used:5.2,source:'estimate',period:'month',at:now},
        {key:'storage',unit:'MB',limit:500,used:null,source:'reference'}
      ]
    },
    {name:'Supabase',status:'connected',metrics:[{key:'storage',unit:'MB',limit:500,used:4.1,source:'measured',at:now}]},
    {name:'Cloudflare KV',status:'unavailable',diagnostic:'rate_limited',metrics:[
      {key:'reads',unit:'requests',limit:100000,used:10000,period:'day',source:'provider',scope:'account',resetAt:now+300000},
      {key:'lists',unit:'requests',limit:1000,used:10,period:'day',source:'provider',scope:'account'}
    ]},
    {name:'Upstash',status:'connected',metrics:[
      {key:'commands',unit:'commands',limit:500000,limitSource:'provider',used:50000,period:'month',source:'provider',scope:'database'}
    ]}
  ],
  replication: {
    state: 'ready', ready: true, source: 'Supabase', target: 'Neon', epoch: 2, cursor: '9007199254740993',
    tables: ['ytmr_devices_v1', 'ytmr_phone_layout_v1'], verifiedAt: now, lagMs: 1
  },
  hits: 3, misses: 2, readRecoveries: 1, pending: 0, backupAt: now, backupStatus: 'verified',
  history: [{ at: now, kind: 'failover', from: 'Neon', to: 'Supabase', reason: 'quota_pressure' }],
  backups: [{at:now,status:'verified',target:'Supabase'}],
  recoveries: [{at:now,kind:'sync_recovered',provider:'Supabase'}],
  notifications: {quota:false,provider:true,sync:true,routing:true,backup:true}
};
const results = element('systemResults');
const refresh = element('systemRefresh');
function receive(data, request = sent.at(-1).value.request) {
  context.opsReceive({ type: 'ops_cloud', request, data });
}
receive(report, 'stale-id');
assert.equal(results.textContent, '');
ownerCode = '';
receive(report);
assert.equal(results.textContent, '', 'A response cannot repopulate Cloud Manager after owner access is cleared');
ownerCode = 'owner-code';
receive(report);
assert.match(results.textContent, /Primary database Supabase.*Failover ready.*Replication lag 1 ms.*Tables in scope 2/);
assert.match(results.textContent, /Failover readiness Ready.*Replication epoch 2.*Replication cursor 9007199254740993/);
assert.match(results.textContent, /Latency 32 ms.*Requests today \(UTC\) 91 \/ 100.*Projected requests today 145.*Budget pressure Critical/);
assert.match(results.textContent, /Failover Neon → Supabase · Quota pressure/);
assert.match(results.textContent, /Partial.*Compute state Idle.*Last observed idle.*Provider quota pressure Normal.*Last successful usage refresh.*Next usage check/);
assert.match(results.textContent, /Estimated consumption.*activity observed since relay start.*5\.2 CUh.*100 CUh/);
assert.match(results.textContent, /Measured resource usage.*4\.1 MB.*Provider-reported usage.*10,000 requests/);
assert.match(results.textContent, /Rate limited.*Account scope.*Free tier reference used 10%.*Remaining to free tier reference 90,000 requests.*Quota reset .*in 5 min\..*Lists/);
assert.match(results.textContent, /Provider quota limit 500,000 commands.*Provider quota used 10%.*Remaining allowance 450,000 commands.*Quota reset Reset time unavailable/);
assert.equal((results.textContent.match(/Quota reset/g)||[]).length,2);
assert.match(results.textContent, /Estimated exhaustion.*Relay request history.*Backup history.*Verified Supabase.*Read recoveries 1.*Recovery history.*Sync recovered Supabase/);

function descendants(node) {
  return node.children.flatMap(child => [child,...descendants(child)]);
}
const button=text=>descendants(results).find(child=>child.tag==='button'&&child.textContent===text);
assert(descendants(results).some(child=>child.tag==='meter'&&child.value===91&&child.max===100));
assert(descendants(results).some(child=>child.className==='cloud-chart-bars'&&child.children.length===2));
const neonCard=descendants(results).find(child=>child.tag==='details'&&child.textContent.startsWith('Neon'));
assert.equal(neonCard.open,false);
neonCard.open=true;
neonCard.ontoggle();

const quota=descendants(results).find(child=>child.tag==='label'&&child.textContent.startsWith('Quota warnings')).children[1];
assert.equal(quota.checked,false);
quota.checked=true;quota.onchange();
assert.equal(quota.checked,false,'The setting stays confirmed by the server while saving');
assert.equal(sent.at(-1).value.action,'preferences');
assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).value.preferences)),{quota:true});
receive({...report,notifications:{...report.notifications,quota:true}});
assert.equal(descendants(results).find(child=>child.tag==='input').checked,true);
assert.equal(descendants(results).find(child=>child.tag==='details'&&child.textContent.startsWith('Neon')).open,true);

for (const [text, action] of [['Sync now', 'sync'], ['Verify replicas', 'verify'], ['Run backup', 'backup']]) {
  const oldRequest = sent.at(-1).value.request;
  button(text).onclick();
  assert.equal(sent.at(-1).value.action, action);
  assert.notEqual(sent.at(-1).value.request, oldRequest);
  assert.equal(refresh.disabled, true);
  receive(report);
}
refresh.onclick();
assert.equal(sent.at(-1).value.action, undefined);
receive({
  ...report,
  nextCheck: now + 60000,
  backupStatus: 'running',
  replication: { state: 'syncing', ready: false, reason: 'write_pending' },
  history: []
});
assert.match(results.textContent, /Not ready.*Write pending/);
assert.match(results.textContent, /Next replica check available/);
assert.equal(button('Sync now').disabled, true);
assert.equal(button('Run backup').disabled, true);
assert.equal(button('Verify replicas'), undefined);
assert.match(results.textContent, /No routing events recorded\./);
refresh.onclick();
context.opsReceive({ type: 'ops_cloud', request: sent.at(-1).value.request, error: 'Cloud unavailable' });
assert.equal(element('systemStatus').textContent, 'Cloud unavailable');
assert.equal(refresh.disabled, false);
assert.match(results.textContent, /No routing events recorded\./,'A failed refresh retains the previous report');

const hebrewRoot=new Element('main');
const hebrewStatus=new Element('p');
const hebrew=vm.createContext({localStorage:{getItem:()=> 'he'},report,hebrewRoot,hebrewStatus,
  document:{createElement:tag=>new Element(tag)}});
vm.runInContext(localization+
  scriptSection('function sysEl(', 'function nativeAction(')+
  scriptSection('function opsButton(', 'function opsAction(')+
  scriptSection('const cloudOpenCards=', "setInterval(()=>{if(systemTab==='")+
  'cloudDraw(hebrewRoot,hebrewStatus,report);',hebrew);
assert.equal(hebrewRoot.children[0].dir,'rtl');
assert.match(hebrewRoot.textContent,/מוכן למעבר בעת תקלה.*מכסת בקשות בממסר.*היסטוריית גיבויים.*העדפות התראות/);
assert.match(hebrewRoot.textContent,/מצב המחשוב במצב המתנה.*עדכון שימוש מוצלח אחרון.*בדיקת השימוש הבאה/);
assert.match(hebrewRoot.textContent,/קצב הבקשות הוגבל.*שיעור השימוש ממכסת הייחוס 10%.*יתרה עד למכסת הייחוס 90,000 בקשות.*איפוס מכסה/);
assert.match(hebrewRoot.textContent,/מכסת הספק 500,000 פקודות.*יתרה זמינה 450,000 פקודות.*מועד האיפוס אינו זמין/);
assert(hebrewStatus.textContent.includes(new Intl.DateTimeFormat('he-IL',{dateStyle:'medium',timeStyle:'short'}).format(now)));
console.log('PASS: Cloud Manager access, replication, quota metrics, charts, histories, settings and Hebrew locale');
