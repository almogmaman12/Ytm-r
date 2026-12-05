'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {spawn}=require('node:child_process'),WS=require('../server/node_modules/ws');
const out=path.resolve(process.argv[2]||'site-dist'),delay=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser','/opt/google/chrome/chrome'].find(x=>x&&fs.existsSync(x));
assert(chrome,'Chromium is required; do not publish fabricated screenshots.');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-demo-'));
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),name=u.pathname==='/'?'demo-app.html':u.pathname.slice(1);if(!['demo-app.html','demo.html','style.css','social-card.html'].includes(name)&&!/^screenshots\/[a-z-]+\.png$/.test(name)){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':name.endsWith('.png')?'image/png':name.endsWith('.css')?'text/css':'text/html; charset=utf-8'});res.end(fs.readFileSync(path.join(out,name)));});
(async()=>{
 let child,socket;
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  child=spawn(chrome,['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  let port;for(let i=0;i<200;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break;}catch{await delay(100);}}
  assert(port,'Chrome failed to start');
  const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WS(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
  await new Promise((r,j)=>{socket.once('open',r);socket.once('error',j);});
  let id=0;const pending=new Map(),external=[];
  socket.on('message',raw=>{const m=JSON.parse(raw);if(m.method==='Network.responseReceived'&&/^https?:/.test(m.params.response.url)&&!m.params.response.url.startsWith(origin+'/'))external.push(m.params.response.url);if(!pending.has(m.id))return;const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}));});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
  const until=async(expr)=>{for(let i=0;i<100;i++){if(await evaluate(expr))return;await delay(100);}throw Error('Timed out waiting for '+expr);};
  const shot=async(name)=>{await evaluate('window.scrollTo(0,0)');await delay(250);const png=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,'screenshots',name+'.png'),Buffer.from(png.data,'base64'));};
  await send('Page.enable');await send('Network.enable');await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await send('Page.navigate',{url:origin+'/demo-app.html'});
  await until('window.__demoReady===true');
  await evaluate('setView("playing")');await until('$("title").textContent==="Midnight Drive"');await shot('playing');
  await evaluate('$("toggle").click()');await until('last.playing===false');await shot('paused');
  await evaluate('cmd("next")');await until('$("title").textContent==="Night Lights"');await shot('next');
  await evaluate('cmd("volume",35)');await until('Number($("vol").value)===35');
  await evaluate('setView("search");$("q").value="Midnight";$("searchForm").requestSubmit()');await until('$("results").textContent.includes("Midnight Drive")');await shot('search');
  await evaluate('setView("library")');await until('$("libList").textContent.includes("Midnight Drive")');await shot('library');
  await evaluate('setView("queue")');await shot('queue');
  await evaluate('setView("pc")');await until('$("pcResults").textContent.includes("Quick access")');await shot('pc');
  await evaluate('selectPcSection("files");fileRequest("roots")');await until('$("pcFilesRoots").textContent.includes("Desktop")');
  await evaluate('$("pcFilesRoots").querySelector("button").click()');await until('$("pcFilesList").textContent.includes("Project overview.docx")');await shot('files');
  await evaluate('fileRequest("preview","document",0,demoFiles[1])');await until('!!fileReaderState&&fileReader.open');await shot('document');await evaluate('fileClosePreview()');
  await evaluate('setView("playing");$("calendarBtn").click()');await until('$("calendarDlg").open&&calItems().length===3');await shot('calendar');await evaluate('$("calendarDlg").close()');
  await evaluate('openListening()');await until('$("listeningDlg").open&&!!$("listeningMetrics").querySelector(".insight-ring")');await shot('listening');await evaluate('$("listeningDlg").close()');
  await evaluate('$("settingsBtn").click()');await until('$("settings").open');await shot('settings');
  assert.deepEqual(external,[],'Public demo loaded external resources');
  // The social card is a composition of actual captures, not a recreated UI.
  fs.writeFileSync(path.join(out,'social-card.html'),fs.readFileSync(path.join(__dirname,'social-card.html'),'utf8'));
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:640,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await send('Page.navigate',{url:origin+'/social-card.html'});
  await until('document.readyState==="complete"&&document.images.length===3&&[...document.images].every(i=>i.complete&&i.naturalWidth>0)');
  const social=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  const socialBytes=Buffer.from(social.data,'base64');
  assert.equal(socialBytes.readUInt32BE(16),1280);assert.equal(socialBytes.readUInt32BE(20),640);
  fs.writeFileSync(path.join(out,'social-preview.png'),socialBytes);
  // Read actual PNG captures back through Chromium at a smaller display size,
  // then encode the resulting pixels as an animated GIF. No external encoder.
  const frames=[],gifWidth=320,gifHeight=Math.round(844*gifWidth/390);
  for(const name of ['playing','paused','next','search','library','queue','pc','files','document','calendar','listening']){
    const script='(async()=>{const img=new Image();img.src='+JSON.stringify('screenshots/'+name+'.png')+';await img.decode();const c=document.createElement("canvas");c.width='+gifWidth+';c.height='+gifHeight+';const x=c.getContext("2d");x.drawImage(img,0,0,c.width,c.height);const bytes=x.getImageData(0,0,c.width,c.height).data;let raw="";for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(raw)})()';
    frames.push(Buffer.from(await evaluate(script),'base64'));
  }
  require('./gif.cjs').writeGif(path.join(out,'walkthrough.gif'),gifWidth,gifHeight,frames,200);
  assert(fs.statSync(path.join(out,'walkthrough.gif')).size>1000,'Animated preview missing');
  console.log('PASS: social preview and animated walkthrough built from actual screenshot sequence.');
  console.log('PASS: real phone app, simulated playback, search, library, PC, files, calendar and insights; screenshots from Chromium.');
 }finally{
  if(socket)socket.close();if(child)child.kill();server.close();await delay(300);try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});}catch{}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
