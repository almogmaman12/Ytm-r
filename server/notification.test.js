const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

(async () => {
  const handlers = {};
  let active = [], shown = [], focusCount = 0, opened = [];
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    registration: {
      getNotifications: async ({tag}) => active.filter(n => n.tag === tag),
      showNotification: async (title, options) => {
        shown.push({title, ...options});
        active = [{...options, close(){active=[];}}];
      }
    },
    location:{origin:'https://remote.example'},
    clients:{matchAll:async()=>[{url:'https://remote.example/',focus:async()=>{focusCount++;}}],
      openWindow:async url=>opened.push(url)}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'public/sw.js'),'utf8'),{self,URL,Date,Promise,Number,Math});
  function dispatch(name, extras={}) {
    let p;handlers[name]({...extras,waitUntil: x=>{p=x;}});return p;
  }
  await Promise.all([dispatch('push'),dispatch('push'),dispatch('push')]);
  assert.equal(shown.length,3);
  assert.equal(shown[0].data.count,1);
  assert.equal(shown[2].data.count,3);
  assert.match(shown[2].body,/3 alerts received/);
  assert.equal(shown[2].tag,'ytmr-notification');
  assert.equal(shown[2].renotify,true);
  await dispatch('notificationclick',{notification:active[0]});
  assert.equal(focusCount,1);
  await dispatch('push');
  assert.equal(shown.at(-1).data.count,1);
  self.clients.matchAll=async()=>[];
  await dispatch('notificationclick',{notification:active[0]});
  assert.deepEqual(opened,['/']);
  await dispatch('push',{data:{json:()=>({category:'documents',private:'do not expose'})}});
  assert.equal(shown.at(-1).tag,'ytmr-notification-documents');
  assert.equal(shown.at(-1).title,'YTM Remote · Documents');
  assert(!shown.at(-1).body.includes('do not expose'));
  await dispatch('notificationclick',{notification:active[0]});
  assert.equal(opened.at(-1),'/?notification=documents');
  self.registration.getNotifications=async()=>{throw Error('unsupported');};
  await dispatch('push');
  assert.equal(shown.at(-1).data.count,1);
  console.log('Notification grouping and click handling passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
