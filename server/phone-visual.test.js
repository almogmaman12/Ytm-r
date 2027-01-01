'use strict';
// Render the real phone markup/CSS in headless Chromium at common phone widths.
// Network and application scripts are deliberately excluded: this is a layout
// smoke test, not a live relay or playback integration test.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
const WebSocket=require('ws');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const chrome=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser','/opt/google/chrome/chrome'].find(x=>x&&fs.existsSync(x));
assert(chrome,'Chromium/Chrome is required for phone layout checks');
const html=require('./phone-shell').readPhoneShell().replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-phone-'));
let chromeErrors='',chromeStartError=null,activeStep='Chromium startup';
const CDP_TIMEOUT=30000,CDP_AWAIT_PROMISE_TIMEOUT=240000;
const hasExited=()=>child.exitCode!==null||child.signalCode!==null;
async function waitForExit(ms){
  if(hasExited()||!child.pid)return true;
  return new Promise(resolve=>{
    const finish=value=>{clearTimeout(timer);child.removeListener('exit',onExit);resolve(value);};
    const onExit=()=>finish(true),timer=setTimeout(()=>finish(false),ms);
    child.once('exit',onExit);
    if(hasExited())finish(true);
  });
}
async function shutdown(connection){
  activeStep='Chromium shutdown';
  if(connection){
    try{await connection.send('Browser.close',{},1200);}catch{/* Chrome normally closes the socket during shutdown. */}
    connection.socket.terminate();
  }
  if(child.pid&&!hasExited()){
    child.kill('SIGTERM');
    if(!await waitForExit(3000)){child.kill('SIGKILL');if(!await waitForExit(3000)){
      // This is only our fixture child, never an existing browser process.
      child.stderr?.destroy();child.unref();
      throw Error('Owned Chromium fixture process did not exit after SIGKILL');
    }}
  }
}
async function listenFixture(server){
  return new Promise((resolve,reject)=>{
    const finish=error=>{clearTimeout(timer);server.removeListener('error',finish);server.removeListener('listening',ready);error?reject(error):resolve();};
    const ready=()=>finish(),timer=setTimeout(()=>{server.close();finish(Error(activeStep+': fixture HTTP listen timed out'));},10000);
    server.once('error',finish);server.once('listening',ready);server.listen(0,'127.0.0.1');
  });
}
async function closeFixture(server){
  if(!server.listening)return;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{server.closeAllConnections();reject(Error(activeStep+': fixture HTTP close timed out'));},5000);
    server.close(error=>{clearTimeout(timer);error?reject(error):resolve();});
    // The fixture only serves synthetic content and has finished its assertions.
    server.closeAllConnections();
  });
}
const child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
child.stderr.on('data',chunk=>{chromeErrors=(chromeErrors+String(chunk)).slice(-6000);});
child.on('error',error=>{chromeStartError=error;});
async function connect(){
  let port;
  for(let i=0;i<300;i++){
    if(chromeStartError||hasExited())break;
    try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];if(/^\d+$/.test(port))break;}catch{}
    await delay(100);
  }
  assert(/^\d+$/.test(port||''),'Chrome did not start: '+(chromeStartError?.message||chromeErrors||'DevToolsActivePort was not published within 30s'));
  activeStep='Chromium DevTools discovery';
  let targets;
  try{
    const response=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(10000)});
    assert(response.ok,'DevTools discovery returned '+response.status);
    targets=await response.json();
  }catch(error){throw Error(activeStep+': '+error.message,{cause:error});}
  const target=targets.find(t=>t.type==='page');
  assert(target?.webSocketDebuggerUrl,'No Chromium page target found');
  activeStep='Chromium DevTools WebSocket connect';
  const socket=new WebSocket(target.webSocketDebuggerUrl,{handshakeTimeout:10000});
  let id=0;const pending=new Map();
  const failPending=reason=>{
    for(const [n,entry] of pending){pending.delete(n);clearTimeout(entry.timer);entry.reject(Error(entry.step+' · '+entry.method+': '+reason));}
  };
  socket.on('error',error=>failPending('DevTools WebSocket error: '+error.message));
  socket.on('close',code=>failPending('DevTools WebSocket closed ('+code+')'));
  try{
    await new Promise((resolve,reject)=>{
      const finish=error=>{
        clearTimeout(timer);socket.removeListener('open',opened);socket.removeListener('error',finish);socket.removeListener('close',closed);
        error?reject(error):resolve();
      };
      const opened=()=>finish(),closed=()=>finish(Error(activeStep+': socket closed before opening'));
      const timer=setTimeout(()=>finish(Error(activeStep+': opening timed out')),12000);
      socket.once('open',opened);socket.once('error',finish);socket.once('close',closed);
    });
  }catch(error){socket.terminate();throw Error(activeStep+': '+error.message,{cause:error});}
  socket.on('message',raw=>{
    let m;
    try{m=JSON.parse(raw);}catch{failPending('Invalid DevTools message');socket.terminate();return;}
    if(!pending.has(m.id))return;
    const {resolve,reject,timer,method,step}=pending.get(m.id);pending.delete(m.id);clearTimeout(timer);
    m.error?reject(Error(step+' · '+method+': '+m.error.message)):resolve(m.result);
  });
  const send=(method,params={},timeout=params.awaitPromise===true?CDP_AWAIT_PROMISE_TIMEOUT:CDP_TIMEOUT)=>new Promise((resolve,reject)=>{
    const step=activeStep,n=++id;
    if(socket.readyState!==WebSocket.OPEN){reject(Error(step+' · '+method+': DevTools WebSocket not open'));return;}
    const finishError=message=>{
      const entry=pending.get(n);if(!entry)return;
      pending.delete(n);clearTimeout(entry.timer);reject(Error(step+' · '+method+': '+message));
    };
    const timer=setTimeout(()=>finishError('timed out after '+timeout+'ms'),timeout);
    pending.set(n,{resolve,reject,timer,method,step});
    try{socket.send(JSON.stringify({id:n,method,params}),error=>{if(error)finishError(error.message);});}
    catch(error){finishError(error.message);}
  });
  return {send,socket};
}
const rawPhone=require('./phone-shell').readPhoneShell();
const insightCode=rawPhone.slice(rawPhone.indexOf('function insightIcon(name)'),rawPhone.indexOf('function listeningDownload(rows,format)'));
const motionCode=rawPhone.slice(rawPhone.indexOf('let expandedSeeking=false'),rawPhone.indexOf('function miniExpandedDraw(){'));
const dragCode=rawPhone.split('// BEGIN mini player drag')[1]?.split('// END mini player drag')[0];
const demoStats={ms:88700000,plays:347,short:12,tracks:126,artists:48,days:7,topTracks:[{title:'Midnight Drive',artist:'Afterglow',ms:18500000},{title:'Night Lights',artist:'Afterglow',ms:9600000}],topArtists:[{artist:'Afterglow',ms:28100000}],history:[{title:'Midnight Drive',artist:'Afterglow',started:Date.parse('2026-12-03T12:00:00Z'),ms:185000}],daily:Array.from({length:7},(_,i)=>({day:'2026-12-'+String(i+1).padStart(2,'0'),ms:((i*19)%90+10)*180000}))};
function insightFixture(){
  const $=id=>document.getElementById(id);
  const sysEl=(tag,cls,txt)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(txt!=null)el.textContent=txt;return el;};
  const listeningPeriod='7',listeningRange=()=>({from:'2026-12-01',to:'2026-12-07'}),listeningDate=ms=>new Date(ms).toISOString().slice(0,10),listeningTime=ms=>Math.floor((Number(ms)||0)/3600000)+'h '+Math.floor((Number(ms)||0)/60000)%60+'m';
  return { $,sysEl,listeningPeriod,listeningRange,listeningDate,listeningTime };
}
async function drawActualInsights(send){
  const script='(()=>{const phoneLocale="en",phoneT=x=>x;const {$,sysEl,listeningPeriod,listeningRange,listeningDate,listeningTime}=('+insightFixture.toString()+')();'+insightCode+';listeningDraw('+JSON.stringify(demoStats)+');const bars=[...$("listeningDaily").querySelectorAll("button")];bars[0].click();return {bars:bars.length,selected:bars[0].getAttribute("aria-pressed"),cells:$("listeningHeatmap").querySelectorAll(".insight-heat-cell").length,highlights:$("listeningHighlights").children.length,ring:!!$("listeningMetrics").querySelector(".insight-ring"),mix:!!$("listeningStory").querySelector(".insight-share-bar"),label:$("listeningChartDetail").textContent}})()';
  const reply=await send('Runtime.evaluate',{expression:script,returnByValue:true});assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));assert.equal(reply.result.value.bars,7);assert.equal(reply.result.value.cells,7);assert.equal(reply.result.value.highlights,2);assert.equal(reply.result.value.selected,'true');assert.equal(reply.result.value.ring,true);assert.equal(reply.result.value.mix,true);console.log('PASS: production insights render with real date selections and heatmap');
}
async function inspectMiniMotion(send){
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const tree=await send('Page.getFrameTree');await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
  await evaluate('(()=>{const $=id=>document.getElementById(id);$("app").hidden=false;$("setup").hidden=true;$("mini").hidden=false;document.body.dataset.view="search";$("v-search").hidden=false;window.miniCommands=[];const phoneRead=()=>"1",buzz=()=>{},cmd=c=>miniCommands.push(c),miniExpandedDraw=()=>{},miniExpandedNext=()=>{},tick=()=>{};'+motionCode+';'+dragCode+';window.miniTest={open:openMiniExpanded,close:closeMiniExpanded};$("expandedHandle").onclick=()=>{if(Date.now()>=miniSuppressClick)closeMiniExpanded();};$("miniCard").onclick=e=>{if(!e.target.closest("button")&&Date.now()>=miniSuppressClick)openMiniExpanded();};})()');
  const touch=async(type,x,y)=>{await send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y,id:1}]});await delay(45);};
  const center=selector=>evaluate('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
  const opened=()=>evaluate('document.getElementById("miniExpanded").open');
  let p=await center('#miniArt');
  await touch('touchStart',p.x,p.y);await touch('touchMove',p.x,p.y-24);
  assert(await evaluate('document.getElementById("miniCard").dataset.moving==="true"'),'Collapsed card follows upward touch');
  await touch('touchMove',p.x,p.y-100);await touch('touchEnd');await delay(450);assert(await opened(),'Swipe up from collapsed album art expands player');
  p=await center('#expandedArt');await touch('touchStart',p.x,p.y);await touch('touchMove',p.x,p.y+20);await delay(100);
  assert(await evaluate('document.getElementById("miniExpanded").style.transform.includes("20px")'),'Sheet should follow artwork drag');
  await touch('touchEnd');await delay(350);assert(await opened(),'Short swipe snaps back');
  p=await center('#expandedArt');await touch('touchStart',p.x,p.y);await touch('touchMove',p.x,p.y+65);await touch('touchMove',p.x,p.y+150);await touch('touchEnd');await delay(400);assert.equal(await opened(),false,'Long swipe from artwork dismisses sheet');
  p=await center('#miniArt');await touch('touchStart',p.x,p.y);await touch('touchMove',p.x+90,p.y);await touch('touchEnd');await delay(100);assert.deepEqual(await evaluate('miniCommands'),['previous'],'Horizontal swipe preserves skip action');assert.equal(await opened(),false);
  await delay(450);p=await center('#miniArt');await touch('touchStart',p.x,p.y);await touch('touchEnd');await delay(450);assert(await opened(),'Tap still opens the mini player');
  p=await center('#expandedHandle');await touch('touchStart',p.x,p.y);await touch('touchMove',p.x,p.y+100);await touch('touchCancel');await delay(300);assert(await opened(),'Cancelled touch restores the sheet');
  p=await center('#expandedHandle');await touch('touchStart',p.x,p.y);await touch('touchMove',p.x,p.y+110);await touch('touchEnd');await delay(400);assert.equal(await opened(),false,'Swipe down on handle dismisses sheet');
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});console.log('PASS: collapsed swipe up, artwork swipe down, handle dismissal, tap, snap back, cancellation and horizontal skip');
}

