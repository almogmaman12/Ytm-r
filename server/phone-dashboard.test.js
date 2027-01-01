'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=require('./phone-shell').readPhoneShell();
const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
assert(scripts.length>0);for(const [,script] of scripts)new vm.Script(script);
const source=html.slice(html.indexOf('const DASH_CARDS='),html.indexOf('let dashboardPrefs;'));
const sandbox={};vm.createContext(sandbox);vm.runInContext(source+';this.normalize=dashboardNormalize;this.defaults=dashboardDefaults;',sandbox);
const normalize=v=>JSON.parse(JSON.stringify(sandbox.normalize(v)));
const d=normalize(null);assert.equal(d.landing,'playing');assert.equal(d.cards.length,5);assert.equal(d.nav.length,6);
const bad=normalize({landing:'pc',density:'bad',cards:[{id:'music',show:false,wide:false},{id:'music'},{id:'fake'}],actions:['toggle','toggle','fake','__proto__'],nav:[{id:'pc',show:false},{id:'dashboard',show:false},{id:'playing',show:false}]});
assert.equal(bad.landing,'playing');assert.equal(bad.density,'normal');assert.equal(bad.cards.length,5);assert.equal(bad.cards[0].show,false);assert.equal(bad.cards[0].wide,false);assert.deepEqual(bad.actions,['toggle']);assert.equal(bad.nav[0].show,false);assert.equal(bad.nav[1].show,true);assert.equal(bad.nav[2].show,true);
assert.deepEqual(normalize(bad),bad);assert.equal(normalize({landing:'dashboard',density:'compact'}).landing,'dashboard');assert.deepEqual(normalize({actions:[]}).actions,[]);
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);for(const id of ['v-dashboard','dashCards','dashActions','dashboardEditor','dashSettingsLink','dashNavEditor','dashCardEditor','dashActionEditor'])assert.equal(ids.filter(x=>x===id).length,1,id);
assert(html.includes('if(!dashboardReceive(m)&&!calendarSyncReceive(m)'));assert(html.includes('r.id===\x27pc\x27&&!dashboardOwner()'));assert(html.includes('calendarOwnerToken===calendarIdentity()'));
console.log('PASS: dashboard layout normalization, migration, permission wiring and phone script syntax');

