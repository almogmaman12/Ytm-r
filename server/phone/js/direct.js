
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

/* Non-invasive preflight only. A separate authenticated socket is never
   assigned to ws or used to execute commands. No PC code is transmitted. */
let backupProbe=null;
function backupOrigin(raw){
  try{const u=new URL(String(raw).trim());if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||u.origin===location.origin)return '';return u.origin;}catch{return '';}
}
$('backupRelayUrl').value=phoneRead('backupRelayOrigin','');
$('backupRelayUrl').oninput=()=>{$('backupRelayStatus').textContent=phoneT('Not tested');};
$('backupRelayTest').onclick=async()=>{
  if(backupProbe)return;
  const origin=backupOrigin($('backupRelayUrl').value),ownerToken=getToken(),code=getCode();
  const status=s=>{$('backupRelayStatus').textContent=phoneT(s);};
  if(!origin)return status('Enter a different trusted HTTPS relay origin.');
  if(!ownerToken||!code||!ws?.phoneAuthed||!ws.directGuarded)return status('Connect as owner with strong codes first.');
  if(!confirm('Only continue if you own or trust '+origin+'. The backup receives your room token and a challenge proof. This will not change your current connection.'))return;
  let candidate;try{const u=new URL('/ws',origin);u.protocol='wss:';u.searchParams.set('role','phone');u.searchParams.set('token',ownerToken);candidate=new WebSocket(u);}catch{return status('Backup connection could not start.');}
  const probe={socket:candidate,challenge:false,finished:false,timer:null,pc:false};backupProbe=probe;$('backupRelayTest').disabled=true;status('Testing backup relay…');
  function finish(message,ok=false){
    if(probe.finished)return;probe.finished=true;clearTimeout(probe.timer);if(backupProbe===probe)backupProbe=null;
    $('backupRelayTest').disabled=false;try{candidate.close();}catch{}
    if(backupOrigin($('backupRelayUrl').value)!==origin)return status('Not tested');
    if(ok)phoneWrite('backupRelayOrigin',origin);
    status(message);
  }
  probe.timer=setTimeout(()=>finish('Backup did not authenticate in time.'),25000);
  candidate.onmessage=async ev=>{
    if(probe.finished)return;
    let m;try{m=JSON.parse(ev.data);}catch{return;}
    if(m?.type==='challenge'){
      if(probe.challenge||typeof m.nonce!=='string'||!/^[a-f0-9]{32}$/.test(m.nonce))return finish('Invalid backup authentication challenge.');
      probe.challenge=true;
      try{
        const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(code),{name:'HMAC',hash:'SHA-256'},false,['sign']);
        const sig=await crypto.subtle.sign('HMAC',key,enc.encode(ownerToken+'|phone|'+m.nonce));
        const proof=Array.from(new Uint8Array(sig),x=>x.toString(16).padStart(2,'0')).join('');
        if(!probe.finished&&getToken()===ownerToken&&getCode()===code&&candidate.readyState===1)candidate.send(JSON.stringify({type:'auth',proof}));else finish('Backup test cancelled.');
      }catch{finish('Could not authenticate backup securely.');}
    }else if(m?.type==='pc_status'){probe.pc=m.online===true;}
    else if(m?.type==='authed'){
      if(!probe.challenge||m.guarded!==true||m.calendar!==true||getToken()!==ownerToken||getCode()!==code)return finish('Backup is not using the required guarded owner configuration.');
      finish(probe.pc?'Backup authentication passed; playback is connected. Failover is not active.':'Backup authentication passed. No playback PC connected there. Failover is not active.',true);
    }
  };
  candidate.onerror=()=>finish('Backup connection failed.');
  candidate.onclose=()=>finish('Backup closed before authentication completed.');
};