function inspect(width){
  const $=id=>document.getElementById(id), issues=[];
  const show=id=>{$(id).hidden=false;};
  const inside=(el,name)=>{const b=el.getBoundingClientRect();if(b.width&& (b.left < -2 || b.right>width+2))issues.push(name+' outside viewport: '+Math.round(b.left)+'..'+Math.round(b.right));};
  const row=()=>'<li><div class="th"></div><div class="txt"><div class="t">A long track title in the music library</div><div class="s">Artist name and album</div></div><div class="acts3 song-actions"><button class="act" aria-label="Play next"><svg class="i"><use href="#i-queue"/></svg></button><button class="act" aria-label="More actions"><svg class="i"><use href="#i-more"/></svg></button></div></li>';
  const ids=['dashboard','playing','search','library','queue','pc'];
  show('app');$('setup').hidden=true;show('pcNav');show('calendarBtn');$('app').dataset.pc='on';
  $('dashCards').innerHTML='<button class="dash-card" data-card="music" data-wide="true"><span class="dash-visual"></span><span class="dash-copy"><span class="dash-label">Now playing</span><strong class="dash-state">A long music title</strong></span></button>';
  $('results').innerHTML=row().repeat(3);$('searchEmpty').hidden=true;
  $('libList').innerHTML=row().repeat(4);$('libList').classList.add('grid-library');
  $('ytqueue').innerHTML=row().repeat(3);$('queueEmpty').hidden=true;show('queueSummary');show('queueNow');
  ['clearBtn','selectBtn','editBtn'].forEach(show);
  for(const name of ids){
    document.body.dataset.view=name;ids.forEach(id=>$('v-'+id).hidden=id!==name);$('mini').hidden=['playing','pc'].includes(name);
    const view=$('v-'+name);
    inside(view,name);inside($('tabs'),name+' navigation');
    for(const el of $('tabs').querySelectorAll('button:not([hidden])'))inside(el,name+' tab');
    if(!$('mini').hidden)inside($('miniCard'),name+' mini player');
    if(name==='search'){const title=$('results').querySelector('.txt');if(title.getBoundingClientRect().width<100)issues.push('Search track text too narrow');}
    if(document.documentElement.scrollWidth>width+2)issues.push(name+' document scroll width '+document.documentElement.scrollWidth);
    for(const el of view.querySelectorAll('.controls button,.player-essentials button,.player-favorite button,.pc-switch button,#kinds button,.acts3 button,.phone-page-head button')){if(el.getClientRects().length)inside(el,name+' control');}
  }
  $('v-pc').hidden=true;show('v-playing');
  // Calendar, settings and secondary dialogs exercise their actual shell sizes.
  for(const dlg of document.querySelectorAll('dialog')){
    if(dlg.id==='calendarDlg'){
      $('calendarDays').dataset.mode='month';
      $('calendarDays').innerHTML=Array.from({length:35},(_,i)=>'<button class="cal-day"><strong>'+(i%31+1)+'</strong></button>').join('');
    }
    if(dlg.id==='miniExpanded'){
      $('expandedTitle').textContent='A long song title that needs to fit on a narrow screen';
      $('expandedArtist').textContent='Artist with an unusually long name';
      $('expandedNextTitle').textContent='The next long title in the current queue';
    }
    if(dlg.id==='listeningDlg'){
      $('listeningMetrics').innerHTML=['Listening time','Qualified plays','Unique songs','Unique artists','Daily average','Short listens'].map((label,i)=>'<div class="listening-metric"><small>'+label+'</small><strong>'+['24h 38m','347','126','48','3h 31m','12'][i]+'</strong></div>').join('');
      $('listeningDaily').innerHTML=Array.from({length:31},(_,i)=>'<div class="listening-bar-row"><span class="listening-bar-value">2h 35m</span><div class="listening-bar-track"><div class="listening-bar-fill" style="height:'+((i*19)%90+10)+'%"></div></div><span>12-'+String(i+1).padStart(2,'0')+'</span></div>').join('');
      for(const id of ['listeningTracks','listeningArtists','listeningHistory'])$(id).innerHTML=Array.from({length:3},(_,i)=>'<div class="listening-row"><span class="listening-rank">0'+(i+1)+'</span><div><strong>A very long track or artist name for a narrow display</strong><small>Example artist</small><div class="listening-row-progress"><i style="width:60%"></i></div></div><span>5h 12m</span></div>').join('');
      $('listeningSettings').hidden=false;
    }
    dlg.showModal();inside(dlg,dlg.id);
    if(['miniExpanded','listeningDlg'].includes(dlg.id)){
      if(dlg.scrollWidth>dlg.clientWidth+2)issues.push(dlg.id+' horizontal overflow');
      if(dlg.id==='miniExpanded')for(const id of ['expandedHandle','expandedLike','expandedPrev','expandedToggle','expandedNext','expandedVolume','expandedSeek','expandedFull'])inside($(id),id);
      if(dlg.id==='listeningDlg'){inside($('listeningMetrics'),'listening metric grid');inside($('listeningDaily'),'listening chart');if(dlg.getBoundingClientRect().height<innerHeight-2)issues.push('Listening insights must fill phone viewport');}
    }
    if(dlg.getBoundingClientRect().height>innerHeight+2)issues.push(dlg.id+' taller than viewport');
    if(dlg.id==='settings'&&dlg.getBoundingClientRect().height<innerHeight-2)issues.push('Settings must fill phone viewport');
    if(dlg.id==='calendarDlg'&&width<=740&&$('calendarDays').getBoundingClientRect().bottom>dlg.querySelector('.cal-head').getBoundingClientRect().bottom+2)issues.push('Calendar dates are clipped by header');
    dlg.close();
  }
  return {width,innerWidth,issues};
}
// Exercise the actual production gesture helpers with browser-generated touch events.
async function inspectSliderGestures(send){
  const source=require('./phone-shell').readPhoneShell();
  const gestures=source.split('// BEGIN phone slider gestures')[1]?.split('// END phone slider gestures')[0];
  const styles=source.match(/  \.phone-range \{[\s\S]*?@media \(any-pointer:coarse\) \{[\s\S]*?\n  \}/)?.[0];
  assert(gestures&&styles,'Production gesture helpers and touch styles must exist');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  const tree=await send('Page.getFrameTree');
  await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;height:2100px}#fixture{margin:500px 20px 0}input[type=range]{height:44px;margin:0;appearance:none;background:#aaa}#seek{height:44px;background:#aaa;touch-action:pan-y pinch-zoom;margin-top:30px}'+styles+'</style><div id="fixture"><input id="volume" type="range" min="20" max="100" step="5" value="50" style="width:100%"><div id="seek"></div></div>'});
  const evaluate=async expression=>{const reply=await send('Runtime.evaluate',{expression,returnByValue:true});assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));return reply.result.value;};
  await evaluate('function buzz(){};'+gestures+';window.events=[];window.seekEvents=[];const volume=document.getElementById("volume");phoneProtectRange(volume);volume.oninput=()=>events.push(["input",+volume.value]);volume.onchange=()=>events.push(["change",+volume.value]);phoneSliderGesture(document.getElementById("seek"),{enabled:()=>true,start:()=>seekEvents.push("start"),move:()=>seekEvents.push("move"),end:()=>seekEvents.push("end"),cancel:()=>seekEvents.push("cancel")});window.scrollTo(0,250);');
  assert(await evaluate('matchMedia("(any-pointer:coarse)").matches && getComputedStyle(document.querySelector(".phone-range-hit")).display==="block"'),'Touch hit layer must be active');
  const position=selector=>evaluate('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.left,y:r.top+r.height/2,w:r.width}})()');
  const snapshot=()=>evaluate('({value:+volume.value,events:[...events],seekEvents:[...seekEvents],scroll:scrollY})');
  const touch=async(type,x,y)=>{await send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y,id:1}]});await delay(35);};
  let p=await position('.phone-range-hit'),x=p.x+p.w*.82,y=p.y;
  await touch('touchStart',x,y);assert.deepEqual((await snapshot()).events,[],'Touch-down must not change volume');
  for(let i=1;i<=5;i++)await touch('touchMove',x,y-22*i);
  await touch('touchEnd');await delay(250);
  let state=await snapshot();assert.equal(state.value,50);assert.deepEqual(state.events,[]);assert(state.scroll>250,'Vertical swipe should scroll the page');
  await evaluate('window.scrollTo(0,250)');await delay(80);
  p=await position('.phone-range-hit');x=p.x+p.w*.8;y=p.y;
  await touch('touchStart',x,y);assert.equal((await snapshot()).value,50);await touch('touchEnd');
  state=await snapshot();assert(state.value>=80&&state.value<=90);assert.deepEqual(state.events.map(e=>e[0]),['input','change']);assert.equal(state.value%5,0);
  await evaluate('events.length=0;volume.value=50');
  x=p.x+p.w*.3;await touch('touchStart',x,y);
  for(let i=1;i<=5;i++)await touch('touchMove',x+i*30,y+1);
  await touch('touchEnd');state=await snapshot();assert(state.value>=70);assert.equal(state.events.filter(e=>e[0]==='change').length,1);assert(state.events.some(e=>e[0]==='input'));
  await evaluate('events.length=0;volume.value=50');await touch('touchStart',x,y);await touch('touchCancel');
  state=await snapshot();assert.equal(state.value,50);assert.deepEqual(state.events,[]);
  await evaluate('volume.disabled=true');await touch('touchStart',x,y);await touch('touchEnd');assert.deepEqual((await snapshot()).events,[]);
  await evaluate('volume.disabled=false;window.scrollTo(0,250)');await delay(80);
  p=await position('#seek');x=p.x+p.w*.5;y=p.y;await touch('touchStart',x,y);
  for(let i=1;i<=5;i++)await touch('touchMove',x,y-20*i);
  await touch('touchEnd');await delay(200);assert.deepEqual((await snapshot()).seekEvents,[],'Vertical seek-bar swipe must not seek');
  await evaluate('window.scrollTo(0,250)');await delay(80);p=await position('#seek');x=p.x+p.w*.5;y=p.y;
  await touch('touchStart',x,y);await touch('touchEnd');assert.deepEqual((await snapshot()).seekEvents,['start','end']);
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await evaluate('volume.focus();events.length=0;volume.value=50');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  assert.equal((await snapshot()).value,55,'Native keyboard range behavior must be preserved');
  console.log('PASS: vertical scroll, tap, horizontal drag, cancellation, disabled slider, seek and keyboard');
}

