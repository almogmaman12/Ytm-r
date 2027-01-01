'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/phone/js/pairing-settings.js','utf8');
const local=fs.readFileSync(__dirname+'/phone/js/localization.js','utf8');
const begin=source.indexOf("$('pairGo').onclick = () => {");
const end=source.indexOf("$('pairInput').addEventListener",begin);
const localeEnd=local.indexOf('document.documentElement.lang=phoneLocale');
assert(begin>=0&&end>begin&&localeEnd>0);
const code='ABCD2345',replacement='ZZZZ6789',newCodeMessage='Pairing could not be confirmed. Ask the owner for a new pairing code.',capacityMessage='Too many phones are paired. Remove one, then request a new pairing code.';
function fixture(language){
 const nodes={pairInput:{value:code},pairGo:{disabled:false}},sockets=[],notices=[],credentials=[];
 class WS{constructor(url){this.url=url;sockets.push(this)}close(){}}
 const c=vm.createContext({localStorage:{getItem:()=>language},location:{protocol:'https:',host:'fixture.invalid'},$:id=>nodes[id],WebSocket:WS,
   show:()=>{},setDevice:k=>credentials.push(k),notices});
 vm.runInContext(local.slice(0,localeEnd)+'\nfunction toast(msg){notices.push(phoneT(msg));}\n'+source.slice(begin,end),c);
 nodes.pairGo.onclick();assert.equal(sockets.length,1);assert.equal(nodes.pairGo.disabled,true);
 return {nodes,sockets,notices,credentials,socket:sockets[0]};
}
test('consumed registration uncertainty and full room request a fresh code, bilingual, no auto retry',()=>{
 for(const [lang,registration,capacity] of [['en',newCodeMessage,capacityMessage],['he','לא ניתן לאמת את הצימוד. בקשו מהמנהל קוד צימוד חדש.','יותר מדי טלפונים מצומדים. הסירו אחד, ואז בקשו קוד צימוד חדש.']]){
  for(const [code,reason,message] of [[1013,'registration unconfirmed',registration],[1013,'pairing unavailable',registration],[4007,'too many paired phones',capacity]]){
   const f=fixture(lang);f.socket.onclose({code,reason});assert.equal(f.nodes.pairInput.value,'');assert.equal(f.nodes.pairGo.disabled,false);
   assert.deepEqual(f.notices,[message]);assert.equal(f.sockets.length,1);assert.deepEqual(f.credentials,[]);
  }
 }
});
test('preclaim failures retain original code, replacement typed during in-flight request retained, success unchanged',()=>{
 for(const [code,reason] of [[1013,'authorization unavailable'],[1006,''],[4006,'bad pair code'],[1013,'other']]){
  const f=fixture('en');f.socket.onclose({code,reason});assert.equal(f.nodes.pairInput.value,'ABCD2345');assert.equal(f.nodes.pairGo.disabled,false);
  assert.doesNotMatch(f.notices[0],/new pairing code/);assert.equal(f.sockets.length,1);
 }
 const f=fixture('en');f.nodes.pairInput.value=replacement;f.socket.onclose({code:1013,reason:'registration unconfirmed'});assert.equal(f.nodes.pairInput.value,replacement);
 const s=fixture('en');s.socket.onmessage({data:JSON.stringify({type:'paired',device:'synthetic-key'})});s.socket.onclose({code:1000,reason:'paired'});
 assert.deepEqual(s.credentials,['synthetic-key']);assert.equal(s.nodes.pairInput.value,'');assert.deepEqual(s.notices,['Paired. This phone is connected.']);
});
