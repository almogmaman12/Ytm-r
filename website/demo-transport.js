/* Only injected into the public demo build, never into the production relay. */
const demoMemory=new Map([['token','public-demo-not-a-real-token'],['code','demo-only'],['phone_locale','en']]);
const localStorage={
 getItem:k=>demoMemory.has(String(k))?demoMemory.get(String(k)):null,
 setItem:(k,v)=>demoMemory.set(String(k),String(v)),removeItem:k=>demoMemory.delete(String(k)),
 clear:()=>demoMemory.clear(),key:i=>[...demoMemory.keys()][i]??null,get length(){return demoMemory.size;}
};
try{Object.defineProperty(window,'localStorage',{value:localStorage});}catch{}
const demoArt=(color,accent)=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="'+color+'"/><circle cx="200" cy="200" r="144" fill="'+accent+'"/><circle cx="200" cy="200" r="92" fill="'+color+'"/><circle cx="200" cy="200" r="20" fill="'+accent+'"/></svg>');
const demoTracks=[
 {videoId:'demo-track1',title:'Midnight Drive',artist:'Afterglow',kind:'song',duration:219,art:demoArt('#191c39','#a695e7')},
 {videoId:'demo-track2',title:'Night Lights',artist:'Afterglow',kind:'song',duration:194,art:demoArt('#183d3c','#70d8be')},
 {videoId:'demo-track3',title:'Daybreak',artist:'Paper Satellites',kind:'song',duration:244,art:demoArt('#45243b','#e4a2be')}
].map(t=>({...t,thumb:t.art,subtitle:t.artist}));
let demoIndex=0,demoPlaying=true,demoVolume=58,demoPosition=79,demoLike='',demoShuffle=false,demoRepeat='none',demoSpeed=1,demoBoost=100,demoChrome=true,demoMaster=56,demoMuted=false;
const demoFiles=[{id:'sample',name:'Example notes.txt',ext:'.txt',size:162,modified:Date.now(),folder:false},{id:'document',name:'Project overview.docx',ext:'.docx',size:12000,modified:Date.now(),folder:false}];
const demoFavorites=new Map();
const demoState=()=>({...demoTracks[demoIndex],site:'ytm',playing:demoPlaying,volume:demoVolume,position:demoPosition,like:demoLike,shuffle:demoShuffle,repeat:demoRepeat,speed:demoSpeed,boost:demoBoost});
function demoNative(){return {online:true,browserOnline:demoChrome,state:{version:'Demo',at:Date.now(),uptime:86400,ramTotal:16384,ramAvailable:10240,power:'ac',controls:true,chromeOpen:demoChrome,chromeRunning:demoChrome,canLaunchChromeMinimized:true,filesEnabled:true,audio:{volume:demoMaster,muted:demoMuted,device:'speakers',devices:[{id:'speakers',name:'Demo speakers'}]}}};}
function demoCalendar(){const d=new Date(),date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');return {type:'calendar',status:'ok',at:Date.now(),items:[['Project planning',9,10],['Lunch break',13,14],['Personal time',17,18]].map(([title,start,end],i)=>({id:'event-'+i,title,date,start:new Date(d.getFullYear(),d.getMonth(),d.getDate(),start).getTime(),end:new Date(d.getFullYear(),d.getMonth(),d.getDate(),end).getTime(),allDay:false,live:false}))};}
function demoStats(){return {ms:88700000,plays:347,short:12,tracks:126,artists:48,days:7,topTracks:demoTracks.map((t,i)=>({...t,ms:(3-i)*4500000})),topArtists:[{artist:'Afterglow',ms:28100000}],history:[{...demoTracks[0],started:Date.now()-3600000,ms:185000}],daily:Array.from({length:7},(_,i)=>({day:new Date(Date.now()-(6-i)*86400000).toISOString().slice(0,10),ms:((i*19)%90+10)*180000}))};}
class WebSocket {
 static OPEN=1;
 constructor(){this.readyState=0;this.bufferedAmount=0;setTimeout(()=>{if(this.readyState!==0)return;this.readyState=1;this.onopen?.();this.emit({type:'authed',calendar:true,serverTime:Date.now()});this.emit({type:'pc_status',online:true,wake:true,helper:true,version:'Demo',ago:0,yt:false});this.emit({type:'state',state:demoState()});this.emit({type:'ytqueue',items:demoTracks.slice(1)});this.emit(demoCalendar());window.__demoReady=true;},40);}
 emit(m){if(this.readyState===1)this.onmessage?.({data:JSON.stringify(m)});}
 close(){this.readyState=3;this.onclose?.({code:1000});}
 send(raw){const m=JSON.parse(raw);setTimeout(()=>this.reply(m),20);}
 reply(m){
  if(this.readyState!==1)return;
  if(m.type==='ping'){this.emit({type:'pong'});return;}
  if(m.type!=='cmd')return;
  const c=m.cmd,v=m.value;
  if(m.receipt)this.emit({type:'command_receipt',request:m.receipt,status:'received'});
  if(c==='toggle')demoPlaying=!demoPlaying;
  else if(c==='next'||c==='previous'){demoIndex=(demoIndex+(c==='next'?1:2))%demoTracks.length;demoPosition=0;}
  else if(c==='play_video'){const i=demoTracks.findIndex(t=>t.videoId===v);if(i>=0){demoIndex=i;demoPlaying=true;demoPosition=0;}}
  else if(c==='volume')demoVolume=Math.max(0,Math.min(100,Number(v)||0));
  else if(c==='seek')demoPosition=Number(v)||0;
  else if(c==='like')demoLike=demoLike==='like'?'':'like';
  else if(c==='shuffle')demoShuffle=!demoShuffle;
  else if(c==='repeat')demoRepeat=demoRepeat==='none'?'all':demoRepeat==='all'?'one':'none';
  else if(c==='speed')demoSpeed=Number(v)||1;
  else if(c==='boost')demoBoost=Number(v)||100;
  else if(c==='search'){this.emit({type:'results',query:v,results:demoTracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(String(v).replace(/^(song|album|artist|playlist)\|/,'').toLowerCase())||String(v).includes(':'))});return;}
  else if(c==='library'){this.emit({type:'library',section:v,items:demoTracks});return;}
  else if(c==='suggest'){this.emit({type:'suggest',query:v,items:[]});return;}
  else if(c==='block_list'){this.emit({type:'blocklist',items:[]});return;}
  else if(c==='calendar_get'){this.emit(demoCalendar());return;}
  else if(c==='native_status'||c==='native_action'){
   if(c==='native_action'){if(v.action==='chrome_close')demoChrome=false;else if(v.action.startsWith('chrome_open'))demoChrome=true;else if(v.action==='volume')demoMaster=Number(v.value)||0;else if(v.action==='mute')demoMuted=!!v.value;else {this.emit({type:'native_status',request:v.request,data:demoNative(),actionMessage:'Demo only; no action sent'});return;}}
   this.emit({type:'native_status',request:v.request,data:demoNative(),actionMessage:c==='native_action'?'Simulated action':''});return;
  }
  else if(c==='listening_stats'){this.emit({type:'listening_stats',request:v.request,settings:{enabled:true,retentionDays:30},stats:demoStats()});return;}
  else if(c==='phone_layout'||c==='relay_health'||c==='chrome_tabs'||c==='extension_settings'||c.startsWith('ops_')||c==='device_activity'){this.emit({type:c,request:v?.request,error:'Not available in the public demo.'});return;}
  else if(!['get_state','refresh','open_music','open_site'].includes(c)){toast('Demo only: no real action was sent.');return;}
  this.emit({type:'state',state:demoState()});
 }
}
const fetch=async()=>new Response('{}',{status:404,headers:{'Content-Type':'application/json'}});
try{window.open=()=>null;}catch{}
document.addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(a){e.preventDefault();toast('External links are disabled in the demo.');}},true);
/* The real file-reader UI consumes synthetic records here instead of requesting
   encrypted files from a companion. This function is only called in demo builds. */