async function inspectCommandFeedback(send){
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const tree=await send('Page.getFrameTree');await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
  const code=rawPhone.slice(rawPhone.indexOf('// Never replay on reconnect.'),rawPhone.indexOf('/* ---------- views ---------- */'));
  assert(code.includes('function cmd('));
  const evaluate=async expression=>{const reply=await send('Runtime.evaluate',{expression,returnByValue:true});assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));return reply.result.value;};
  const result=await evaluate('(()=>{const $=id=>document.getElementById(id),phoneT=x=>x,getToken=()=> "room",getDevice=()=>"",getCode=()=>"",phoneTrackKey=()=>"song",toast=()=>{},reqId=()=>"request1";let phonePaused=false,ws=null,helperOn=true,sent=[],directAccepted=false,directSent=[];const directSend=(...args)=>{if(!directAccepted)return false;directSent.push(args);return true;};'+code+';cmd("next");const offline=!$("commandFeedback").hidden&&!$("commandRetry").hidden;ws={readyState:1,phoneAuthed:true,bufferedAmount:0,send:x=>sent.push(JSON.parse(x))};$("app").dataset.pc="on";const noReplay=sent.length===0;$("commandRetry").click();const once=sent.length===1;commandReceive({request:"request1",status:"received"});cmd("next");commandDisconnect();const unknown=!$("commandFeedback").hidden&&$("commandRetry").hidden;commandClearFeedback();directAccepted=true;const before=sent.length;cmd("next");const directOnly=sent.length===before&&directSent.length===1;commandReceive({request:"request1",status:"received"});return {offline,noReplay,once,unknown,directOnly};})()');
  assert.deepEqual(result,{offline:true,noReplay:true,once:true,unknown:true,directOnly:true});console.log('PASS: offline feedback, explicit retry only, no replay and unknown delivery safety');
}
async function inspectSetupGuide(send){
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});
  const tree=await send('Page.getFrameTree');await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
  const code=fs.readFileSync(path.join(__dirname,'phone/js/setup-guide.js'),'utf8');
  const evaluate=async expression=>{const reply=await send('Runtime.evaluate',{expression,returnByValue:true});assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));return reply.result.value;};
  const result=await evaluate('(()=>{const $=id=>document.getElementById(id),phoneT=x=>x;let configured=false,pairs=0;const getToken=()=>configured?"owner":"",getDevice=()=>"";const location={origin:"https://example.invalid"};$("pairToggle").onclick=()=>{$("pairBox").hidden=false;pairs++};'+code+';setupGuideOpen();const ownerStart=$("setupGuideStep").textContent;$("setupGuideNext").click();const relay=!$("setupGuideDlg").querySelector("[data-guide-step=relay]").hidden;$("setupGuideNext").click();$("setupGuideNext").click();$("setupGuideNext").click();const ownerFinish=$("setupGuideStep").textContent;setupGuideFinish();setupGuideOpen();const basic=$("setupGuideDlg").querySelector("input[value=basic]");basic.checked=true;basic.onchange();$("setupGuideNext").click();$("setupGuideNext").click();const basicDownload=!$("setupGuideBasicDownload").hidden&&$("setupGuideOtaDownload").hidden;const basicRoute=$("setupGuideStep").textContent;$("setupGuideNext").click();const basicSkip=!$("setupGuideDlg").querySelector("[data-guide-step=connect]").hidden;setupGuideFinish();setupGuideOpen();const ota=$("setupGuideDlg").querySelector("input[value=ota]");ota.checked=true;ota.onchange();$("setupGuideNext").click();$("setupGuideNext").click();const otaDownload=$("setupGuideBasicDownload").hidden&&!$("setupGuideOtaDownload").hidden;setupGuideFinish();setupGuideOpen();const guest=$("setupGuideDlg").querySelector("input[value=guest]");guest.checked=true;guest.onchange();$("setupGuideNext").click();const guestStep=$("setupGuideStep").textContent;setupGuideFinish();const paired=pairs===1;configured=true;setupGuideOpen();const existing=$("setupGuideDlg").querySelector("input[value=existing]").checked;$("setupGuideNext").click();const note=!$("setupGuideExistingNote").hidden;setupGuideFinish();return {ownerStart,relay,ownerFinish,basicDownload,basicRoute,basicSkip,otaDownload,guestStep,paired,existing,note,untouched:pairs===1};})()');
  assert.deepEqual(result,{ownerStart:'Step 1 of 5',relay:true,ownerFinish:'Step 5 of 5',basicDownload:true,basicRoute:'Step 3 of 4',basicSkip:true,otaDownload:true,guestStep:'Step 2 of 2',paired:true,existing:true,note:true,untouched:true});console.log('PASS: first-time setup wizard owner/guest routes and existing device preservation');
}
// Actual Chrome DOM/layout with a fictional report; no live data or network.
async function inspectCloudManager(send){
  const source=require('./phone-shell').readPhoneShell();
  const slice=(from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a);assert(a>=0&&b>a,from);return source.slice(a,b);};
  const locale=slice('const phoneLocale=', 'document.documentElement.lang=phoneLocale');
  const dom=slice('function sysEl(', 'function nativeAction(');
  const uncertainty=slice('let opsUnconfirmedView=null;', 'const systemTitles=');
  const button=slice('function opsButton(', 'function opsAction(');
  const cloud=slice('const cloudOpenCards=', "setInterval(()=>{if(systemTab==='");
  const now=Date.now(),names=['Neon','Supabase','Cloudflare D1','Cloudflare KV','Upstash Redis','Turso'];
  const report={primary:'Supabase',checkedAt:now,sampledAt:now,pending:0,
    replication:{ready:false,state:'blocked',source:'Supabase',target:'Neon',tables:18,epoch:'42',cursor:'100',verifiedAt:now-1000,lagMs:1000},
    resilience:{mode:'blocked',witness:'uncertain',adapters:[{name:'Supabase',role:'primary',eligible:false},{name:'Neon',role:'standby',eligible:false},{name:'Cloudflare D1',role:'witness',eligible:false},{name:'Turso',role:'archive',eligible:false}],queue:{enabled:false}},
    providers:names.map(name=>({name,status:'connected',role:'Standby',metrics:name==='Neon'?[
      {key:'compute',source:'provider',scope:'project',limitScope:'project',limitSource:'provider',used:28,limit:100,at:now}
    ]:name==='Supabase'?[
      {key:'storage',source:'measured',scope:'database',limitScope:'database',used:50,limit:500,at:now}
    ]:[],limit:100,used:20})),
    scheduler:{configured:true,state:'active',settings:{enabled:true,alwaysAwake:false,resourceSaving:true,days:Array.from({length:7},()=>({enabled:true,start:'10:00',end:'01:00'})),override:null,overrideUntil:now+3600000},nextWakeAt:now+3600000,nextSleepAt:now+7200000,lastKeepAliveAt:now-1000,lastActivityAt:now-2000,estimatedHoursMonthly:465,budget:{estimatedAttemptHours:50,limitHours:650,resetAt:now+86400000,reserved:false},history:[{at:now-1000,status:'ok'}]},
    history:[],backups:[],notifications:{}};
  for(const [width,lang] of [[320,'en'],[360,'he'],[390,'he'],[430,'en'],[820,'en']]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
    const tree=await send('Page.getFrameTree');
    await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
    const script='(()=>{const localStorage={getItem:key=>key==="phone_language"?'+JSON.stringify(lang)+':null};const $=id=>document.getElementById(id);let actions=0,lastSettings=null,systemId="",systemTab="cloud",opsData=null;const getToken=()=>"fixture-room",getCode=()=>"fixture-owner",commandIdentity=()=>"fixture-room|fixture-owner",cloudWarningScope=async token=>{if(token!==getToken())throw Error("Wrong fixture scope");return "a".repeat(64);},systemRequest=(live,action,settings)=>{actions++;lastSettings=settings};'+locale+uncertainty+dom+button+cloud+
      ';document.documentElement.dir=phoneLocale==="he"?"rtl":"ltr";$("settings").dataset.page="sub";$("settingsHome").hidden=true;$("settings").querySelectorAll(".sheetBody > details").forEach(d=>{d.hidden=d.id!=="systemSec"});document.getElementById("systemSec").hidden=false;$("systemSec").open=true;$("systemMenu").hidden=true;$("systemOwner").hidden=false;$("systemOwner").setAttribute("data-view","cloud");$("settingsHeading").textContent=phoneT("Cloud Manager");$("settingsBreadcrumb").textContent=phoneT("Settings / System Center");$("systemViewTitle").textContent=phoneT("Cloud overview");$("systemRefresh").textContent=phoneT("Refresh");$("settingsBack").hidden=false;$("closeSettings").textContent=phoneT("Back to System Center");$("settings").showModal();const root=$("systemResults"),status=$("systemStatus");cloudAlertTarget=cloudAlertDestination({kind:"cloud_quota_warning",provider:"Neon"});opsData='+JSON.stringify(report)+';cloudDraw(root,status,opsData);const selected=document.activeElement;const panel=selected?.closest("details"),r=panel?.getBoundingClientRect(),rootBounds=root.getBoundingClientRect(),scheduler=root.querySelector(".scheduler-form"),schedulerPanel=scheduler.closest("details.cloud-section-disclosure"),groups=[...root.querySelectorAll("details.cloud-section-disclosure")],collapsedByDefault=groups.length>=6&&groups.every(g=>!g.open),providerGrid=root.querySelector(".cloud-provider-grid"),providerColumns=getComputedStyle(providerGrid).gridTemplateColumns.split(" ").length,providerCount=providerGrid.children.length,localMarks=[...providerGrid.querySelectorAll(".cloud-brand-mark")],brandAssetsLocal=localMarks.length===3&&localMarks.every(mark=>getComputedStyle(mark).backgroundImage.includes("data:image/svg+xml;base64,")),quotaMiniCount=providerGrid.querySelectorAll("summary .cloud-meter").length,quick=root.querySelector(".cloud-quick-nav"),quickBounds=quick.getBoundingClientRect(),providerBounds=providerGrid.getBoundingClientRect(),quickVisible=quickBounds.height>=44&&quickBounds.bottom<=providerBounds.top+1&&[...quick.children].every(b=>b.getBoundingClientRect().height>=44),headerCorrect=$("settingsHeading").textContent===phoneT("Cloud Manager"),footerHidden=getComputedStyle(document.querySelector("#settings .sheetFoot")).display==="none"&&!$("settingsBack").hidden&&!$("settingsCloseTop").hidden,singleChevron=getComputedStyle(selected,"::after").fontSize==="0px"&&getComputedStyle(selected,"::after").content===String.fromCharCode(34,34); schedulerPanel.firstElementChild.click();const schedulerBounds=scheduler?.getBoundingClientRect(),scheduleSummary=root.querySelector(".scheduler-summary"),scheduleSummaryBounds=scheduleSummary.getBoundingClientRect(),scheduledHours=[...scheduleSummary.querySelectorAll("bdi")],scheduleClarity=scheduledHours.map(x=>x.textContent).join(",")==="10:00,01:00,01:00,10:00"&&scheduledHours.every(x=>getComputedStyle(x).direction==="ltr")&&scheduleSummary.querySelectorAll(".scheduler-next-day").length===1&&scheduleSummaryBounds.width>0&&scheduleSummaryBounds.left>=rootBounds.left-2&&scheduleSummaryBounds.right<=rootBounds.right+2&&scheduleSummary.textContent.includes(phoneLocale==="he"?"פעיל משעה":"Active from")&&scheduleSummary.textContent.includes(phoneLocale==="he"?"שינה עד שעה":"Sleep to");const summaryVisible=!!selected&&getComputedStyle(selected).display!=="none"&&selected.getBoundingClientRect().height>=44;const focused=selected?.tagName==="SUMMARY"&&selected.textContent.includes("Neon"),open=panel?.open===true;const noAction=actions===0,override=scheduler.querySelector("select"),first=scheduler.querySelector(".scheduler-toggle input"),save=scheduler.querySelector("button");const preserved=override.value==="preserve";save.click();const savedPreserve=actions===1&&lastSettings?.override==="preserve"&&save.disabled;save.click();const noDuplicate=actions===1;root.textContent="";cloudDraw(root,status,opsData);const fresh=root.querySelector(".scheduler-form"),freshOverride=fresh.querySelector("select"),freshToggle=fresh.querySelector(".scheduler-toggle input");const freshPanel=fresh.closest("details.cloud-section-disclosure");if(!freshPanel.open)freshPanel.firstElementChild.click();freshOverride.value="30m";freshToggle.click();const disabledOverride=freshOverride.disabled&&freshOverride.value==="";fresh.querySelector("button").click();const disabledSave=actions===2&&lastSettings?.enabled===false&&lastSettings?.override===null;return {scheduleClarity,collapsedByDefault,providerColumns,providerCount,brandAssetsLocal,quotaMiniCount,quickVisible,headerCorrect,footerHidden,singleChevron,preserved,savedPreserve,noDuplicate,disabledOverride,disabledSave,scheduler:!!scheduler&&scheduler.querySelectorAll("input[type=time]").length===14&&scheduler.querySelectorAll(".scheduler-day").length===7&&schedulerBounds.width>0&&schedulerBounds.right<=rootBounds.right+2&&schedulerBounds.left>=rootBounds.left-2,localizedScheduler:root.textContent.includes(phoneLocale==="he"?"לוח זמני שרת חכם":"Smart Relay Scheduler"),focused,open,summaryVisible,visible:!!r&&r.width>0&&r.height>0&&rootBounds.width>0,withinWidth:!!r&&r.left>=rootBounds.left-2&&r.right<=rootBounds.right+2,rtl:root.firstElementChild.dir==="rtl",degraded:root.textContent.includes(phoneT("Already authenticated owner phones may still use basic playback when the PC is connected, and check connection diagnostics.")),noAction}})()';
    const capture=process.env.PHONE_CLOUD_SCREENSHOTS&&[[390,'he'],[430,'en']].some(([w,l])=>w===width&&l===lang);
    // The screenshot redraw is separate from the behavior assertions, and uses
    // the same synthetic data without exposing any production information.
    const expression=capture?script.replace('return {collapsedByDefault','cloudOpenCards.clear();root.textContent="";cloudDraw(root,status,opsData);document.querySelector("#settings .sheetBody").scrollTop=0;return {collapsedByDefault'):script;
    const reply=await send('Runtime.evaluate',{expression,returnByValue:true});
    assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));
    assert.deepEqual(reply.result.value,{scheduleClarity:true,collapsedByDefault:true,providerColumns:width>=600?3:2,providerCount:6,brandAssetsLocal:true,quotaMiniCount:2,quickVisible:true,headerCorrect:true,footerHidden:true,singleChevron:true,focused:true,open:true,summaryVisible:true,visible:true,withinWidth:true,rtl:lang==='he',degraded:true,noAction:true,scheduler:true,localizedScheduler:true,preserved:true,savedPreserve:true,noDuplicate:true,disabledOverride:true,disabledSave:true});
    if(capture){const dir=path.resolve(process.env.PHONE_CLOUD_SCREENSHOTS);fs.mkdirSync(dir,{recursive:true});const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(dir,'cloud-'+lang+'.png'),Buffer.from(shot.data,'base64'));}
  }
  console.log('PASS: Cloud Manager actual Chromium narrow layouts, RTL, alert panel focus, and degraded guidance (synthetic report)');
}

