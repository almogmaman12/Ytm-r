
// New-user guide: entirely optional, no credentials persisted or sent by this wizard.
// Reuse the existing owner/guest connection flows and their authentication checks.
let setupGuidePage=0,setupGuideGeneration=0;
const setupGuideRoutes={owner:['choose','relay','chrome','windows','connect'],basic:['choose','relay','chrome','connect'],ota:['choose','relay','chrome','connect'],existing:['choose','connect'],guest:['choose','connect']};
function setupGuideMode(){return $('setupGuideDlg').querySelector('input[name=setupGuideMode]:checked')?.value||'owner';}
function setupGuideDraw(){
  const mode=setupGuideMode(),route=setupGuideRoutes[mode],step=route[setupGuidePage]||'choose',configured=!!(getToken()||getDevice());
  $('setupGuideStep').textContent=phoneT('Step '+(setupGuidePage+1)+' of '+route.length);
  $('setupGuideHeading').textContent=phoneT(['Set up YTM Remote','Your relay','Connect Chrome','Windows companion','Connect your phone'][['choose','relay','chrome','windows','connect'].indexOf(step)]);
  $('setupGuideDlg').querySelectorAll('[data-guide-step]').forEach(el=>el.hidden=el.dataset.guideStep!==step);
  $('setupGuideProgress').replaceChildren(...route.map((_,i)=>{const bar=document.createElement('i');bar.dataset.done=String(i<=setupGuidePage);return bar;}));
  $('setupGuideBack').textContent=phoneT(setupGuidePage?'Back':'Cancel');
  $('setupGuideNext').textContent=phoneT(step==='connect'?(configured?'Finish':'Continue to connection'):step==='windows'?'Continue / skip':'Next');
  $('setupGuideOrigin').textContent=location.origin;
  $('setupGuideBasicDownload').hidden=mode!=='basic';
  $('setupGuideOtaDownload').hidden=mode==='basic';
  $('setupGuideScriptPermission').textContent=phoneT(mode==='basic'?'Open the extension options and set a local settings password. No User Scripts permission is needed.':'Enable Allow User Scripts where required by Chrome. Open the extension options and set a local settings password.');

  $('setupGuideConnectTitle').textContent=phoneT(mode==='guest'?'Pair your phone':'Connect your phone');
  $('setupGuideConnectText').textContent=phoneT(mode==='guest'?'Ask the owner to open Settings → Phones → Pair another phone. Enter the one-time code on the next screen.':'On the next screen, paste the room token from the Chrome extension. If the relay asks for an access code, use ACCESS_CODE, not PC_CODE.');
  $('setupGuideExistingNote').hidden=!configured;
  $('setupGuideDlg').querySelector('.sheetBody').scrollTop=0;
}
function setupGuideOpen(){
  if($('settings').open)$('settings').close();
  setupGuideGeneration++;setupGuidePage=0;
  const configured=!!(getToken()||getDevice());
  $('setupGuideDlg').querySelector('input[value="'+(configured?'existing':'owner')+'"]').checked=true;
  $('setupGuideRelayStatus').textContent=phoneT('Not checked.');$('setupGuideCheck').disabled=false;
  setupGuideDraw();if(!$('setupGuideDlg').open)$('setupGuideDlg').showModal();
}
function setupGuideFinish(){
  const mode=setupGuideMode(),configured=!!(getToken()||getDevice());
  $('setupGuideDlg').close();
  if(configured)return; // Never replace an existing connection or trigger a PC action.
  if(['basic','ota','owner'].includes(mode)){try{localStorage.setItem('phone_setup_mode',mode);}catch{}}
  if(mode==='guest'){if($('pairBox').hidden)$('pairToggle').click();$('pairInput').focus();}
  else {$('pairBox').hidden=true;$('tokenInput').focus();}
}
$('setupGuideOpen').onclick=$('systemSetupGuide').onclick=setupGuideOpen;
$('setupGuideClose').onclick=()=>$('setupGuideDlg').close();
$('setupGuideDlg').addEventListener('close',()=>{setupGuideGeneration++;});
$('setupGuideDlg').querySelectorAll('input[name=setupGuideMode]').forEach(el=>el.onchange=()=>{setupGuidePage=0;setupGuideDraw();});
$('setupGuideBack').onclick=()=>{if(setupGuidePage===0)$('setupGuideDlg').close();else{setupGuidePage--;setupGuideDraw();}};
$('setupGuideNext').onclick=()=>{const route=setupGuideRoutes[setupGuideMode()];if(setupGuidePage===route.length-1)setupGuideFinish();else{setupGuidePage++;setupGuideDraw();}};
$('setupGuideCopy').onclick=async()=>{try{await navigator.clipboard.writeText(location.origin);$('setupGuideRelayStatus').textContent=phoneT('Relay address copied.');}catch{$('setupGuideRelayStatus').textContent=phoneT('Copy the address shown above.');}};
$('setupGuideCheck').onclick=async()=>{
  const generation=setupGuideGeneration;$('setupGuideCheck').disabled=true;$('setupGuideRelayStatus').textContent=phoneT('Checking…');
  try{const response=await fetch('/healthz',{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!response.ok||(await response.text()).trim()!=='ok')throw Error('health');if(generation===setupGuideGeneration)$('setupGuideRelayStatus').textContent=phoneT('Relay responded. Authentication and PC connections are checked after pairing.');}
  catch{if(generation===setupGuideGeneration)$('setupGuideRelayStatus').textContent=phoneT('Relay unavailable. Check your hosting service or try again.');}
  finally{if(generation===setupGuideGeneration)$('setupGuideCheck').disabled=false;}
};
