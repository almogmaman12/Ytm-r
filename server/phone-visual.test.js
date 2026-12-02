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
const html=fs.readFileSync(path.join(__dirname,'public/index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-phone-'));
const child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
async function connect(){
  let port;
  for(let i=0;i<100;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break;}catch{await delay(100);}}
  assert(port,'Chrome did not start');
  const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  let id=0;const pending=new Map();
  socket.on('message',raw=>{const m=JSON.parse(raw);if(!pending.has(m.id))return;const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(Error(m.error.message)):resolve(m.result);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}));});
  return {send,socket};
}
function inspect(width){
  const $=id=>document.getElementById(id), issues=[];
  const show=id=>{$(id).hidden=false;};
  const inside=(el,name)=>{const b=el.getBoundingClientRect();if(b.width&& (b.left < -2 || b.right>width+2))issues.push(name+' outside viewport: '+Math.round(b.left)+'..'+Math.round(b.right));};
  const row=()=>'<li><div class="th"></div><div class="txt"><div class="t">A long track title in the music library</div><div class="s">Artist name and album</div></div><div class="acts3"><button class="act">+</button><button class="act">+</button><button class="act">…</button></div></li>';
  const ids=['dashboard','playing','search','library','queue','pc'];
  show('app');show('pcNav');show('calendarBtn');$('app').dataset.pc='on';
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
    if(document.documentElement.scrollWidth>width+2)issues.push(name+' document scroll width '+document.documentElement.scrollWidth);
    for(const el of view.querySelectorAll('.controls button,.pc-switch button,#kinds button,.acts3 button,.phone-page-head button')){if(el.getClientRects().length)inside(el,name+' control');}
  }
  $('v-pc').hidden=true;show('v-playing');
  // Calendar, settings and secondary dialogs exercise their actual shell sizes.
  for(const dlg of document.querySelectorAll('dialog')){
    if(dlg.id==='calendarDlg'){
      $('calendarDays').dataset.mode='month';
      $('calendarDays').innerHTML=Array.from({length:35},(_,i)=>'<button class="cal-day"><strong>'+(i%31+1)+'</strong></button>').join('');
    }
    dlg.showModal();inside(dlg,dlg.id);
    if(dlg.getBoundingClientRect().height>innerHeight+2)issues.push(dlg.id+' taller than viewport');
    dlg.close();
  }
  return {width,innerWidth,issues};
}
(async()=>{
  let connection;
  try{
    connection=await connect();const {send}=connection;
    await send('Page.enable');await send('Runtime.enable');
    for(const [width,height] of [[320,640],[360,740],[390,844],[430,932]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      const tree=await send('Page.getFrameTree');
      await send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
      const reply=await send('Runtime.evaluate',{expression:'('+inspect.toString()+')('+width+')',returnByValue:true});
      assert(!reply.exceptionDetails,JSON.stringify(reply.exceptionDetails));
      const result=reply.result.value;assert.deepEqual(result.issues,[],JSON.stringify(result));
      console.log('PASS: phone shell and dialog layout at '+width+' × '+height);
    }
  }finally{connection?.socket.close();child.kill();await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve);});fs.rmSync(profile,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