async function inspectHebrew(send){
  const source=require('./phone-shell').readPhoneShell();
  const locale=source.split('// BEGIN phone localization')[1]?.split('// END phone localization')[0];
  assert(locale,'Production phone localization must exist');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const tree=await send('Page.getFrameTree');
  await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
  const evaluate=async expression=>{const reply=await send('Runtime.evaluate',{expression,returnByValue:true});assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));return reply.result.value;};
  await evaluate('(()=>{const localStorage={getItem:()=> "he",setItem:()=>{}};'+locale+';phoneLocaleStart();window.testPhoneT=phoneT;})()');
  const initial=await evaluate('({lang:document.documentElement.lang,dir:document.documentElement.dir,nav:document.querySelector("#tabs [data-view=search]").textContent.trim(),setting:document.getElementById("phoneLanguage").value,range:getComputedStyle(document.getElementById("vol")).direction,setup:document.getElementById("saveToken").textContent.trim()})');
  assert.deepEqual(initial,{lang:'he',dir:'rtl',nav:'חיפוש',setting:'he',range:'ltr',setup:'התחברות'});
  await evaluate('document.getElementById("status").textContent="PC connected";document.getElementById("title").textContent="Home";document.getElementById("listeningMetrics").innerHTML="<small>Qualified plays</small>"');
  await delay(50);
  const dynamic=await evaluate('({status:document.getElementById("status").textContent,title:document.getElementById("title").textContent,metric:document.getElementById("listeningMetrics").textContent,unknown:testPhoneT("Non-UI track name")})');
  assert.deepEqual(dynamic,{status:'המחשב מחובר',title:'Home',metric:'נגינות שנכללו',unknown:'Non-UI track name'});
  const result=await evaluate('('+inspect.toString()+')(390)');
  assert.deepEqual(result.issues,[],JSON.stringify(result));
  console.log('PASS: Hebrew RTL phone shell, language preference, dynamic labels and untouched media titles');
}

