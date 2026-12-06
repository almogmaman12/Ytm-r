'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const player=fs.readFileSync(path.join(__dirname,'phone/js/player.js'),'utf8');
const body=player.slice(player.indexOf('function openSiteSheet()'),player.indexOf("$('siteBtn').onclick"));
let options,callback,commands=[],launches=[];
const run=new Function('chosenChromeProfile','helperOn','ytAllowed','last','pick','launchChosenChrome','cmd','toast',body+'\nreturn openSiteSheet;');
function menu(profile,helper,allowed,site){
  run(()=>profile,helper,allowed,site?{site,title:'Song'}:null,(_t,o,_c,cb)=>{options=o;callback=cb;},v=>launches.push(v),(c,v)=>{commands.push([c,v]);return true;},()=>{})();
  return options;
}
assert(menu('Default',true,true,'ytm').some(o=>o.value==='swap_yt'&&!o.disabled));
callback('swap_yt');assert.deepEqual(commands.pop(),['open_site','swap_yt']);
callback('yt');assert.equal(launches.pop(),'yt');
assert(menu('Default',true,true,'yt').some(o=>o.value==='swap_ytm'&&!o.disabled));
assert(menu('Default',false,true,'ytm').find(o=>o.value==='swap_yt').disabled);
assert(menu('Default',true,false,'ytm').find(o=>o.value==='swap_yt').disabled);
assert(menu('',true,true,'ytm').some(o=>o.value==='swap_yt'&&!o.disabled));
(async()=>{
 for(const file of ['../extension/background.js','basic-extension/background.js']){
   const src=fs.readFileSync(path.join(__dirname,file),'utf8');
   const section=src.slice(src.indexOf('const claimTabs ='),src.indexOf('async function sendCaps()'));
   const calls=[];
   let tabs=[{id:1,windowId:1}];
   const chrome={tabs:{query:async q=>q.url==='ytm'?tabs:[],update:async(id,v)=>calls.push(['update',id,v]),remove:async id=>calls.push(['remove',id]),create:async()=>{throw Error('no window');}},windows:{create:async v=>{calls.push(['window',v]);return {tabs:[{id:2,windowId:2}]};},update:async(id,v)=>calls.push(['focus',id,v])}};
   const open=new Function('chrome','getConfig','ytOn','YTM','YT',section+'\nreturn openSite;')(chrome,async()=>{},true,'ytm','yt');
   await open('yt',true);assert(calls.some(c=>c[0]==='update'&&c[2].url==='https://www.youtube.com/'));assert(!calls.some(c=>c[0]==='focus'));
   tabs=[];calls.length=0;await open('ytm',false);assert.deepEqual(calls[0],['window',{url:'https://music.youtube.com/',focused:false}]);assert(!calls.some(c=>c[0]==='focus'));
 }
 console.log('PASS: selected-profile switch actions and background playback site commands in both extension builds');
})().catch(e=>{console.error(e);process.exitCode=1;});