function demoFileRequest(action,entry='',page=0,record=null){
 if(!fileVisible())return;
 if(action==='roots'){fileAutoLoaded=true;fileFavoritesSupported=true;$('pcFilesRoots').replaceChildren(...['desktop','documents','downloads'].map(id=>fileButton(fileLabels[id],()=>{fileStack=[{id,name:fileLabels[id]}];fileOpenFolder(0);})));fileStatus('Demo folders · no real files');return;}
 if(action==='list'){filePage=0;fileView={more:false};fileRows=demoFiles;fileMode='folder';fileRender();return;}
 if(action==='favorites'||action==='favorite_add'||action==='favorite_remove'){if(action==='favorite_add'){const item=demoFiles.find(x=>x.id===entry);if(item)demoFavorites.set(entry,item);}if(action==='favorite_remove')demoFavorites.delete(entry);fileFavorites=new Map(demoFavorites);if(action==='favorites')fileMode='favorites';fileRender();return;}
 if(action==='preview'&&record){fileRecents=[record,...fileRecents.filter(x=>x.id!==record.id)];if(entry==='document')fileShowPreview({kind:'word',paper:{width:794,height:1123,top:70,right:70,bottom:70,left:70},blocks:[{kind:'paragraph',runs:[{text:'YTM Remote · sample document',bold:true}]},{kind:'paragraph',runs:[{text:'This example contains fictional content. No document was read from a real computer.'}]}]},record);else fileShowPreview({kind:'text',text:'YTM Remote demo\n\nThese are fictional notes. The original file viewer is read only.'},record);}
}