(async()=>{
  let connection;
  try{
    connection=await connect();const {send}=connection;
    activeStep='DevTools page and runtime enable';
    await send('Page.enable');await send('Runtime.enable');
    for(const [width,height] of [[320,640],[360,740],[390,844],[430,932]]){
      activeStep='Mobile layout '+width+' × '+height;
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      const tree=await send('Page.getFrameTree');
      await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
      const reply=await send('Runtime.evaluate',{expression:'('+inspect.toString()+')('+width+')',returnByValue:true});
      assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));
      const result=reply.result.value;assert.deepEqual(result.issues,[],JSON.stringify(result));
      console.log('PASS: phone shell and dialog layout at '+width+' × '+height);
      activeStep='Listening insights '+width+' × '+height;await drawActualInsights(send);
      if(width===390&&process.env.PHONE_SCREENSHOTS){
        const dir=path.resolve(process.env.PHONE_SCREENSHOTS);fs.mkdirSync(dir,{recursive:true});
        const prepare=()=>{
          const $=id=>document.getElementById(id);
          const sampleArt='url("data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#29214a"/><stop offset="1" stop-color="#bd7152"/></linearGradient></defs><rect width="300" height="300" fill="url(#a)"/><circle cx="150" cy="125" r="83" fill="#e6b780" opacity=".8"/><path d="M0 220L110 90 180 210 230 150 300 240V300H0Z" fill="#1f1938"/><text x="150" y="270" text-anchor="middle" fill="#fff" font-family="sans-serif" font-size="21" letter-spacing="7">AFTERGLOW</text></svg>')+'")';
          $('app').dataset.has='1';$('status').textContent='PC connected';
          $('title').textContent=$('miniTitle').textContent=$('queueNowTitle').textContent='Midnight Drive';
          $('artist').textContent=$('miniArtist').textContent=$('queueNowArtist').textContent='Afterglow • Demo artwork';
          $('expandedTitle').textContent='Midnight Drive';$('expandedArtist').textContent='Afterglow';$('expandedState').dataset.playing='true';$('expandedState').lastChild.textContent=' Playing';$('expandedToggleIcon').setAttribute('href','#i-pause');$('expandedCurrent').textContent='1:24';$('expandedDuration').textContent='3:42';$('expandedSeek').value='38';$('expandedSeek').style.setProperty('--mini-pct','38%');$('expandedVolume').value='65';$('expandedVolume').style.setProperty('--mini-pct','65%');$('expandedVolumeLabel').textContent='65%';$('expandedNextTitle').textContent='Night Lights';$('expandedNextArtist').textContent='Afterglow';$('listeningStatus').dataset.active='true';$('listeningStatus').textContent='Tracking enabled · Example statistics';
          $('playingIndicator').textContent='Playing';$('cur').textContent='1:24';$('dur').textContent='3:42';$('fill').style.width='38%';
          for(const id of ['art','miniArt','queueNowArt','expandedArt'])$(id).style.backgroundImage=sampleArt;
          document.querySelector('.player-atmosphere').style.backgroundImage=sampleArt;
          $('searchResultCount').textContent='3 results';
          const music=$('dashCards').querySelector('.dash-card');music.dataset.art='true';music.style.setProperty('--dash-cover',sampleArt);music.querySelector('.dash-visual').style.backgroundImage=sampleArt;
          music.querySelector('.dash-state').textContent='Midnight Drive';
          music.querySelector('.dash-copy').insertAdjacentHTML('beforeend','<small>Afterglow · Playing</small>');
          $('dashCards').insertAdjacentHTML('beforeend',['Windows PC','Chrome','Calendar','Connection health'].map((name,i)=>'<button class="dash-card" data-card="'+['pc','chrome','calendar','health'][i]+'" data-good="true" data-wide="'+(i===2)+'"><span class="dash-visual"><svg class="i"><use href="#i-'+['monitor','browser','calendar','pulse'][i]+'"/></svg></span><span class="dash-copy"><span class="dash-label">'+name+'</span><strong class="dash-state">'+['Connected','Open','Next event','Connected'][i]+'</strong><small>Example status</small></span></button>').join(''));
          $('dashSummary').textContent='Relay connected · Music connected';$('dashSummary').parentElement.dataset.ready='true';
          $('dashActions').innerHTML=['Play / pause','Next track','Calendar','PC controls'].map((label,i)=>'<button class="secondary dash-action"><svg class="i"><use href="#i-'+['play','next','calendar','monitor'][i]+'"/></svg><span>'+label+'</span></button>').join('');
          for(const el of document.querySelectorAll('.tracks .th'))el.style.backgroundImage=sampleArt;
          $('queueCount').textContent='3';$('autoCount').textContent='2';
          $('libCount').textContent='4 items';$('libLayout').textContent='List view';
          $('pcOnline').textContent='Connected';$('pcOnline').dataset.online='true';$('pcWindowsState').querySelector('span').textContent='Windows connected';$('pcChromeState').querySelector('span').textContent='Chrome open';$('pcStatusText').textContent='Example companion connection';
          $('pcResults').innerHTML='<section class="pc-card" data-feature="shortcuts"><div class="pc-card-head"><h3>Quick access</h3><small>Ready</small></div><div class="pc-control-grid">'+['Browser tools','Extension settings','Update center','Diagnostics'].map((label,i)=>'<button class="secondary"><svg class="i"><use href="#i-'+['browser','sliders','refresh','pulse'][i]+'"/></svg><span>'+label+'</span></button>').join('')+'</div></section><section class="pc-card" data-feature="audio"><div class="pc-card-head"><h3>Windows volume</h3><small>Demo data</small></div><div class="pc-big-value">56%</div><input type="range" value="56" style="width:100%"><div class="pc-control-grid"><button class="secondary">Mute</button><button class="secondary">Audio device</button></div></section><section class="pc-card"><div class="pc-card-head"><h3>Chrome</h3></div><div class="pc-control-grid"><button class="secondary">Open Chrome</button><button class="secondary">Launch minimized</button><button class="secondary">Open YouTube Music</button><button class="secondary">Close Chrome</button></div></section>';
          $('calendarMonthTitle').textContent='December 2026';$('calendarRange').textContent='November 30 – December 6';
          $('calendarViewLabel').textContent='Today';$('calendarStatus').textContent='Example calendar snapshot';
          $('calendarWeekLabels').innerHTML=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(x=>'<span>'+x+'</span>').join('');
          $('calendarOverview').hidden=false;$('calendarStatEvents').textContent='3';$('calendarStatDays').textContent='2';$('calendarStatAllDay').textContent='1';
          $('calendarHero').hidden=false;$('calendarHeroTitle').textContent='Example event';$('calendarHeroTime').textContent='10:00 – 11:00';
          $('settings').dataset.page='home';
          $('settingsGroups').innerHTML=['Personalize','Music','Devices & access','Support & system'].map((name,i)=>'<section class="settings-group"><h3>'+name+'</h3><div class="settings-group-body"><button class="settings-nav-row"><span class="settings-section-icon"><svg class="i"><use href="#i-'+['sliders','bars','user','pulse'][i]+'"/></svg></span><span class="settings-section-copy"><strong>'+['Appearance & feel','Do-not-play list','Phones','System Center'][i]+'</strong><small>Example settings</small></span><span class="settings-section-arrow">›</span></button></div></section>').join('');
          $('settings').querySelectorAll('.sheetBody > details').forEach(d=>d.hidden=true);
        };
        await send('Runtime.evaluate',{expression:'('+prepare.toString()+')()'});
        for(const name of ['dashboard','playing','search','search-landing','library','queue','pc','settings','calendarDlg','miniExpanded','listeningDlg']){
          activeStep='Capture phone screenshot '+name;
          const expression='(()=>{const n='+JSON.stringify(name)+';document.querySelectorAll("dialog[open]").forEach(d=>d.close());const main=["settings","calendarDlg","listeningDlg"].includes(n)?"playing":n==="miniExpanded"||n==="search-landing"?"search":n;if(n==="search-landing"){document.getElementById("results").textContent="";document.getElementById("searchEmpty").hidden=false;}document.body.dataset.view=main;document.querySelectorAll(".view").forEach(v=>v.hidden=v.id!=="v-"+main);document.querySelectorAll("#tabs button").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.view===main)));document.getElementById("mini").hidden=["playing","pc"].includes(main);if(["settings","calendarDlg","miniExpanded","listeningDlg"].includes(n))document.getElementById(n).showModal();window.scrollTo(0,0)})()';
          await send('Runtime.evaluate',{expression});
          await delay(200);
          const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
          fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(shot.data,'base64'));
        }
      }
    }
    activeStep='inspectDocumentReader';await inspectDocumentReader(send);
    activeStep='inspectMiniMotion';await inspectMiniMotion(send);
    activeStep='inspectCommandFeedback';await inspectCommandFeedback(send);
    activeStep='inspectSetupGuide';await inspectSetupGuide(send);
    activeStep='inspectHebrew';await inspectHebrew(send);
    activeStep='inspectCloudManager';await inspectCloudManager(send);
    activeStep='inspectAiDocuments';await inspectAiDocuments(send);
    activeStep='inspectAiLinkVault';await inspectAiLinkVault(send);
    activeStep='inspectPasswordVaultUi';await inspectPasswordVaultUi(send);
    activeStep='inspectSliderGestures';await inspectSliderGestures(send);
  }finally{
    try{await shutdown(connection);}
    finally{try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});}catch(e){if(!['ENOTEMPTY','EBUSY','EPERM'].includes(e.code))throw e;console.warn('Chromium profile cleanup deferred to runner temporary-directory cleanup:',e.code);}}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});


