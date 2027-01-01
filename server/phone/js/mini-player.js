/* ---------- expandable mini player ---------- */
let expandedSeeking=false,expandedTrack='',expandedGestureTrack='';
let miniMotion=null,miniSuppressClick=0,miniClosing=false,miniTrackIdentity='',miniPlayingState=null;
const miniReducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
function miniAnimate(from,to,duration,done){
  miniMotion?.cancel();miniMotion=null;
  const dlg=$('miniExpanded');
  if(miniReducedMotion()||!dlg.animate){dlg.style.transform=to;done?.();return;}
  dlg.style.transform=to;
  const a=dlg.animate([{transform:from},{transform:to}],{duration,easing:'cubic-bezier(.18,.78,.26,1)'});
  miniMotion=a;a.onfinish=()=>{if(miniMotion===a){miniMotion=null;done?.();}};
}
function miniReset(){
  const dlg=$('miniExpanded');miniMotion?.cancel();miniMotion=null;miniClosing=false;delete dlg.dataset.closing;delete dlg.dataset.moving;dlg.style.transform='';dlg.style.removeProperty('--mini-dim');dlg.style.removeProperty('--mini-blur');$('miniCard').removeAttribute('data-expanded');
}
function openMiniExpanded(offset=0){
  const dlg=$('miniExpanded');if(dlg.open)return;
  miniReset();miniExpandedDraw();miniExpandedNext();dlg.showModal();$('miniCard').dataset.expanded='true';tick();
  const start=Math.max(0,dlg.getBoundingClientRect().height-Math.max(30,Number(offset)||0));
  miniAnimate('translateY('+start+'px) scale(.97)','translateY(0) scale(1)',360,()=>{dlg.style.transform='';});
}
function closeMiniExpanded(immediate=false,after){
  const dlg=$('miniExpanded');if(!dlg.open){after?.();return;}
  if(immediate===true){dlg.close();miniReset();after?.();return;}
  if(miniClosing)return;miniClosing=true;dlg.dataset.closing='true';delete dlg.dataset.moving;
  const from=getComputedStyle(dlg).transform;
  miniAnimate(from==='none'?'translateY(0)':from,'translateY('+(dlg.offsetHeight+24)+'px) scale(.97)',260,()=>{dlg.close();miniReset();after?.();});
}
function miniExpandedDraw(){
  const s=last||{};
  $('expandedTitle').textContent=s.title||phoneT('Nothing playing');$('expandedArtist').textContent=s.artist||'';
  $('expandedArt').style.backgroundImage=s.art?cssUrl(s.art):'';
  const key=phoneTrackKey(s),open=$('miniExpanded').open;if(open&&key!==miniTrackIdentity&&!miniReducedMotion()){for(const id of ['expandedArt','expandedTitle','expandedArtist'])$(id).animate([{opacity:.35,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:260,easing:'ease-out'});}if(open&&miniPlayingState!==null&&miniPlayingState!==!!s.playing&&!miniReducedMotion())$('expandedToggleIcon').parentElement.animate([{transform:'scale(.78)',opacity:.5},{transform:'scale(1)',opacity:1}],{duration:200,easing:'ease-out'});miniTrackIdentity=key;miniPlayingState=!!s.playing;
  $('expandedSource').querySelector('use').setAttribute('href',s.site==='yt'?'#i-srcyt':'#i-srcytm');$('expandedSource').lastChild.textContent=s.site==='yt'?' YouTube':' YouTube Music';$('expandedState').dataset.playing=String(!!s.playing);$('expandedState').lastChild.textContent=protectedPlaybackMode&&protectedPlaybackSeenAt===null?' '+phoneT('Waiting for fresh playback'):s.playing?' Playing':s.title?' Paused':' Ready';
  $('expandedToggleIcon').setAttribute('href',s.playing?'#i-pause':'#i-play');
  $('expandedToggle').setAttribute('aria-label',s.playing?'Pause':'Play');
  $('expandedLike').setAttribute('aria-pressed',String(s.like==='like'));
  $('expandedShuffle').setAttribute('aria-pressed',String(s.shuffle===true));
  $('expandedRepeat').setAttribute('aria-pressed',String(s.repeat==='one'||s.repeat==='all'));
  $('expandedRepeat').setAttribute('aria-label','Repeat: '+(s.repeat||'off'));
  phoneVolume();
}
function miniExpandedTick(pos,duration){
  const el=$('expandedSeek');
  if(expandedSeeking&&expandedTrack!==phoneTrackKey())expandedSeeking=false;
  if(!expandedSeeking){el.max=String(Math.max(1,Math.floor(duration)));el.value=String(Math.floor(pos));$('expandedCurrent').textContent=fmt(pos);}
  el.style.setProperty('--mini-pct',100*Number(el.value)/Math.max(1,Number(el.max))+'%');$('expandedDuration').textContent=fmt(duration);el.disabled=!duration||$('app').dataset.pc!=='on';
  $('expandedVolume').disabled=$('app').dataset.pc!=='on';
}
function miniExpandedNext(){
  const next=siteItems[0]||waitingItems[0]||autoItems[0];
  $('expandedNextTitle').textContent=next?.title||phoneT('Queue is empty');$('expandedNextArtist').textContent=next?.subtitle||next?.artist||'';const art=$('miniExpanded').querySelector('.mini-next-icon'),url=next?.thumb||next?.art||'';art.style.backgroundImage=url?cssUrl(url):'';art.dataset.art=String(!!url);
}
$('expandedHandle').onclick=()=>{if(Date.now()>=miniSuppressClick)closeMiniExpanded();};
$('expandedFull').onclick=()=>closeMiniExpanded(false,()=>setView('playing'));
$('expandedToggle').onclick=togglePlay;
$('expandedPrev').onclick=()=>$('prev').click();
$('expandedNext').onclick=()=>$('next').click();
$('expandedLike').onclick=()=>$('likeBtn').click();
$('expandedShuffle').onclick=()=>$('shuffleBtn').click();
$('expandedRepeat').onclick=()=>$('repeatBtn').click();
$('expandedVolume').oninput=()=>{const el=$('vol');el.value=$('expandedVolume').value;$('expandedVolumeLabel').textContent=el.value+'%';el.dispatchEvent(new Event('input',{bubbles:true}));};
$('expandedSeek').closest('.phone-range').addEventListener('pointerdown',()=>{expandedGestureTrack=phoneTrackKey();},true);
$('expandedSeek').oninput=()=>{if(!expandedSeeking){expandedTrack=expandedGestureTrack||phoneTrackKey();expandedSeeking=true;}$('expandedCurrent').textContent=fmt(Number($('expandedSeek').value));$('expandedSeek').style.setProperty('--mini-pct',100*Number($('expandedSeek').value)/Math.max(1,Number($('expandedSeek').max))+'%');};
$('expandedSeek').onchange=()=>{if(expandedSeeking&&expandedTrack===phoneTrackKey()&&cmd('seek',Number($('expandedSeek').value))&&last&&!protectedPlaybackMode){last.position=Number($('expandedSeek').value);lastAt=Date.now();}expandedSeeking=false;tick();};
for(const event of ['pointerup','pointercancel','lostpointercapture'])$('expandedSeek').closest('.phone-range').addEventListener(event,()=>{expandedSeeking=false;expandedGestureTrack='';tick();});
$('miniExpanded').addEventListener('close',()=>{expandedSeeking=false;if(!$('miniExpanded').open)miniReset();tick();});
$('miniExpanded').addEventListener('cancel',e=>{e.preventDefault();closeMiniExpanded();});
$('miniExpanded').addEventListener('click',e=>{if(e.target!==$('miniExpanded'))return;const r=e.target.getBoundingClientRect();if(e.clientY<r.top||e.clientX<r.left||e.clientX>r.right)closeMiniExpanded();});
// BEGIN mini player drag
// Touch listeners are intentionally non-passive on the initial hit area.
// Pointer capture alone is not reliable when Android's viewport claims a pan.
const miniHandle=$('expandedHandle'),miniDialog=$('miniExpanded'),miniCardEl=$('miniCard');
let miniGesture=null;
function miniGestureStart(kind,id,x,y){
  if(miniGesture||miniClosing)return false;
  if(kind==='sheet'){
    miniMotion?.cancel();miniMotion=null;miniDialog.style.transform='';
  }
  miniGesture={kind,id,x,y,dx:0,dy:0,axis:'',at:performance.now()};return true;
}
function miniGestureMove(id,x,y){
  const g=miniGesture;if(!g||g.id!==id)return false;
  g.dx=x-g.x;g.dy=y-g.y;
  if(!g.axis&&Math.max(Math.abs(g.dx),Math.abs(g.dy))>=7)g.axis=Math.abs(g.dx)>Math.abs(g.dy)*1.15?'x':Math.abs(g.dy)>Math.abs(g.dx)*1.15?'y':'';
  if(!g.axis)return false;
  if(g.kind==='card'){
    miniCardEl.dataset.moving='true';
    if(!miniReducedMotion())miniCardEl.style.transform=g.axis==='y'?'translateY('+Math.min(0,g.dy*.72)+'px)':'translateX('+g.dx*.40+'px)';
    return true;
  }
  if(g.axis==='x')return false;
  const dy=Math.max(0,g.dy),ratio=Math.min(1,dy/Math.max(1,miniDialog.offsetHeight));miniDialog.dataset.moving='true';
  if(!miniReducedMotion())miniDialog.style.transform='translateY('+dy+'px)';
  miniDialog.style.setProperty('--mini-dim',String(.62*(1-ratio)));miniDialog.style.setProperty('--mini-blur',(5*(1-ratio))+'px');return true;
}
function miniGestureEnd(id,x,y,cancelled=false){
  const g=miniGesture;if(!g||g.id!==id)return;
  if(!cancelled&&Number.isFinite(x)&&Number.isFinite(y))miniGestureMove(id,x,y);
  miniGesture=null;
  if(Math.max(Math.abs(g.dx),Math.abs(g.dy))>8)miniSuppressClick=Date.now()+450;
  if(g.kind==='card'){
    delete miniCardEl.dataset.moving;miniCardEl.style.transform='';
    if(cancelled)return;
    if(g.axis==='y'&&g.dy<-34){buzz();openMiniExpanded(-g.dy);}
    else if(g.axis==='x'&&Math.abs(g.dx)>52&&phoneRead('gestures','1')!=='0'){buzz();cmd(g.dx<0?'next':'previous');}
    return;
  }
  delete miniDialog.dataset.moving;
  const dy=Math.max(0,g.dy),velocity=dy/Math.max(1,performance.now()-g.at);
  if(!cancelled&&g.axis==='y'&&(dy>Math.min(90,miniDialog.offsetHeight*.20)||(dy>35&&velocity>.55))){closeMiniExpanded();return;}
  miniDialog.style.removeProperty('--mini-dim');miniDialog.style.removeProperty('--mini-blur');
  if(dy>0)miniAnimate('translateY('+dy+'px)','translateY(0)',230,()=>{miniDialog.style.transform='';});
}
function miniGestureTarget(target){
  if(miniDialog.open){
    // Make the entire artwork/header draggable, not only the tiny handle.
    if(target.closest('#expandedHandle,.mini-sheet-kicker,.mini-sheet-head')&&!target.closest('#expandedLike'))return 'sheet';
    return '';
  }
  if(target.closest('#miniCard')&&!target.closest('button'))return 'card';return '';
}
document.addEventListener('touchstart',e=>{
  if(e.touches.length!==1){if(miniGesture)miniGestureEnd(miniGesture.id,NaN,NaN,true);return;}
  const kind=miniGestureTarget(e.target);if(!kind)return;
  const t=e.changedTouches[0];miniGestureStart(kind,'t'+t.identifier,t.clientX,t.clientY);
},{capture:true,passive:true});
document.addEventListener('touchmove',e=>{
  if(!miniGesture||!String(miniGesture.id).startsWith('t'))return;
  const t=Array.from(e.changedTouches).find(t=>'t'+t.identifier===miniGesture.id);if(!t)return;
  if(miniGestureMove('t'+t.identifier,t.clientX,t.clientY)&&e.cancelable)e.preventDefault();
},{capture:true,passive:false});
document.addEventListener('touchend',e=>{
  if(!miniGesture)return;const t=Array.from(e.changedTouches).find(t=>'t'+t.identifier===miniGesture.id);if(!t)return;
  const g=miniGesture,moved=Math.max(Math.abs(t.clientX-g.x),Math.abs(t.clientY-g.y))>8;
  if(moved&&e.cancelable)e.preventDefault();miniGestureEnd('t'+t.identifier,t.clientX,t.clientY);
},{capture:true,passive:false});
document.addEventListener('touchcancel',e=>{if(miniGesture&&String(miniGesture.id).startsWith('t'))miniGestureEnd(miniGesture.id,NaN,NaN,true);},{capture:true,passive:true});
document.addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'||!e.isPrimary||e.button!==0)return;
  const kind=miniGestureTarget(e.target);if(kind)miniGestureStart(kind,'p'+e.pointerId,e.clientX,e.clientY);
},{capture:true});
document.addEventListener('pointermove',e=>{if(e.pointerType!=='touch'&&miniGestureMove('p'+e.pointerId,e.clientX,e.clientY)&&e.cancelable)e.preventDefault();},{capture:true});
document.addEventListener('pointerup',e=>{if(e.pointerType!=='touch')miniGestureEnd('p'+e.pointerId,e.clientX,e.clientY);},{capture:true});
document.addEventListener('pointercancel',e=>{if(e.pointerType!=='touch')miniGestureEnd('p'+e.pointerId,NaN,NaN,true);},{capture:true});
document.addEventListener('click',e=>{if(Date.now()<miniSuppressClick&&(e.target.closest('#miniCard')||e.target.closest('#expandedHandle,.mini-sheet-kicker,.mini-sheet-head'))){e.preventDefault();e.stopImmediatePropagation();}},true);
// END mini player drag
