resetColour();
const notificationQuery=new URL(location.href).searchParams.get('notification');
if(['calendar','documents','system','test'].includes(notificationQuery)){notificationPending=notificationQuery;const u=new URL(location.href);u.searchParams.delete('notification');history.replaceState(history.state,'',u);}
if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='notification_open'&&['calendar','documents','system','test'].includes(e.data.category)){notificationPending=e.data.category;notificationRoute();}});
show();
phoneLocaleStart();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
