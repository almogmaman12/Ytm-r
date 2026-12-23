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
    createElement: () => new Element()
  },
  getToken: () => 'test-room',
  getCode: () => ownerCode,
  phoneT: value => value,
  dateTime: value => String(value),
  rawCmd: (cmd, value) => { sent.push({ cmd, value }); return true; },
  reqId: () => String(++nextRequest),
  setTimeout: () => 1,
  clearTimeout: () => {},
  settingsBody: {},
  buzz: () => {}
});
vm.runInContext([
  'let systemId="",systemTab="",systemTimer,settingsSystemScroll,opsData,opsSearch,opsSeverity,opsReport,opsPendingAction,opsLive;',
  scriptSection('const systemTitles=', 'function nativeAction('),
  scriptSection('function opsMetric(', 'function opsEvents('),
  scriptSection('function opsDraw(){', "setInterval(()=>{if(systemTab==='")
].join('\n'), context);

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
  providers: [{ name: 'Neon', role: 'Standby', status: 'connected', limit: 100, used: 91, forecast: 145, latency: 32, pressure: 'critical' }],
  replication: {
    state: 'ready', ready: true, source: 'Supabase', target: 'Neon', epoch: 2, cursor: '9007199254740993',
    tables: ['ytmr_devices_v1', 'ytmr_phone_layout_v1'], verifiedAt: now, lagMs: 1
  },
  hits: 3, misses: 2, recoveries: 1, pending: 0, backupAt: now, backupStatus: 'verified',
  history: [{ at: now, kind: 'failover', from: 'Neon', to: 'Supabase', reason: 'quota_pressure' }]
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
assert.match(element('systemStatus').textContent, /Primary database · Supabase/);
assert.match(results.textContent, /Failover readiness Ready.*Replication lag 1 ms.*Replication epoch 2.*Replication cursor 9007199254740993.*Tables in scope 2/);
assert.match(results.textContent, /91 \/ 100 requests today.*Projected requests today · 145.*Budget pressure · Critical.*Latency · 32 ms/);
assert.match(results.textContent, /Failover.*Neon → Supabase.*Quota pressure/);

function button(text) {
  return results.children.flatMap(child => child.children).find(child => child.textContent === text);
}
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
console.log('PASS: Cloud Manager access, active routing, replication, budgets, cloud actions and request handling');
