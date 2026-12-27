'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createTrafficCounters,MAX,WINDOW_MS}=require('./relay-traffic-counters');
test('fixed incoming HTTP, socket roles and classes; no raw URL or caller data retained',()=>{
 let t=0;const c=createTrafficCounters(()=>t);
 for(const p of ['/livez','/healthz','/relay-status.json','/ota/manifest.json','/','/ai/v1/SECRET_IDENTIFIER?secret=PRIVATE','/companion-backup/v1','/other/private-room-identifier'])c.http(p);
 c.upgrade();c.frame('phone',false,'ping');c.frame('phone',true,'ping');c.frame('pc',true,'pong');c.frame('native',true,'cmd');c.frame('agent',true,'SECRET_IDENTIFIER');c.frame('private-role-id',true,'ping');c.frame('phone',true,null);
 assert.equal(c.report(),null);t=WINDOW_MS;const r=c.report();
 assert.deepEqual(r.http,{liveness:1,readiness:2,ota:1,shell:1,document:1,backup:1,other:1});
 assert.equal(r.upgrade,1);assert.equal(r.ws.phone.heartbeat,1);assert.equal(r.ws.phone.unknown,1);assert.equal(r.ws.pc.heartbeat,1);assert.equal(r.ws.native.control,1);assert.equal(r.ws.agent.other,1);assert.equal(r.ws.unknown.unknown,2);
 assert.equal(r.windowSeconds,600);assert.equal(r.saturated,false);
 const json=JSON.stringify(r);for(const v of ['SECRET_IDENTIFIER','PRIVATE','private-room','private-role','/ai/v1','/ota/manifest'])assert(!json.includes(v));
 t+=WINDOW_MS;assert.equal(c.report(),null,'empty windows do not log');
 c.http('/livez');t+=WINDOW_MS;assert.equal(c.report().http.liveness,1,'counters reset');
});
test('bounded counts and cardinality under high volume, unknown classes never become keys',()=>{
 let t=0;const c=createTrafficCounters(()=>t);
 for(let i=0;i<=MAX;i++)c.frame('unknown-'+i,true,'message-'+i);
 t=WINDOW_MS;const r=c.report();assert.equal(r.ws.unknown.unknown,MAX);assert.equal(r.saturated,true);
 assert.equal(Object.keys(r.ws).length,5);assert.equal(Object.keys(r.ws.unknown).length,4);assert(JSON.stringify(r).length<1200);
});
test('clock rollback discards stale interval; no persisted state',()=>{
 let t=10000;const c=createTrafficCounters(()=>t);c.http('/livez');t=0;assert.equal(c.report(),null);
 t=WINDOW_MS;assert.equal(c.report(),null);
 c.http('/livez');t+=WINDOW_MS;assert.equal(c.report().http.liveness,1);
});
test('diagnostic is confined to existing request handlers and existing heartbeat timer; no DB/network or new endpoints',()=>{
 const source=fs.readFileSync(__dirname+'/relay-traffic-counters.js','utf8'),server=fs.readFileSync(__dirname+'/server.js','utf8'),degraded=fs.readFileSync(__dirname+'/degraded-playback.js','utf8');
 assert(!/\b(fetch|setInterval|setTimeout|writeFile|process\.env|require)\s*\(/.test(source));
 assert(server.includes("const traffic=relayTraffic.report();if(traffic)console.log('Relay traffic aggregate:',JSON.stringify(traffic));"));
 assert.equal((server.match(/relayTraffic\.http\(/g)||[]).length,1);assert.equal((server.match(/relayTraffic\.upgrade\(/g)||[]).length,1);
 assert(degraded.includes("observeTraffic=()=>{}"));
});