async function inspectDocumentReader(send){
  const code=fs.readFileSync(path.join(__dirname,'phone/js/pc-files.js'),'utf8');
  for(const width of [320,390,430]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:740,deviceScaleFactor:1,mobile:true});
    const expression='(()=>{document.querySelectorAll("dialog[open]").forEach(d=>d.close());const $=id=>document.getElementById(id),phoneT=x=>x;'+code+
      ';const row=Array.from({length:7},(_,i)=>[{kind:"paragraph",rtl:true,runs:[{text:"שלום מסמך טבלה "+i}]}]);'+
      'const d={kind:"word",paper:{width:794,height:1123,top:60,right:60,bottom:60,left:60},blocks:[{kind:"table",columns:[150,150,150,150,150,150,150],rows:[row,row,row]},{kind:"paragraph",pageBreak:true,runs:[{text:"Second page"}]}]};'+
      'fileShowPreview(d,{id:"test",name:"Hebrew.docx"});const s=fileReaderState,table=s.paper.querySelector("table"),before={pageWidth:s.paper.offsetWidth,tableWidth:table.offsetWidth,pages:s.pages,frameWidth:s.frame.offsetWidth,viewportWidth:s.viewport.clientWidth,visible:s.frame.offsetHeight<=s.viewport.clientHeight,dialog:!!fileReader.open};'+
      'fileReaderPage(1);before.next=s.index===1&&s.paper.textContent.includes("Second page");s.zoom=2;fileReaderLayout();before.zoom=s.frame.offsetWidth>0;fileClosePreview();before.closed=!document.querySelector(".pc-file-reader");return before;})()';
    const result=await send('Runtime.evaluate',{expression,returnByValue:true});assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));
    const v=result.result.value;assert.equal(v.pageWidth,794);assert(v.tableWidth>600,'Word table was squeezed to handset width');assert.equal(v.pages,2);assert(v.frameWidth<=v.viewportWidth&&v.visible&&v.dialog&&v.next&&v.zoom&&v.closed,JSON.stringify(v));
  }
  console.log('PASS: fixed-width Word page reader on narrow phones, page navigation and cleanup');
}

