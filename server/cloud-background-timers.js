'use strict';
// Own only optional background timers; stopping them never cancels an
// admitted operation or disables the database router's ordinary API.
function createBackgroundTimers(clock=globalThis){
  let state='idle';
  const handles=new Map();
  function begin(){if(state!=='idle')return false;state='active';return true;}
  function active(){return state==='active';}
  function stopped(){return state==='stopped';}
  function schedule(kind,fn,ms){
    if(!active())return;
    const repeat=kind==='interval';
    const set=repeat?'setInterval':'setTimeout',clear=repeat?'clearInterval':'clearTimeout';
    const handle=clock[set](()=>{
      if(!repeat)handles.delete(handle);
      if(active())fn();
    },ms);
    handles.set(handle,clear);handle?.unref?.();
  }
  function stop(){
    if(stopped())return;
    state='stopped';
    for(const [handle,clear] of handles)clock[clear](handle);
    handles.clear();
  }
  return {begin,active,stopped,interval:(fn,ms)=>schedule('interval',fn,ms),timeout:(fn,ms)=>schedule('timeout',fn,ms),stop};
}
module.exports={createBackgroundTimers};