// Exercise the dashboard's actual view and click handlers with a small DOM fixture.
// Calendar provenance lives in calendar.js and has its own suite; the dashboard must
// honor that gate, never derive access from a cached event, and never fetch protected data.
function recoveryDashboard(){
  const src=fs.readFileSync(__dirname+'/phone/js/dashboard.js','utf8');
  const nodes=new Map(),element=()=>({hidden:false,disabled:false,textContent:'',title:'',dataset:{},style:{setProperty(){}},setAttribute(){},querySelector(){return element();},parentElement:{dataset:{}}});
  function $(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);}
  const calls=[],prompts=[],frames=[],timers=new Map();let timerSequence=0;for(const id of ['calendarBtn','recoveryCalendarBtn','siteBtn','settingsBtn'])$(id).click=()=>calls.push(id);
  const cards=new Map(['music','pc','chrome','calendar','health'].map(id=>[id,{b:element(),value:element(),detail:element(),visual:element()}]));
  const actions=new Map(['toggle','next','previous','site','calendar','sync','pc','health','settings'].map(id=>[id,element()]));
  const ctx=vm.createContext({$,cards,actions,localStorage:{getItem:()=>null},phoneLocale:'en',phonePaused:false,ws:{phoneAuthed:true,readyState:1,relayDegraded:true},
    token:'owner',code:'code',getToken:()=>ctx.token,getCode:()=>ctx.code,calendarAllowed:false,calendarOwnerToken:'owner',calendarIdentity:()=>ctx.token,
    calendarProtectedSnapshot:false,canDisplay:false,calendarCanDisplay:()=>ctx.canDisplay,calendarConnected:false,calendarData:{status:'cached',at:Date.now()},
    dashboardNative:{online:true,state:{at:Date.now(),chromeOpen:true,version:'old-version'}},dashboardSocket:null,dashboardNotice:'old-notice',last:null,lastAt:0,helperOn:true,
    phoneT:v=>v,cssUrl:v=>v,phoneRead:()=> '0',calToday:()=> 'unused',calItems(){throw Error('protected dashboard extracted private calendar content')},
    chooseUpcoming(){throw Error('protected dashboard extracted private calendar content')},cmd:id=>calls.push('cmd:'+id),calendarSyncStart:()=>calls.push('sync'),
    setView:id=>calls.push('view:'+id),phoneSettingsPage:id=>calls.push('settings:'+id),confirm:message=>{calls.push('confirm');prompts.push(message);return true},
    rawCmd:(c,v)=>{calls.push('raw:'+c);frames.push(JSON.parse(JSON.stringify(v)));return true},reqId:()=> 'request-1',clearTimeout(id){timers.delete(id)},setTimeout(fn,ms){timers.set(++timerSequence,{fn,ms});return timerSequence},dashboardSave(){calls.push('save-local')}});
  ctx.dashboardSocket=ctx.ws;$('app').dataset.pc='on';
  function fn(name,next){return src.slice(src.indexOf('function '+name+'('),src.indexOf(next,src.indexOf('function '+name+'(')));}
  const start=src.slice(src.indexOf('const DASH_CARDS='),src.indexOf('let dashboardPrefs;'));
  const gates=src.slice(src.indexOf('const dashboardOwner='),src.indexOf('function dashboardResetConnection'));
  vm.runInContext(start+'\nlet dashboardPrefs=dashboardDefaults();\nconst dashboardCardNodes=cards,dashboardActionNodes=actions;\n'+gates+fn('dashboardRun','const dashboardCardNodes=')+fn('dashboardDraw','function dashboardSave')+src.slice(src.indexOf('let dashboardCloudJob='),src.indexOf("$('dashCloudSave').onclick")),ctx);
  return {ctx,run:code=>vm.runInContext(code,ctx),$,cards,actions,calls,prompts,frames,timers};
}
{
  const {run,$,cards,actions,calls}=recoveryDashboard();
  $('calendarBtn').hidden=true;$('recoveryCalendarBtn').hidden=false;
  run('dashboardDraw();dashboardCloudUI();dashboardRun("calendar");dashboardRun("sync");dashboardRun("site");dashboardCloudRequest("save");dashboardCloudRequest("load");dashboardRun("toggle")');
  assert.deepEqual(calls,['recoveryCalendarBtn','cmd:toggle']);
  assert.equal(cards.get('calendar').value.textContent,'Google Calendar');assert.equal(cards.get('calendar').b.hidden,false);assert.equal(actions.get('calendar').disabled,false);
  assert.equal(actions.get('sync').disabled,true);assert.equal(actions.get('site').disabled,true);assert.equal($('dashCloudSave').disabled,true);assert.equal($('dashCloudLoad').disabled,true);
  assert.match($('dashSummary').textContent,/Protected recovery/);assert.match(cards.get('pc').detail.textContent,/unverified/);assert.equal(cards.get('chrome').value.textContent,'Unverified');assert.equal(cards.get('health').b.dataset.good,'false');
  assert.match($('dashCloudStatus').textContent,/Local customization still works/);
}
{
  const {ctx,run,$,cards,calls}=recoveryDashboard();
  ctx.calendarProtectedSnapshot=true;ctx.canDisplay=true;$('calendarBtn').hidden=false;$('recoveryCalendarBtn').hidden=false;
  run('dashboardDraw();dashboardRun("calendar")');assert.deepEqual(calls,['calendarBtn']);assert.equal(cards.get('calendar').value.textContent,'Saved calendar');assert.match(cards.get('calendar').detail.textContent,/Read-only/);
  ctx.canDisplay=false;run('dashboardDraw();dashboardRun("calendar")');assert.deepEqual(calls,['calendarBtn','recoveryCalendarBtn']);assert.equal(cards.get('calendar').value.textContent,'Google Calendar');
  ctx.code='';run('dashboardDraw();dashboardRun("calendar")');assert.deepEqual(calls,['calendarBtn','recoveryCalendarBtn']);assert.equal(cards.get('calendar').b.hidden,true);
}
{
  const {ctx,run,$,cards,actions}=recoveryDashboard();ctx.phoneLocale='he';$('calendarBtn').hidden=true;$('recoveryCalendarBtn').hidden=false;
  run('dashboardDraw();dashboardCloudUI()');assert.match($('dashSummary').textContent,/התאוששות מוגנת/);assert.match(cards.get('pc').detail.textContent,/לא ניתן לאימות/);assert.match($('dashCloudStatus').textContent,/ההתאמה המקומית/);
  ctx.ws.relayDegraded=false;ctx.dashboardNative=null;ctx.phoneLocale='en';run('dashboardDraw();dashboardCloudUI()');assert.equal($('dashCloudSave').disabled,false);assert.equal($('dashCloudLoad').disabled,false);assert.equal($('dashCloudStatus').textContent,'');assert.equal(actions.get('site').disabled,false);assert.equal(cards.get('calendar').b.hidden,true);
}
console.log('PASS: protected dashboard read-only calendar/Google fallback, explicit stale status, safe action gating, Hebrew and recovery');