async function inspectAiDocuments(send){
  const code=fs.readFileSync(path.join(__dirname,'phone/js/ai-documents.js'),'utf8');
  for(const [locale,width] of [['he',320],['en',390]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:740,deviceScaleFactor:1,mobile:true});
    const tree=await send('Page.getFrameTree');
    await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
    const expression='(()=>{const phoneLocale='+JSON.stringify(locale)+', testWidth='+width+';'+
      `const $=id=>document.getElementById(id),phoneT=x=>x, location={protocol:'https:',origin:'https://fixture.example.invalid'};
      const ws={directGuarded:true}, fileVisible=()=>true, filePending=null, fileFavorites=new Set(['fixture']),fileView=null,fileStack=[];
      const calls=[],grants=[];let identity='owner-context',n=0;
      const commandIdentity=()=>identity,reqId=()=>String(++n),rawCmd=(cmd,params)=>(calls.push({cmd,params}),true),fileStatus=()=>{};
      const fileRequest=(...args)=>grants.push(args);
      function fileNode(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;}
      function fileButton(label,fn){const e=fileNode('button','secondary',label);e.type='button';e.onclick=fn;return e;}`+code+
      `;document.documentElement.lang=phoneLocale;document.documentElement.dir=phoneLocale==='he'?'rtl':'ltr';
      document.body.dataset.view='pc';document.querySelectorAll('.view').forEach(v=>v.hidden=v.id!=='v-pc');
      $('app').dataset.has='1';$('app').hidden=false;$('pcFiles').hidden=false;
      aiDocsSource({id:'fixture',name:'Work shifts.docx'});
      const select=$('aiDocsEditor').querySelector('select');
      select.value='schedule';select.onchange();
      const fieldset=$('aiDocsEditor').querySelector('fieldset fieldset');
      const [weekly,employee,reception,technician]=fieldset.querySelectorAll('input[type=text]');
      employee.value='אופיר';reception.value='קבלה, דלפק';technician.value='טכנאי';
      const live=Array.from($('aiDocsEditor').querySelectorAll('input[type=checkbox]')).at(-2);
      const unknownDisabled=live.disabled;
      aiDocsPermission(false);const explicitlyDisabled=live.disabled;
      aiDocsPermission(true);const nameAllowsLive=!live.disabled;
      weekly.value='Roster ';weekly.oninput();const savedOnly=live.disabled;
      weekly.value='Work shifts';weekly.oninput();const exactAllowsLive=!live.disabled;
      live.click();
      const create=$('aiDocsEditor').querySelector('button');
      const consent=Array.from($('aiDocsEditor').querySelectorAll('input[type=checkbox]')).at(-1);
      const disabledInitially=create.disabled;create.click();
      const noShareWithoutConsent=grants.length===0&&calls.length===0;
      consent.click();create.click();
      const grant=grants[0]?.at(-1);
      const localFirst=grants[0]?.[0]==='ai_authorize'&&grants[0]?.[1]==='fixture'&&calls.length===0;
      aiDocsAuthorized({mode:'document',source:'a'.repeat(32)},grant);
      const mismatchedGrantRejected=calls.length===0&&!create.disabled&&!!$('aiDocsStatus').textContent;
      aiDocsRequest('list');
      const listRequest=calls[0]?.params;
      create.click();
      const retryGrant=grants[1]?.at(-1);
      aiDocsAuthorized({mode:'schedule',source:'a'.repeat(32)},retryGrant);
      const request=calls[1]?.params;
      const createWhileListPending=request?.action==='create'&&listRequest?.action==='list';
      aiDocsReceive({request:request?.request,error:'AI document storage is not configured on this relay.'});
      const relayErrorShown=!create.disabled&&$('aiDocsStatus').textContent===aiT('AI document storage is not configured on this relay.');
      aiDocsReceive({request:listRequest?.request,shares:[]});
      const lateListKeepsError=$('aiDocsStatus').textContent===aiT('AI document storage is not configured on this relay.');
      create.click();
      aiDocsAuthorized({mode:'schedule',source:'a'.repeat(32)},grants[2]?.at(-1));
      const finalRequest=calls.at(-1)?.params;
      const expectedUrl='https://fixture.example.invalid/ai/v1/'+ 'b'.repeat(43);
      aiDocsReceive({request:finalRequest?.request,share:{id:'c'.repeat(32),mode:'schedule'},url:expectedUrl});
      const copyField=$('aiDocsLinks').querySelector('input[readonly]');
      const rtl=getComputedStyle($('aiDocs')).direction;
      const bounds=$('aiDocs').getBoundingClientRect();
      const fieldBounds=copyField?.getBoundingClientRect();
      const copy=copyField?.value===expectedUrl&&copyField?.dir==='ltr';
      const fits=bounds.width>0&&bounds.left>=-1&&bounds.right<=testWidth+1&&fieldBounds?.left>=-1&&fieldBounds?.right<=testWidth+1&&document.documentElement.scrollWidth<=testWidth+1;
      const scheduleVisible=!fieldset.hidden&&employee.required&&fieldset.textContent.includes(phoneLocale==='he'?'שם העובד':'Employee name');
      const sync=$('aiDocsLinks').querySelector('[data-ai-sync]');
      const syncStatus=()=>$('aiDocsLinks').querySelector('[data-ai-sync-status]').textContent;
      sync.click();const pendingSync=calls.at(-1)?.params;
      const syncPending=sync.disabled&&pendingSync.action==='sync_now'&&pendingSync.id==='c'.repeat(32)
        &&syncStatus()===aiT('Synchronizing document…');
      aiDocsReceive({request:pendingSync.request,error:'Windows companion is offline.'});
      const syncFailure=!sync.disabled&&syncStatus()===aiT('Windows companion is offline.');
      sync.click();
      aiDocsReceive({request:calls.at(-1)?.params.request,synced:true,changed:false});
      const syncComplete=syncStatus()===aiT('Document is up to date. No changes found.');
      aiDocsClear();
      const cleared=$('aiDocs').hidden&&!$('aiDocs').querySelector('input')&&aiDocIssued===null;
      return {syncPending,syncFailure,syncComplete,disabledInitially,noShareWithoutConsent,localFirst,mismatchedGrantRejected,request,copy,fits,scheduleVisible,savedOnly,rtl,cleared,unknownDisabled,explicitlyDisabled,nameAllowsLive,exactAllowsLive,createWhileListPending,relayErrorShown,lateListKeepsError,bounds:[bounds.left,bounds.right,document.documentElement.scrollWidth]};})()`;
    const result=await send('Runtime.evaluate',{expression,returnByValue:true});
    assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));
    const v=result.result.value;
    for(const f of ['syncPending','syncFailure','syncComplete','disabledInitially','noShareWithoutConsent','localFirst','mismatchedGrantRejected','copy','fits','scheduleVisible','savedOnly','cleared','unknownDisabled','explicitlyDisabled','nameAllowsLive','exactAllowsLive','createWhileListPending','relayErrorShown','lateListKeepsError'])
      assert.equal(v[f],true,f+': '+JSON.stringify(v));
    assert.equal(v.rtl,locale==='he'?'rtl':'ltr');
    assert.equal(v.request.action,'create');
    assert.equal(v.request.source,'a'.repeat(32));
    assert.equal(v.request.consent,true);
    assert.equal(v.request.employee,'אופיר');
    assert.equal(v.request.weeklyPrefix,'');
    assert.equal(v.request.allowUnsaved,true);
    assert.deepEqual(v.request.aliases['קבלה'],['קבלה','דלפק']);
  }
  console.log('PASS: mobile AI document sharing, explicit consent and native grant, copy field cleanup, Hebrew RTL and narrow layout');
}


