
let directSession=null,directNext=0,directUnavailable=false;
function directPreference(){return !!getToken()&&!!getCode()&&phoneRead('directPlayback','0')==='1';}
function directReady(){
  const p=directSession;return !!p&&p.socket===ws&&ws?.readyState===1&&ws.phoneAuthed&&ws.directGuarded&&!phonePaused&&$('app').dataset.pc==='on'&&p.pc.connectionState==='connected'&&p.channel.readyState==='open'&&Date.now()-lastRx<65000;
}
function directDraw(){
  $('directConnectionCard').hidden=!getToken();$('directEnabled').checked=directPreference();
  $('directStatus').textContent=phoneT(directReady()?'Direct playback connected':directSession?'Checking direct connection…':directUnavailable&&directPreference()?'Direct unavailable; using relay':'Using relay');
}
function directStop(notify=true){
  const p=directSession;directSession=null;
  if(p){clearTimeout(p.timer);try{p.pc.close();}catch{}if(notify&&p.socket===ws&&ws?.readyState===1)try{ws.send(JSON.stringify({type:'direct_close',id:p.id}));}catch{}}
  directDraw();
}
function directFail(p){if(directSession===p){directUnavailable=true;directNext=Date.now()+60000;directStop();}}
function directGather(pc){return new Promise(resolve=>{
  if(pc.iceGatheringState==='complete')return resolve();
  const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve();};
  const check=()=>{if(pc.iceGatheringState==='complete')finish();};const timer=setTimeout(finish,4500);pc.addEventListener('icegatheringstatechange',check);
});}
async function directTick(){
  directDraw();
  if(!directPreference()||!ws?.phoneAuthed||!ws.directGuarded||ws.readyState!==1||phonePaused||$('app').dataset.pc!=='on'||Date.now()-lastRx>=65000){if(directSession)directStop();return;}
  if(document.hidden||directSession||Date.now()<directNext)return;
  if(typeof RTCPeerConnection!=='function'){directUnavailable=true;directDraw();return;}
  directNext=Date.now()+60000;
  let pc,channel;try{pc=new RTCPeerConnection({iceServers:[]});channel=pc.createDataChannel('ytmr-playback-v1');}catch{try{pc?.close();}catch{}directUnavailable=true;directDraw();return;}
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  const p={pc,channel,id,socket:ws,timer:null,receipts:new Set()};directSession=p;directUnavailable=false;directDraw();
  const fail=()=>directFail(p);p.timer=setTimeout(()=>{if(!directReady())fail();},15000);
  pc.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(pc.connectionState))fail();else directDraw();};
  channel.onopen=()=>{clearTimeout(p.timer);directDraw();};channel.onclose=fail;channel.onerror=fail;
  channel.onmessage=ev=>{if(!directReady()||directSession!==p||typeof ev.data!=='string'||ev.data.length>256)return;let m;try{m=JSON.parse(ev.data);}catch{return;}if(m?.type==='command_receipt'&&m.status==='received'&&p.receipts.delete(m.request))commandReceive(m);};
  try{await pc.setLocalDescription(await pc.createOffer());await directGather(pc);if(directSession!==p||ws!==p.socket||ws.readyState!==1)return fail();ws.send(JSON.stringify({type:'direct_offer',id,sdp:pc.localDescription.sdp}));}catch{fail();}
}
function directSignal(m,socket){const p=directSession;if(!p||p.socket!==socket||m.id!==p.id)return;if(m.type==='direct_close')return directFail(p);if(typeof m.sdp!=='string'||m.sdp.length>10000||p.pc.signalingState!=='have-local-offer')return;p.pc.setRemoteDescription({type:'answer',sdp:m.sdp}).catch(()=>directFail(p));}
function directSend(cmd,value,receipt,expiresAt){
  if(!directPreference()||!directReady()||!['play','pause','toggle','next','previous','volume','seek'].includes(cmd))return false;
  if(cmd==='volume'&&(!Number.isFinite(value)||value<0||value>100)||cmd==='seek'&&(!Number.isFinite(value)||value<0||value>864000))return false;
  const p=directSession;if(p.channel.bufferedAmount>8192)return false;
  try{p.channel.send(JSON.stringify({type:'cmd',cmd,value,receipt,expiresAt}));p.receipts.add(receipt);if(p.receipts.size>512)p.receipts.delete(p.receipts.values().next().value);return true;}catch{directFail(p);return false;}
}
$('directEnabled').onchange=()=>{const enabled=$('directEnabled').checked;if(enabled&&(!getToken()||!getCode()||!confirm(phoneT('Allow encrypted direct playback? Your trusted relay will exchange local network connection candidates.')))){$('directEnabled').checked=false;return;}phoneWrite('directPlayback',enabled?'1':'0');directNext=0;directUnavailable=false;if(!enabled)directStop();else directTick().catch(()=>{});};
setInterval(()=>directTick().catch(()=>{}),5000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)directTick().catch(()=>{});});