{
  const {ctx,run,$,calls}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",outcome:"pending_confirmation"})');
  assert.match($('dashCloudStatus').textContent,/not confirmed/);
  assert.doesNotMatch($('dashCloudStatus').textContent,/Saved to cloud/);
  assert.equal(calls.filter(x=>x==='raw:phone_layout').length,1);assert(!calls.includes('save-local'));
}
{
  const {ctx,run,$,calls}=recoveryDashboard();ctx.ws.relayDegraded=false;ctx.phoneLocale='he';
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",outcome:"pending_confirmation"})');
  assert.match($('dashCloudStatus').textContent,/שמירת הענן לא אומתה/);assert(!calls.includes('save-local'));
}
{
  const {ctx,run,$}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardPrefs.density="compact";dashboardCloudReceive({request:"request-1",updated:Date.now()})');
  assert.match($('dashCloudStatus').textContent,/Earlier layout saved.*local layout changed/);
}
console.log('PASS: pending cloud save, locale, changed local layout and no synthetic retry');

for(const payload of ['{}','{updated:0}','{updated:Date.now(),outcome:"unknown"}']){
  const {ctx,run,$,calls}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",...'+payload+'})');
  assert.match($('dashCloudStatus').textContent,/not confirmed/);assert(!calls.includes('save-local'));
}

{
  const {ctx,run,$,calls,prompts,timers}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save")');const timeout=[...timers.values()][0].fn;timeout();
  assert.match($('dashCloudStatus').textContent,/Cloud save not confirmed/);
  ctx.ws=null;run('dashboardCloudReset(true)');assert.match($('dashCloudStatus').textContent,/earlier cloud save remains unconfirmed/i);
  ctx.ws={phoneAuthed:true,readyState:1,relayDegraded:false};
  ctx.confirm=text=>{prompts.push(text);return false;};run('dashboardCloudRequest("save")');
  assert.match(prompts.at(-1),/new replacement, not a retry/);assert.equal(calls.filter(c=>c==='raw:phone_layout').length,1);
  ctx.confirm=text=>{prompts.push(text);return true;};run('dashboardCloudRequest("load");dashboardCloudReceive({request:"request-1",layout:dashboardPrefs,updated:Date.now()})');
  assert.match($('dashCloudStatus').textContent,/Cloud layout loaded.*earlier cloud save remains unconfirmed/i);
  assert.equal(run('dashboardCloudHasUncertain()'),true);
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",updated:Date.now()})');
  assert.match($('dashCloudStatus').textContent,/Saved to cloud.*earlier cloud save remains unconfirmed/i);
  ctx.code='new-code';run('dashboardCloudUI()');assert.equal(run('dashboardCloudHasUncertain()'),false);assert.equal($('dashCloudStatus').textContent,'');
}
{
  const {ctx,run,$,calls}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save")');ctx.ws=null;run('dashboardCloudReset(true)');ctx.ws={phoneAuthed:true,readyState:1,relayDegraded:false};
  assert.match($('dashCloudStatus').textContent,/earlier cloud save remains unconfirmed/i);
  run('dashboardCloudReceive({request:"request-1",updated:Date.now()})');assert.match($('dashCloudStatus').textContent,/earlier cloud save remains unconfirmed/i);
  ctx.token='other-owner';run('dashboardCloudReset(true)');assert.equal(run('dashboardCloudHasUncertain()'),false);
  ctx.rawCmd=()=>false;run('dashboardCloudRequest("save")');assert.equal(run('dashboardCloudHasUncertain()'),false);
  assert.equal(calls.filter(c=>c==='raw:phone_layout').length,1);
}
{
  const {ctx,run,$,timers}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save")');ctx.code='replacement-code';[...timers.values()][0].fn();
  assert.equal(run('dashboardCloudHasUncertain()'),false);
  assert.equal($('dashCloudStatus').textContent,'','old timeout must not leak prior status into new credentials');
}
console.log('PASS: ambiguous save warning survives reconnect, blocks accidental repeats and is owner scoped, load does not prove outcome');