async function inspectAiLinkVault(send){
  const http=require('node:http');
  const code=fs.readFileSync(path.join(__dirname,'phone/js/ai-link-wallet.js'),'utf8');
  const endpoint=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Link vault fixture</title>');});
  await listenFixture(endpoint);
  const url='http://127.0.0.1:'+endpoint.address().port;
  try{
    async function page(){
      await send('Page.navigate',{url});
      for(let i=0;i<80;i++){
        const r=await send('Runtime.evaluate',{expression:'location.origin',returnByValue:true}).catch(()=>null);
        if(r?.result?.value===url)return;
        await delay(40);
      }
      throw Error('Vault fixture did not load');
    }
    async function run(body){
      const result=await send('Runtime.evaluate',{expression:'(async()=>{'+code+';'+body+'})()',awaitPromise:true,returnByValue:true});
      assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    const fixture={id:'a'.repeat(32),version:'f'.repeat(24),url:url+'/ai/v1/'+'b'.repeat(43)};
    const init='const item='+JSON.stringify(fixture)+';const row={id:item.id,linkVersion:item.version};';
    await page();
    assert.equal(await run(init+`await aiLinkKeep('fixture-owner',item);return (await aiLinkScope('fixture-owner')).key.extractable;`),false);
    await page();
    assert.deepEqual(await run(init+`
      const current=await aiLinkRecall('fixture-owner',row);
      const foreign=await aiLinkRecall('different-owner',row);
      const rotated=await aiLinkRecall('fixture-owner',{...row,linkVersion:'0'.repeat(24)});
      await aiLinkForget('fixture-owner',row.id);
      return [current,foreign,rotated,await aiLinkRecall('fixture-owner',row)];
    `),[fixture.url,null,null,null]);
    console.log('PASS: encrypted phone link vault survives reload, isolates owners, respects rotation and removes revoked URLs');
  }finally{await closeFixture(endpoint);}
}

async function inspectPasswordVaultUi(send){
  const http=require('node:http');
  const source=fs.readFileSync(path.join(__dirname,'phone/js/password-vault.js'),'utf8');
  const endpoint=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});
  await listenFixture(endpoint);
  const url='http://localhost:'+endpoint.address().port;
  let authenticatorId;
  try{
    await send('Page.navigate',{url});
    for(let i=0;i<120;i++){const r=await send('Runtime.evaluate',{expression:"location.origin+'|'+Boolean(document.getElementById('settings'))",returnByValue:true}).catch(()=>null);if(r?.result?.value===url+'|true')break;await delay(40);}
    await send('WebAuthn.enable');
    ({authenticatorId}=await send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}}));
    const body=`const $=id=>document.getElementById(id),phoneHebrew={},phoneT=x=>phoneHebrew[x]||x,toast=()=>{};
      let guest=false,phonePaused=false;const getToken=()=>guest?'':'test-owner',getCode=()=>guest?'':'test-auth',getDevice=()=>guest?'test-guest':'';
      const commandIdentity=()=>guest?'guest':'owner';
      const messages=[];let testHandler=()=>{},endpointError='';
      const ws={readyState:1,phoneAuthed:true,directGuarded:true,send:raw=>{messages.push(raw);void testHandler(JSON.parse(raw)).catch(e=>{endpointError=e.message;});}};
      `+source+`
      const seed=crypto.getRandomValues(new Uint8Array(32)),code=passwordVaultEncode(seed);seed.fill(0);
      const keys=await passwordVaultKeys(code,'companion'),sample='fictional-ui-fixture';
      let enrolled=false,available=false,pairing=true,copy=null,credentialId=null,publicKey=null,challenge=null,wrongOrigin=false,accepted=0,noCopy=false;
      const equal=(a,b)=>passwordVaultEncode(a)===passwordVaultEncode(b);
      function derToRaw(der){
        if(der[0]!==0x30||der[1]!==der.length-2)throw Error('Invalid DER');
        let i=2;const raw=new Uint8Array(64);
        for(let j=0;j<2;j++){if(der[i++]!==2)throw Error('Invalid DER');let n=der[i++];let v=der.slice(i,i+n);i+=n;if(v.length>32&&v[0]===0)v=v.slice(1);if(v.length>32)throw Error('Invalid DER');raw.set(v,(j+1)*32-v.length);}
        if(i!==der.length)throw Error('Invalid DER');return raw;
      }
      async function verifyAssertion(proof,expectedId,key){
        if(!proof||proof.credentialId!==expectedId)throw Error('Credential mismatch');
        const clientData=passwordVaultDecode(proof.clientDataJSON,4096),authData=passwordVaultDecode(proof.authenticatorData,2048),sig=passwordVaultDecode(proof.signature,80);
        const client=JSON.parse(passwordText.decode(clientData));
        if(client.type!=='webauthn.get'||client.challenge!==challenge||client.origin!==location.origin||client.crossOrigin===true||authData.length!==37||(authData[32]&5)!==5)throw Error('Invalid assertion');
        const rp=await crypto.subtle.digest('SHA-256',passwordUtf8.encode(location.hostname));
        if(!equal(authData.slice(0,32),rp))throw Error('Invalid RP hash');
        const imported=await crypto.subtle.importKey('spki',passwordVaultDecode(key,512),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
        const hash=await crypto.subtle.digest('SHA-256',clientData),input=new Uint8Array(authData.length+32);input.set(authData);input.set(new Uint8Array(hash),authData.length);
        if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},imported,derToRaw(sig),input))throw Error('Signature invalid');
      }
      testHandler=async m=>{
        const answer={type:'password_vault_result',request:m.request,target:m.target};
        if(m.action==='status'){passwordVaultReceive({...answer,available,connected:true,enrolled,pairing},ws);return;}
        if(m.action==='challenge'){challenge=passwordVaultEncode(crypto.getRandomValues(new Uint8Array(32)));passwordVaultReceive({...answer,challenge,origin:wrongOrigin?'https://foreign.invalid':location.origin,...(m.operation==='enroll'?{}:{credentialId})},ws);return;}
        if(m.challenge!==challenge)throw Error('Challenge mismatch');
        const clear=await passwordVaultDecrypt(keys.auth,m.iv,m.data,passwordVaultAAD(m.target,m.operation,m.challenge,'request'),6144);
        const payload=JSON.parse(passwordText.decode(clear));clear.fill(0);
        let response={ok:true};
        if(m.operation==='enroll'){await verifyAssertion(payload.assertion,payload.credentialId,payload.publicKey);credentialId=payload.credentialId;publicKey=payload.publicKey;enrolled=true;pairing=false;}
        else {await verifyAssertion(payload.assertion,credentialId,publicKey);
          if(m.operation==='recover'||m.operation==='change'){
            if(payload.password!==sample)throw Error('Unexpected reset password');
            noCopy=payload.copyIv===''&&payload.copyData==='';
            available=!noCopy;
            if(available){copy={copyIv:payload.copyIv,copyData:payload.copyData};}
          }else if(m.operation==='reveal'){if(!available||!copy)throw Error('No copy');response=copy;}
          else if(m.operation==='disable'){enrolled=available=false;copy=null;}
        }
        accepted++;
        const data=await passwordVaultEncrypt(keys.auth,passwordUtf8.encode(JSON.stringify(response)),passwordVaultAAD(m.target,m.operation,m.challenge,'response'));
        passwordVaultReceive({...answer,challenge,...data},ws);
      };
      document.documentElement.lang='he';document.documentElement.dir='rtl';
      $('passwordsSec').hidden=false;$('passwordsSec').open=true; $('settings').showModal();
      passwordUiOpen();await new Promise(r=>setTimeout(r,10));
      const p=passwordUiPanels.get('companion'),initial=p.pairing&&p.connected&&!p.enroll.disabled&&p.reveal.disabled&&p.recover.disabled&&!p.saveCopy.checked;
      p.code.value=code;await passwordUiRun('companion','enroll');
      const record=await passwordPairingRecord('owner','companion','get');
      const paired=accepted===1&&p.enrolled&&!p.pairing&&p.reveal.disabled&&!p.recover.disabled&&record.credentialId===credentialId&&!record.auth.extractable&&!record.vault.extractable&&p.code.value==='';
      const scope=!(await passwordPairingRecord('other-owner','companion','get'))&&!(await passwordPairingRecord('owner','extension','get'));
      p.next.value=p.confirm.value=sample;await passwordUiRun('companion','recover');
      const resetPrivate=accepted===2&&noCopy&&p.enrolled&&!p.available&&p.reveal.disabled;
      p.next.value=p.confirm.value=sample;p.saveCopy.checked=true;await passwordUiRun('companion','change');
      const saved=accepted===3&&p.available&&!p.reveal.disabled&&!p.saveCopy.checked;
      await passwordUiRun('companion','reveal');
      const revealed=accepted===4&&p.value.value===sample&&!p.value.hidden&&p.revealedUntil-Date.now()>29000;
      const onlyCipher=messages.every(x=>!x.includes(sample)&&!x.includes(code));
      p.revealedUntil=Date.now()-1;await new Promise(r=>setTimeout(r,650));
      const hidden=p.value.hidden&&p.value.value===''&&p.copy.hidden;
      wrongOrigin=true;let rejected=false;
      try{await passwordAction('companion','reveal');}catch{rejected=true;}
      const originBlocked=rejected&&accepted===4;wrongOrigin=false;
      // Simulate a user cancelling the native picker. No execute envelope may leave the phone.
      const beforeCancel=messages.length,originalGet=navigator.credentials.get;
      Object.defineProperty(navigator.credentials,'get',{configurable:true,value:async()=>{throw new DOMException('User cancelled','NotAllowedError');}});
      let cancelled=false;try{await passwordAction('companion','reveal');}catch(e){cancelled=e.message==='Passkey verification failed';}
      delete navigator.credentials.get;
      if(navigator.credentials.get!==originalGet)throw Error('WebAuthn restoration failed');
      const cancelBlocked=cancelled&&accepted===4&&messages.length===beforeCancel+1&&JSON.parse(messages.at(-1)).action==='challenge';
      await passwordUiRun('companion','disable');
      const disabled=accepted===5&&!p.enrolled&&!(await passwordPairingRecord('owner','companion','get'));
      const count=messages.length;guest=true;passwordUiLeave();
      await passwordUiRun('companion','reveal');const guestBlocked=messages.length===count&&!passwordUiAllowed()&&p.reveal.disabled;
      return {initial,paired,scope,resetPrivate,saved,revealed,onlyCipher,hidden,originBlocked,cancelBlocked,disabled,guestBlocked,translated:$('passwordPanel-companion').textContent.includes('סיסמת Windows Companion'),endpointOk:endpointError===''};
    `;
    const r=await send('Runtime.evaluate',{expression:'(async()=>{'+body+'})()',awaitPromise:true,returnByValue:true,userGesture:true});
    assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));
    for(const [name,value] of Object.entries(r.result.value))assert.equal(value,true,name);
    console.log('PASS: Chromium virtual WebAuthn (real signed ES256 assertions): pair, local keys, recovery opt-in/out, encrypted reveal, timeout, wrong-origin and guest rejection, Hebrew UI');
  }finally{if(authenticatorId)await send('WebAuthn.removeVirtualAuthenticator',{authenticatorId}).catch(()=>{});await send('WebAuthn.disable').catch(()=>{});await closeFixture(endpoint);}
}