// No capability inference from old relay numeric versions. New saves use only
// explicitly observed exact bases, not hidden fetches or automatic retries.
{
  const {ctx,run,frames}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("load");dashboardCloudReceive({request:"request-1",layout:dashboardPrefs,updated:123});dashboardCloudRequest("save")');
  assert.equal(Object.hasOwn(frames.at(-1),'expectedVersion'),false);
  run('dashboardCloudReceive({request:"request-1",updated:124});dashboardCloudRequest("save")');
  assert.equal(Object.hasOwn(frames.at(-1),'expectedVersion'),false);
}
{
  const {ctx,run,$,frames,calls,prompts}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",updated:123,expectedVersionSupported:true});dashboardPrefs.density="compact";dashboardCloudRequest("save")');
  assert.equal(frames.length,2);assert.equal(frames[1].expectedVersion,'123');assert.equal(frames[1].layout.density,'compact');
  run('dashboardCloudReceive({request:"request-1",outcome:"conflict",error:"changed",expectedVersionSupported:true})');
  assert.match($('dashCloudStatus').textContent,/Cloud layout changed or is busy/);assert.equal(run('dashboardPrefs.density'),'compact');assert(!calls.includes('save-local'));assert.equal(frames.length,2);
  ctx.confirm=text=>{prompts.push(text);return false;};run('dashboardCloudRequest("save")');assert.match(prompts.at(-1),/Deliberately overwrite/);assert.equal(frames.length,2);
  ctx.confirm=text=>{prompts.push(text);return true;};run('dashboardCloudRequest("save")');assert.equal(Object.hasOwn(frames.at(-1),'expectedVersion'),false);assert.equal(frames.at(-1).layout.density,'compact');
  run('dashboardCloudReceive({request:"request-1",updated:124,expectedVersionSupported:true});dashboardCloudRequest("save")');assert.equal(frames.at(-1).expectedVersion,'124');
}
{
  const {ctx,run,$,frames,calls}=recoveryDashboard();ctx.ws.relayDegraded=false;ctx.phoneLocale='he';
  run('dashboardCloudRequest("load");dashboardCloudReceive({request:"request-1",layout:null,expectedVersionSupported:true});dashboardCloudRequest("save")');assert.equal(frames.at(-1).expectedVersion,null);
  run('dashboardCloudReceive({request:"request-1",outcome:"conflict",error:"exists",expectedVersionSupported:true})');assert.match($('dashCloudStatus').textContent,/פריסת הענן השתנתה/);assert(!calls.includes('save-local'));
  run('dashboardCloudRequest("load");dashboardCloudReceive({request:"request-1",layout:dashboardPrefs,updated:null,version:"9223372036854775807",expectedVersionSupported:true});dashboardCloudRequest("save")');assert.equal(frames.at(-1).expectedVersion,'9223372036854775807');
}
for(const change of ['disconnect','identity','protected','socket']){
  const {ctx,run,frames}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",updated:123,expectedVersionSupported:true});');
  if(change==='disconnect')run('dashboardCloudReset(true)');
  if(change==='identity'){ctx.code='new-code';run('dashboardCloudUI()');}
  if(change==='socket')ctx.ws={phoneAuthed:true,readyState:1,relayDegraded:false};
  if(change==='protected'){ctx.ws.relayDegraded=true;run('dashboardCloudUI()');ctx.ws.relayDegraded=false;}
  run('dashboardCloudRequest("save")');assert.equal(Object.hasOwn(frames.at(-1),'expectedVersion'),false,change);
}
for(const response of ['{updated:124}','{updated:123,expectedVersionSupported:true}','{outcome:"conflict",error:"changed"}','{error:"generic server error"}']){
  const {ctx,run,$,frames}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",updated:123,expectedVersionSupported:true});dashboardCloudRequest("save")');assert.equal(frames.at(-1).expectedVersion,'123');
  run('dashboardCloudReceive({request:"request-1",...'+response+'})');assert.equal(run('dashboardCloudHasUncertain()'),true);assert.match($('dashCloudStatus').textContent,/not confirmed/);assert.equal(frames.length,2);
}
{
  const {ctx,run,frames,prompts}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",updated:123,expectedVersionSupported:true});dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",outcome:"conflict",error:"changed",expectedVersionSupported:true});dashboardCloudReset(true)');
  ctx.ws={phoneAuthed:true,readyState:1,relayDegraded:false};ctx.confirm=text=>{prompts.push(text);return false;};run('dashboardCloudRequest("save")');assert.match(prompts.at(-1),/Deliberately overwrite/);assert.equal(frames.length,2);
}
console.log('PASS: explicit capability negotiation, conditional cloud layout bases, exact high versions, conflict retention and uncertain acknowledgements');

{
  const {ctx,run,$,frames}=recoveryDashboard();ctx.ws.relayDegraded=false;
  run('dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",updated:123,expectedVersionSupported:true});dashboardCloudRequest("save");dashboardCloudReceive({request:"request-1",error:"Please wait",expectedVersionSupported:true})');
  assert.equal(run('dashboardCloudHasUncertain()'),false);assert.equal($('dashCloudStatus').textContent,'Please wait');
  run('dashboardCloudRequest("save")');assert.equal(frames.at(-1).expectedVersion,'123');
}
console.log('PASS: missing conditional capability marker is always uncertain, including generic errors; marked known errors retain exact base');
