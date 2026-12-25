// Integration test: fake PC + fake phone against the relay.
const assert = require('assert');
const WebSocket = require('ws');
// The relay's log lines are collected (and checked) instead of flooding the test output.
const logLines = [];
const realLog = console.log;
console.log = (...a) => { logLines.push(a.join(' ')); };
const DEV_FILE = require('path').join(require('os').tmpdir(), 'ytmr-devices-test-' + process.pid + '.json');
process.env.DEVICES_FILE = DEV_FILE;
process.env.CALENDAR_CACHE_FILE = DEV_FILE+'.calendar-cache.json';
process.on('exit',()=>{try{require('fs').unlinkSync(process.env.CALENDAR_CACHE_FILE);}catch{}});
const { server } = require('./server');

const TOKEN = 'abcdefghijklmnopqrstuvwx_1234';
const WRONG = 'zzzzzzzzzzzzzzzzzzzzzzzzzzzz';

function open(role, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?role=${role}&token=${token}`);
    ws.msgs = [];
    ws.on('message', (d) => ws.msgs.push(JSON.parse(d.toString())));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Event-loop scheduling varies on a busy CI runner. Wait for the single
// observed message, never retransmit or accept a missing/incorrect payload.
async function waitForMessage(ws,predicate,description,deadlineMs=2500) {
  const end=Date.now()+deadlineMs;
  do {
    const found=ws.msgs.find(predicate); if(found)return found;
    await wait(20);
  } while(Date.now()<end);
  assert.fail(description+' did not arrive before deadline');
}
let port;

(async () => {
  await new Promise((r) => server.listen(0, r));
  port = server.address().port;

  // Short token rejected
  await assert.rejects(open('pc', 'short'));

  const pc = await open('pc', TOKEN);
  const phone = await open('phone', TOKEN);
  const other = await open('phone', WRONG);
  await wait(100);

  assert(phone.msgs.some((m) => m.type === 'pc_status' && m.online), 'phone sees pc online');
  assert(pc.msgs.some((m) => m.cmd === 'get_state'), 'pc asked for state when phone joined');

  // Valid command is forwarded
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'next' }));
  await waitForMessage(pc,m=>m.cmd==='next','next forwarded');

  phone.send(JSON.stringify({type:'cmd',cmd:'next',receipt:'delivery1',expiresAt:Date.now()+10000}));
  const delivered=await waitForMessage(pc,m=>m.cmd==='next'&&m.receipt,'tracked command forwarded');
  assert(delivered,'tracked command forwarded');
  phone.send(JSON.stringify({type:'command_receipt',id:delivered.receipt}));
  await wait(30);
  assert(!phone.msgs.some(m=>m.type==='command_receipt'&&m.request==='delivery1'),'phone cannot forge tab receipt');
  pc.send(JSON.stringify({type:'command_receipt',id:delivered.receipt}));
  await wait(80);
  assert(phone.msgs.some(m=>m.type==='command_receipt'&&m.request==='delivery1'&&m.status==='received'),'tab receipt confirmed');
  assert(!other.msgs.some(m=>m.type==='command_receipt'),'receipt isolated');
  phone.send(JSON.stringify({type:'cmd',cmd:'next',receipt:'expired1',expiresAt:Date.now()-1000}));
  await wait(80);
  assert(phone.msgs.some(m=>m.type==='command_receipt'&&m.request==='expired1'&&m.status==='expired'),'expired command not sent');
  assert.equal(pc.msgs.filter(m=>m.cmd==='next').length,2);
  phone.send(JSON.stringify({type:'cmd',cmd:'connection_check',value:{request:'check1'}}));
  const probe=await waitForMessage(pc,m=>m.type==='connection_probe','Live tab probe');
  assert(probe.id,'live tab probe carries an id');
  pc.send(JSON.stringify({type:'connection_probe_result',id:probe.id,pageReady:true,player:true,site:'ytm'}));
  const relaySnapshot=await waitForMessage(phone,m=>m.type==='connection_check'&&m.request==='check1'&&m.stage==='snapshot','Relay snapshot');
  assert(relaySnapshot.pc,'relay snapshot returned online PC');
  const liveTab=await waitForMessage(phone,m=>m.type==='connection_check'&&m.request==='check1'&&m.tab==='ready','Live tab confirmation');
  assert.equal(liveTab.tab,'ready','live tab confirmed');
  await wait(1100);

  // Volume clamped
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'volume', value: 500 }));
  const volume=await waitForMessage(pc,m=>m.cmd==='volume','Volume command');
  assert.strictEqual(volume.value,100,'volume clamped');

  // Non-whitelisted command dropped
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'eval', value: 'alert(1)' }));
  await wait(100);
  assert(!pc.msgs.some((m) => m.cmd === 'eval'), 'unknown command dropped');

  // State relayed to the right phone only
  pc.send(JSON.stringify({ type: 'state', state: { title: 'Song', artist: 'Band', playing: true } }));
  await wait(100);
  assert(phone.msgs.some((m) => m.type === 'state' && m.state.title === 'Song'), 'state reached phone');
  assert(!other.msgs.some((m) => m.type === 'state'), 'other room isolated');

  // Phone cannot spoof state, pc cannot send commands to itself
  phone.send(JSON.stringify({ type: 'state', state: { title: 'FAKE' } }));
  await wait(100);
  assert(!phone.msgs.some((m) => m.state && m.state.title === 'FAKE'), 'phone cannot spoof state');

  // Search: query trimmed and forwarded; empty query dropped
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'search', value: '  daft punk  ' }));
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'search', value: '   ' }));
  await waitForMessage(pc,m=>m.cmd==='search'&&m.value==='daft punk','trimmed search');
  await wait(100); // check that invalid input did not produce a second delivery
  const searches = pc.msgs.filter((m) => m.cmd === 'search');
  assert.strictEqual(searches.length, 1, 'only the non-empty search forwarded');
  assert.strictEqual(searches[0].value, 'daft punk', 'query trimmed');

  // play_video: only valid 11-char ids pass
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'play_video', value: '../../etc' }));
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'play_video', value: 'dQw4w9WgXcQ' }));
  await waitForMessage(pc,m=>m.cmd==='play_video'&&m.value==='dQw4w9WgXcQ','valid video command');
  await wait(100);
  const plays = pc.msgs.filter((m) => m.cmd === 'play_video');
  assert.strictEqual(plays.length, 1, 'invalid video id dropped');
  assert.strictEqual(plays[0].value, 'dQw4w9WgXcQ');

  // Results: sanitised and delivered only to the paired phone
  pc.send(JSON.stringify({
    type: 'results', query: 'daft punk',
    results: [
      { videoId: 'dQw4w9WgXcQ', title: 'Good', subtitle: 'Artist', thumb: 'http://insecure/x.jpg' },
      { videoId: 'bad', title: 'Bad id' },
    ],
  }));
  await wait(100);
  const res = phone.msgs.find((m) => m.type === 'results');
  assert(res, 'results reached phone');
  assert.strictEqual(res.results.length, 1, 'invalid result dropped');
  assert.strictEqual(res.results[0].thumb, '', 'non-https thumbnail removed');
  assert(!other.msgs.some((m) => m.type === 'results'), 'results isolated to room');

  // Phone cannot inject results
  phone.send(JSON.stringify({ type: 'results', results: [{ videoId: 'dQw4w9WgXcQ', title: 'X' }] }));
  await wait(100);
  assert.strictEqual(phone.msgs.filter((m) => m.type === 'results').length, 1, 'phone cannot spoof results');

  // Let the per-second command window reset so the next group isn't rate limited
  await wait(1100);

  // Up next: valid ids forwarded, invalid dropped
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'play_next', value: 'dQw4w9WgXcQ' }));
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'play_next', value: 'nope' }));
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'queue_remove', value: 'dQw4w9WgXcQ' }));
  phone.send(JSON.stringify({ type: 'cmd', cmd: 'queue_remove', value: '<script>' }));
  // Wait for both actual, single valid deliveries rather than assuming 100 ms
  // is enough for the relay's asynchronous dispatch on a loaded runner.
  const next=await waitForMessage(pc,m=>m.cmd==='play_next','Up next command');
  const remove=await waitForMessage(pc,m=>m.cmd==='queue_remove','Queue remove command');
  assert.strictEqual(next.value,'dQw4w9WgXcQ');
  assert.strictEqual(remove.value,'dQw4w9WgXcQ');
  await wait(100);
  assert.strictEqual(pc.msgs.filter((m) => m.cmd === 'play_next').length, 1, 'only valid play_next forwarded');
  assert.strictEqual(pc.msgs.filter((m) => m.cmd === 'queue_remove').length, 1, 'only valid queue_remove forwarded');

  // Queue updates are sanitised and reach only the paired phone
  pc.send(JSON.stringify({
    type: 'queue',
    items: [
      { videoId: 'dQw4w9WgXcQ', title: 'Queued', subtitle: 'Artist', thumb: 'https://i.ytimg.com/x.jpg' },
      { videoId: 'bad', title: 'Nope' },
    ],
  }));
  await wait(100);
  const q = phone.msgs.find((m) => m.type === 'queue');
  assert(q, 'queue reached phone');
  assert.strictEqual(q.items.length, 1, 'invalid queue item dropped');
  assert.strictEqual(q.items[0].thumb, 'https://i.ytimg.com/x.jpg', 'https thumbnail kept');
  assert(!other.msgs.some((m) => m.type === 'queue'), 'queue isolated to room');
  phone.send(JSON.stringify({ type: 'queue', items: [{ videoId: 'dQw4w9WgXcQ', title: 'FAKE' }] }));
  await wait(100);
  assert.strictEqual(phone.msgs.filter((m) => m.type === 'queue').length, 1, 'phone cannot spoof queue');

  // Status messages relay from PC to phone, but not phone to phone
  pc.send(JSON.stringify({ type: 'status', message: 'Playing (via test)' }));
  await waitForMessage(phone,m=>m.type==='status'&&m.message==='Playing (via test)','status reached phone');
  assert(!other.msgs.some((m) => m.type === 'status'), 'status isolated to room');
  phone.send(JSON.stringify({ type: 'status', message: 'FAKE' }));
  await wait(100);
  assert(!phone.msgs.some((m) => m.message === 'FAKE'), 'phone cannot spoof status');

  // Rate limit
  const before = pc.msgs.filter((m) => m.cmd === 'toggle').length;
  for (let i = 0; i < 30; i++) phone.send(JSON.stringify({ type: 'cmd', cmd: 'toggle' }));
  await wait(200);
  const got = pc.msgs.filter((m) => m.cmd === 'toggle').length - before;
  assert(got <= 10, `rate limited (got ${got})`);

  // Path traversal blocked
  const trav = await fetch(`http://localhost:${port}/..%2f..%2fserver.js`);
  assert.notStrictEqual(trav.status, 200, 'path traversal blocked');
  assert.strictEqual((await fetch(`http://localhost:${port}/`)).status, 200, 'index served');
  // Check the actual served shell, every install icon and the complete build fingerprint.
  const shellResponse=await fetch(`http://localhost:${port}/`);
  const shell=await shellResponse.text();
  assert(!shell.includes('<!-- PHONE_STYLES -->')&&!shell.includes('<!-- PHONE_SCRIPTS -->'),'shell assembled');
  assert(shell.includes('function phoneLocaleStart()')&&shell.includes('function cmd(c,value)'),'feature scripts included');
  const script=shell.match(/<script>([\s\S]*?)<\/script>/)[1];
  new (require('node:vm').Script)(script);
  const {phoneBuild,readPhoneShell}=require('./phone-shell');
  assert.notEqual(phoneBuild(),phoneBuild(readPhoneShell()+' '),'every shell change affects build');
  for(const [name,size] of [['icon-192.png',192],['icon-512.png',512],['icon-maskable-512.png',512],['apple-touch-icon.png',180]]){
    const response=await fetch(`http://localhost:${port}/${name}`);
    assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
    const png=Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
    let idat=[],alpha;for(let i=8;i<png.length;){const n=png.readUInt32BE(i),type=png.toString('ascii',i+4,i+8),data=png.subarray(i+8,i+8+n);if(type==='IDAT')idat.push(data);if(type==='tRNS')alpha=data;i+=12+n;}
    const decoded=require('node:zlib').inflateSync(Buffer.concat(idat));
    assert.equal(decoded.length,size*(size+1),'valid indexed PNG pixels');
    if(name.includes('maskable')||name.includes('apple'))assert(alpha.every(x=>x===255),'opaque maskable / iOS background');
  }
  const basicRes=await fetch(`http://localhost:${port}/downloads/basic-extension.zip`);
  assert.equal(basicRes.status,200);assert.equal(basicRes.headers.get('content-type'),'application/zip');
  const basicZip=Buffer.from(await basicRes.arrayBuffer()),basicFiles={};
  for(let i=0;basicZip.readUInt32LE(i)===0x04034b50;){const size=basicZip.readUInt32LE(i+18),n=basicZip.readUInt16LE(i+26),extra=basicZip.readUInt16LE(i+28),name=basicZip.toString('utf8',i+30,i+30+n),start=i+30+n+extra;basicFiles[name]=basicZip.toString('utf8',start,start+size);i=start+size;}
  const bm=JSON.parse(basicFiles['manifest.json']);assert(bm.permissions.includes('scripting'));assert(!bm.permissions.includes('userScripts'));
  assert(!basicFiles['background.js'].includes('/ota/manifest.json'),'Basic cannot download relay code');assert(!basicFiles['background.js'].includes('chrome.userScripts'));
  for(const [name,code] of Object.entries(basicFiles))if(name.endsWith('.js'))new (require('node:vm').Script)(code);
  const noteResponse=await fetch(`http://localhost:${port}/release-notes.json`);
  assert.equal(noteResponse.status,200);
  assert.equal(noteResponse.headers.get('cache-control'),'no-store');
  const notes=await noteResponse.json();
  const phoneRelease=await (await fetch(`http://localhost:${port}/app-version.json`)).json();
  assert.equal(notes.phone.version,phoneRelease.version,'phone notes tied to served build');
  assert.deepStrictEqual(notes.phone.changes.map(x=>x[1]),phoneRelease.notes);
  assert(notes.companion['0.1.0.15'].changes.some(x=>x[1].includes('signed release')));
  assert(notes.extension['2.4.8'].changes.some(x=>x[1].includes('OTA')));
  assert(!notes.companion['99.99.99.99'],'unknown versions are not synthesized');


  // ---- Robustness ----
  const http = require('http');
  const rawGet = (p, method = 'GET') => new Promise((resolve, reject) => {
    const r = http.request({ port, path: p, method }, (res) => {
      let body = ''; res.on('data', (d) => (body += d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    r.on('error', reject); r.end();
  });

  // Malformed percent-encoding used to throw inside the request handler and kill the server
  assert.strictEqual((await rawGet('/%E0%A4%A')).status, 400, 'malformed URL answered, not crashed');
  assert.strictEqual((await rawGet('/healthz')).body, 'ok', 'server still alive after malformed URL');
  assert.strictEqual((await rawGet('/livez')).body,'ok');
  const availability=await rawGet('/relay-status.json');
  assert.strictEqual(availability.status,200);
  assert.strictEqual(availability.headers['cache-control'],'no-store');
  assert.deepStrictEqual(JSON.parse(availability.body),{state:'ready',retryAfterSeconds:5});
  assert.strictEqual((await rawGet('/relay-status.json','HEAD')).body,'');

  // ---- OTA: what the extension downloads ----
  const crypto = require('crypto');
  const fs = require('fs');
  const path = require('path');
  const man = await rawGet('/ota/manifest.json');
  assert.strictEqual(man.status, 200, 'manifest served');
  assert.strictEqual(man.headers['access-control-allow-origin'], '*', 'manifest readable by the extension');
  const m = JSON.parse(man.body);
  assert.ok(/^[0-9a-f]{12}$/.test(m.version), 'version is 12 hex');
  assert.strictEqual(m.requiresShell, 2);
  assert.deepStrictEqual(m.files.map((f) => f.name).sort(), ['calendar.js', 'content.js', 'page.js']);
  for (const f of m.files) {
    assert.ok(['MAIN', 'USER_SCRIPT'].includes(f.world), 'world valid');
    const r = await rawGet('/ota/' + f.name);
    assert.strictEqual(r.status, 200, f.name + ' served');
    assert.strictEqual(r.headers['access-control-allow-origin'], '*', f.name + ' has CORS');
    assert.strictEqual(crypto.createHash('sha256').update(r.body).digest('hex'), f.sha256, f.name + ' hash matches what was served');
    assert.ok(r.body.startsWith('// ytmr-payload'), f.name + ' carries the payload marker');
  }
  assert.ok(!('access-control-allow-origin' in (await rawGet('/healthz')).headers), 'CORS only under /ota/');
  assert.ok(!('access-control-allow-origin' in (await rawGet('/')).headers), 'phone page has no CORS');
  assert.notStrictEqual((await rawGet('/ota/..%2fserver.js')).status, 200, 'no path traversal out of ota/');
  assert.notStrictEqual((await rawGet('/ota/%2e%2e/server.js')).status, 200, 'no path traversal (dots)');
  // Changing a payload file changes the version (that is how updates are noticed)
  const pf = path.join(__dirname, 'public', 'ota', 'content.js');
  const orig = fs.readFileSync(pf);
  try {
    fs.writeFileSync(pf, Buffer.concat([orig, Buffer.from('\n// tweak\n')]));
    await wait(2200); // manifest is memoised for 2s
    const m2 = JSON.parse((await rawGet('/ota/manifest.json')).body);
    assert.notStrictEqual(m2.version, m.version, 'version changes when a file changes');
  } finally { fs.writeFileSync(pf, orig); }
  assert.strictEqual((await rawGet('/', 'POST')).status, 405, 'POST rejected');
  const head = await rawGet('/', 'HEAD');
  assert.strictEqual(head.status, 200, 'HEAD works');
  assert.strictEqual(head.body, '', 'HEAD has no body');
  const home = await rawGet('/');
  assert(home.headers['content-security-policy'], 'CSP header set');
  assert.strictEqual(home.headers['x-frame-options'], 'DENY', 'framing denied');
  assert.strictEqual((await rawGet('/..%2f..%2fpackage.json')).status, 403, 'encoded traversal blocked');
  assert.strictEqual((await rawGet('/nope.txt')).status, 404, 'missing file 404');

  // Ping gets a pong, from both roles
  phone.send(JSON.stringify({ type: 'ping' }));
  pc.send(JSON.stringify({ type: 'ping' }));
  await wait(100);
  assert(phone.msgs.some((m) => m.type === 'pong'), 'phone gets pong');
  assert(pc.msgs.some((m) => m.type === 'pong'), 'pc gets pong');

  // Non-https and junk image URLs are removed
  pc.send(JSON.stringify({ type: 'state', state: { title: 'T', art: 'javascript:alert(1)' } }));
  await wait(100);
  const lastState = phone.msgs.filter((m) => m.type === 'state').pop();
  assert.strictEqual(lastState.state.art, '', 'javascript: art removed');

  // The site's own queue is forwarded, cleaned, and replayed to a phone that joins later
  const yqTok = 'ytqueueytqueueytqueue_1';
  const yqPc = await open('pc', yqTok);
  yqPc.send(JSON.stringify({ type: 'ytqueue', items: [
    { videoId: 'AAAAAAAAAA1', title: 'One', subtitle: 'Band', thumb: 'javascript:alert(1)' },
    { videoId: 'bad id', title: 'Nope' } ] }));
  await wait(100);
  const yqPhone = await open('phone', yqTok);
  await wait(150);
  const yq = yqPhone.msgs.find((m) => m.type === 'ytqueue');
  assert.ok(yq, 'late phone gets the cached site queue');
  assert.strictEqual(yq.items.length, 1, 'invalid ids dropped');
  assert.strictEqual(yq.items[0].thumb, '', 'unsafe thumbnail removed');
  yqPc.close(); yqPhone.close();

  // Jump/remove commands carry "position:videoId" and nothing else
  const jmTok = 'jumpjumpjumpjumpjump_1234';
  const jmPc = await open('pc', jmTok);
  const jmPhone = await open('phone', jmTok);
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_jump', value: '3:AAAAAAAAAA1' }));
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_remove', value: '0:BBBBBBBBBB2' }));
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_jump', value: '3;rm -rf' }));
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_remove', value: 'BBBBBBBBBB2' }));
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_reorder', value: '2:CCCCCCCCCC3:0' }));
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_reorder', value: '2:CCCCCCCCCC3:x' }));
  jmPhone.send(JSON.stringify({ type: 'cmd', cmd: 'yt_reorder', value: '2:CCCCCCCCCC3' }));
  await wait(200);
  const jm = jmPc.msgs.filter((m) => m.type === 'cmd' && m.cmd !== 'get_state');
  assert.deepStrictEqual(jm.map((m) => m.cmd + ' ' + m.value), ['yt_jump 3:AAAAAAAAAA1', 'yt_remove 0:BBBBBBBBBB2', 'yt_reorder 2:CCCCCCCCCC3:0'], 'only well-formed queue commands pass');
  jmPc.close(); jmPhone.close();

  // Albums, playlists, artists, library: only well-formed ids pass
  const kTok = 'kindskindskindskindskind_12';
  const kPc = await open('pc', kTok);
  const kPhone = await open('phone', kTok);
  const sendCmd = (cmd, value) => kPhone.send(JSON.stringify({ type: 'cmd', cmd, value }));
  sendCmd('play_collection', 'OLAK5uy_albumAAAA');
  sendCmd('collection_next', 'LM');
  sendCmd('collection_end', 'PL abc; drop');       // bad
  sendCmd('collection_end', 'x');                  // too short
  sendCmd('open', 'UCartistAAAAAAAAAAAAAAAA');
  sendCmd('open', 'https://evil.example');         // bad
  sendCmd('library', 'playlists');
  sendCmd('library', 'secrets');                   // not offered
  await wait(1100);                                // (the relay allows 10 commands a second per phone)
  sendCmd('queue_end', 'AAAAAAAAAA1');
  sendCmd('queue_end', 'short');                   // bad
  sendCmd('queue_clear');
  sendCmd('search', 'album|neon harbor');
  await wait(250);
  const gotK = kPc.msgs.filter((m) => m.type === 'cmd' && m.cmd !== 'get_state').map((m) => m.cmd + ' ' + (m.value ?? ''));
  assert.deepStrictEqual(gotK, [
    'play_collection OLAK5uy_albumAAAA', 'collection_next LM', 'open UCartistAAAAAAAAAAAAAAAA',
    'library playlists', 'queue_end AAAAAAAAAA1', 'queue_clear ', 'search album|neon harbor',
  ], 'only well-formed new commands pass');
  // Results of every kind are cleaned; library is forwarded
  kPc.send(JSON.stringify({ type: 'results', query: 'album|neon', results: [
    { kind: 'album', playlistId: 'OLAK5uy_albumAAAA', title: 'A', subtitle: 'B', thumb: 'https://x.test/a.png' },
    { kind: 'artist', browseId: 'UCartistAAAAAAAAAAAAAAAA', title: 'Art' },
    { kind: 'playlist', playlistId: 'bad id!', title: 'Nope' },
    { kind: 'song', videoId: 'AAAAAAAAAA1', title: 'S', thumb: 'javascript:1' },
    { kind: 'weird', videoId: 'AAAAAAAAAA2', title: 'Defaults to song' } ] }));
  kPc.send(JSON.stringify({ type: 'library', section: 'albums', items: [{ kind: 'album', playlistId: 'OLAK5uy_savedAAAA', title: 'Saved' }] }));
  kPc.send(JSON.stringify({ type: 'library', section: 'secrets', items: [] }));
  await wait(250);
  const kr = kPhone.msgs.find((m) => m.type === 'results');
  assert.deepStrictEqual(kr.results.map((r) => r.kind), ['album', 'artist', 'song', 'song'], 'bad ids dropped, unknown kind treated as song');
  assert.strictEqual(kr.results[3].thumb, '', 'unsafe thumbnail removed');
  const kl = kPhone.msgs.filter((m) => m.type === 'library');
  assert.strictEqual(kl.length, 1, 'only known library sections forwarded');
  assert.strictEqual(kl[0].items[0].playlistId, 'OLAK5uy_savedAAAA');
  kPc.close(); kPhone.close();

  // The log says which device did what, and never contains the token
  logLines.length = 0;
  const lgTok = 'logginglogginglogging_001';
  const lgPc = await open('pc', lgTok);
  const lgPhone = await new Promise((resolve, reject) => {
    const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&token=${lgTok}`, { headers: {
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      'x-forwarded-for': '203.0.113.7, 10.0.0.1' } });
    w.on('open', () => resolve(w)); w.on('error', reject);
  });
  lgPhone.send(JSON.stringify({ type: 'cmd', cmd: 'play_video', value: 'AAAAAAAAAA1' }));
  lgPhone.send(JSON.stringify({ type: 'cmd', cmd: 'volume', value: 30 }));
  lgPhone.send(JSON.stringify({ type: 'cmd', cmd: 'rm_rf', value: 'x' }));
  await wait(200);
  lgPhone.close(); lgPc.close();
  await wait(150);
  const logText = logLines.join('\n');
  assert.ok(/phone connected: Android Chrome, 203\.0\.113\.7/.test(logText), 'phone connection logged with device and address');
  assert.ok(/command play_video AAAAAAAAAA1\s+from Android Chrome, 203\.0\.113\.7/.test(logText), 'command logged with device');
  assert.ok(!/command volume/.test(logText), 'noisy commands stay out of the log');
  assert.ok(/unknown command rm_rf refused/.test(logText), 'refused commands logged');
  assert.ok(/PC connected/.test(logText) && /phone disconnected/.test(logText), 'PC connection and disconnection logged');
  assert.ok(!logText.includes(lgTok), 'token never appears in the log');

  // ---- Like, speed, skip and sleep timer commands are validated ----
  const xTok = 'extraextraextraextra_7777';
  const xPc = await open('pc', xTok);
  const xPhone = await open('phone', xTok);
  await wait(100);
  const xSend = (cmd, value) => xPhone.send(JSON.stringify({ type: 'cmd', cmd, value }));
  const xGot = (cmd) => xPc.msgs.filter((m) => m.cmd === cmd);
  xSend('like'); xSend('shuffle'); xSend('repeat'); xSend('dislike');
  await wait(1100);
  xSend('speed', 1.5); xSend('speed', 9); xSend('speed', 'fast'); xSend('speed', 0.1);
  xSend('skip', -10); xSend('skip', 500); xSend('skip', 'x');
  await wait(1100);
  xSend('sleep', '30'); xSend('sleep', 'end'); xSend('sleep', 'off'); xSend('sleep', '0'); xSend('sleep', '9999'); xSend('sleep', 'abc');
  await wait(600);
  assert(['like', 'shuffle', 'repeat', 'dislike'].every((c) => xGot(c).length === 1), 'like, shuffle, repeat, dislike are passed on');
  assert.deepStrictEqual(xGot('speed').map((m) => m.value), [1.5], 'only sane speeds get through');
  assert.deepStrictEqual(xGot('skip').map((m) => m.value), [-10], 'only skips within two minutes get through');
  assert.deepStrictEqual(xGot('sleep').map((m) => m.value), ['30', 'end', 'off'], 'only valid sleep timers get through');
  await wait(1100);
  xSend('add_to_playlist', 'PLabc123|current'); xSend('add_to_playlist', 'PLabc123|AAAAAAAAAAA'); xSend('add_to_playlist', 'PLabc123|bad'); xSend('add_to_playlist', 'x');
  xSend('skip_ad');
  await wait(300);
  assert.deepStrictEqual(xGot('add_to_playlist').map((m) => m.value), ['PLabc123|current', 'PLabc123|AAAAAAAAAAA'], 'only well-formed playlist additions pass');
  assert(xGot('skip_ad').length === 1, 'skip ad is passed on');
  xPc.send(JSON.stringify({ type: 'state', state: { title: 'T', artist: 'A', playing: true, speed: 1.25, like: 'like', repeat: 'one', shuffle: true, sleep: 90 } }));
  xPc.send(JSON.stringify({ type: 'state', state: { title: 'T', artist: 'A', playing: true, speed: 99, like: '<x>', repeat: 'weird', shuffle: 'yes', sleep: 'soon' } }));
  await wait(200);
  const sts = xPhone.msgs.filter((m) => m.type === 'state').map((m) => m.state);
  assert(sts[0].speed === 1.25 && sts[0].like === 'like' && sts[0].repeat === 'one' && sts[0].shuffle === true && sts[0].sleep === 90, 'extra state reaches the phone');
  assert(sts[1].speed === 2 && sts[1].like === '' && sts[1].repeat === 'none' && sts[1].shuffle === null && sts[1].sleep === null, 'bad extra state is cleaned');
  await wait(1100);
  xSend('save_playlist', 'Road trip'); xSend('save_playlist', '   '); xSend('save_playlist', '');
  await wait(300);
  assert.deepStrictEqual(xGot('save_playlist').map((m) => m.value), ['Road trip'], 'a playlist name is required and passed on');
  xPc.send(JSON.stringify({ type: 'saved', ok: true, title: 'Road trip', count: 12, playlistId: 'PLx' }));
  await wait(200);
  const sv = xPhone.msgs.find((m) => m.type === 'saved');
  assert(sv && sv.ok && sv.title === 'Road trip' && sv.count === 12, 'the result reaches the phone');
  // Open or switch the site: only the helper hears it, and only well-formed values
  const xAgent = await open('agent', xTok);
  await wait(300);
  xAgent.send(JSON.stringify({ type: 'caps', yt: true }));
  await wait(250);
  const stNow = () => xPhone.msgs.filter((m) => m.type === 'pc_status').pop();
  assert(stNow().helper === true && stNow().yt === true, 'the phone is told the helper is there and YouTube is switched on');
  await wait(1100);
  xSend('open_site', 'swap_yt'); await wait(2100); xSend('open_site', 'ytm'); await wait(2100);
  xSend('open_site', 'evil'); await wait(2100); xSend('open_site', 'swap_ytm;x');
  await wait(400);
  const siteMsgs = xAgent.msgs.filter((m) => m.type === 'site');
  assert.deepStrictEqual(siteMsgs.map((m) => [m.site, m.swap]), [['yt', true], ['ytm', false]], 'the helper gets valid requests only');
  assert(!xPc.msgs.some((m) => m.cmd === 'open_site'), 'the tab never sees open_site');
  xAgent.send(JSON.stringify({ type: 'caps', yt: false }));
  await wait(250);
  assert(stNow().yt === false, 'turning YouTube off in the extension reaches the phone');
  xAgent.close();
  [xPc, xPhone].forEach((w) => w.close());

  // ---- Access codes: a token alone is not enough ----
  const crypto2 = require('crypto');
  // PC helper: lets a phone ask the extension to reopen YouTube Music when no tab is connected
  const wTok = 'wakewakewakewakewake_5555';
  const wPhone = await open('phone', wTok);
  const wAgent = await open('agent', wTok);
  await wait(100);
  assert(wPhone.msgs.some((m) => m.type === 'pc_status' && !m.online && m.wake), 'phone is told it can wake the PC');
  wPhone.send(JSON.stringify({ type: 'cmd', cmd: 'open_music' }));
  await wait(100);
  assert(wAgent.msgs.some((m) => m.type === 'wake'), 'helper receives the wake request');
  wPhone.send(JSON.stringify({ type: 'cmd', cmd: 'open_music' }));
  await wait(100);
  assert.strictEqual(wAgent.msgs.filter((m) => m.type === 'wake').length, 1, 'wake requests are rate limited');
  const wPc = await open('pc', wTok);
  await wait(100);
  assert(wPhone.msgs.some((m) => m.type === 'pc_status' && m.online && !m.wake), 'wake is off once the tab is connected');
  wPhone.send(JSON.stringify({ type: 'cmd', cmd: 'open_music' }));
  wAgent.send(JSON.stringify({ type: 'cmd', cmd: 'play' }));
  await wait(100);
  assert.strictEqual(wAgent.msgs.filter((m) => m.type === 'wake').length, 1, 'no wake while the PC is online');
  assert(!wPc.msgs.some((m) => m.cmd === 'play'), 'the helper cannot send commands');
  const lastSt = () => wPhone.msgs.filter((m) => m.type === 'pc_status').pop();
  assert(wPhone.msgs.some((m) => m.type === 'pc_status' && !m.online && m.why === 'tab' && m.ago === -1), 'tab never seen yet: helper only');
  wPc.close();
  await wait(150);
  assert(lastSt().why === 'tab' && lastSt().ago >= 0 && lastSt().ago < 2000, 'tab gone while Chrome helper stays: reason tab, recent');
  wAgent.close();
  await wait(150);
  assert(lastSt().why === 'chrome' && lastSt().ago >= 0, 'helper gone too: reason chrome');
  wPhone.close();
  [wAgent, wPc].forEach((w) => w.close());

  // ---- Home shelves, related songs, suggestions, code version ----
  const hTok = 'homehomehomehomehome_66666';
  const hPc = await open('pc', hTok);
  const hPhone = await open('phone', hTok);
  await wait(100);
  hPhone.send(JSON.stringify({ type: 'cmd', cmd: 'related', value: 'current' }));
  hPhone.send(JSON.stringify({ type: 'cmd', cmd: 'related', value: 'AAAAAAAAAA1' }));
  hPhone.send(JSON.stringify({ type: 'cmd', cmd: 'related', value: '../etc' }));
  hPhone.send(JSON.stringify({ type: 'cmd', cmd: 'suggest', value: 'daft pu' }));
  hPhone.send(JSON.stringify({ type: 'cmd', cmd: 'suggest', value: '   ' }));
  hPhone.send(JSON.stringify({ type: 'cmd', cmd: 'library', value: 'home' }));
  await wait(150);
  const homeGot = hPc.msgs.filter((m) => m.type === 'cmd' && m.cmd !== 'get_state').map((m) => `${m.cmd} ${m.value}`);
  assert.deepStrictEqual(homeGot, ['related current', 'related AAAAAAAAAA1', 'suggest daft pu', 'library home'], 'related, suggest and home commands are validated');
  hPc.send(JSON.stringify({ type: 'library', section: 'home', items: [], shelves: [
    { title: 'Listen again', items: [{ kind: 'song', videoId: 'AAAAAAAAAA1', title: 'T', subtitle: 'S' }, { kind: 'song', videoId: 'bad', title: 'x' }] },
    { title: 'Empty shelf', items: [] }, { title: '', items: [{ kind: 'song', videoId: 'AAAAAAAAAA2', title: 'U' }] }] }));
  hPc.send(JSON.stringify({ type: 'suggest', query: 'daft pu', items: ['daft punk', 5, 'שלום', ''] }));
  hPc.send(JSON.stringify({ type: 'version', version: '2026.10.25-abc' }));
  await wait(150);
  const lib = hPhone.msgs.find((m) => m.type === 'library' && m.section === 'home');
  assert(lib && lib.shelves.length === 1 && lib.shelves[0].title === 'Listen again' && lib.shelves[0].items.length === 1, 'home shelves are cleaned (bad rows and empty shelves dropped)');
  const sg = hPhone.msgs.find((m) => m.type === 'suggest');
  assert.deepStrictEqual(sg.items, ['daft punk', 'שלום'], 'suggestions keep any language and drop junk');
  assert(hPhone.msgs.some((m) => m.type === 'pc_status' && m.online && m.version === '2026.10.25-abc'), 'phones are told the PC code version');
  [hPc, hPhone].forEach((w) => w.close());

  // ---- Do-not-play list commands ----
  const bTok = 'blockblockblockblock_88888';
  const bPc = await open('pc', bTok);
  const bPhone = await open('phone', bTok);
  await wait(100);
  for (const [c, v] of [['block_current', 'artist'], ['block_current', 'bogus'], ['block_remove', 'song:AAAAAAAAAA1'], ['block_remove', 'artist:Daft Punk'], ['block_remove', 'song:../x'], ['block_remove', 'other:x'], ['block_list', undefined]]) {
    bPhone.send(JSON.stringify({ type: 'cmd', cmd: c, value: v }));
  }
  await wait(150);
  const blockGot = bPc.msgs.filter((m) => m.type === 'cmd' && m.cmd !== 'get_state').map((m) => `${m.cmd} ${m.value}`);
  assert.deepStrictEqual(blockGot, ['block_current artist', 'block_current song', 'block_remove song:AAAAAAAAAA1', 'block_remove artist:Daft Punk', 'block_list undefined'], 'block commands are validated');
  bPc.send(JSON.stringify({ type: 'blocklist', items: [{ kind: 'song', id: 'AAAAAAAAAA1', title: 'T' }, { kind: 'artist', id: 'שלום', title: 'שלום' }, { kind: 'bad', id: 'x' }, 7] }));
  bPc.send(JSON.stringify({ type: 'state', state: { title: 'x', artist: 'y', playing: true, site: 'yt' } }));
  await wait(150);
  const bl = bPhone.msgs.find((m) => m.type === 'blocklist');
  assert(bl && bl.items.length === 2 && bl.items[1].id === 'שלום', 'block list is cleaned and keeps any language');
  assert(bPhone.msgs.some((m) => m.type === 'state' && m.state.site === 'yt'), 'phone is told which site is playing');
  [bPc, bPhone].forEach((w) => w.close());

  // ---- Undo / multi-select commands ----
  const uTok = 'undoundoundoundo_9999999';
  const uPc = await open('pc', uTok);
  const uPhone = await open('phone', uTok);
  await wait(100);
  const A = 'AAAAAAAAAA1', B = 'BBBBBBBBBB2';
  for (const [c, v] of [
    ['queue_restore', `0;${A},${B}`], ['queue_restore', `0;${A}|2;${B}`], ['queue_restore', `x;${A}`], ['queue_restore', `0;${A.slice(1)}`],
    ['yt_remove_many', `1:${A},0:${B}`], ['yt_remove_many', `1:${A};drop`], ['yt_remove_many', ''],
    ['yt_move_many', `top;${A},${B}`], ['yt_move_many', `middle;${A}`], ['yt_move_many', `bottom;${A.slice(2)}`],
  ]) uPhone.send(JSON.stringify({ type: 'cmd', cmd: c, value: v }));
  await wait(150);
  const uGot = uPc.msgs.filter((m) => m.type === 'cmd' && m.cmd !== 'get_state').map((m) => `${m.cmd} ${m.value}`);
  assert.deepStrictEqual(uGot, [`queue_restore 0;${A},${B}`, `queue_restore 0;${A}|2;${B}`, `yt_remove_many 1:${A},0:${B}`, `yt_move_many top;${A},${B}`], 'restore and many-song commands are validated');
  uPc.send(JSON.stringify({ type: 'ytqueue', items: [{ kind: 'song', videoId: A, title: 'T', explicit: true }, { kind: 'song', videoId: B, title: 'U', explicit: 'yes' }] }));
  const uyq = await waitForMessage(uPhone,m=>m.type==='ytqueue','explicit flag queue snapshot');
  assert(uyq && uyq.items[0].explicit === true && uyq.items[1].explicit === undefined, 'explicit flag is passed on only when it is true');
  [uPc, uPhone].forEach((w) => w.close());

  process.env.ACCESS_CODE = 'open-sesame-123';
  process.env.PC_CODE = 'pc-secret-456';
  const cTok = 'codecodecodecodecodecode_77';
  const proof = (code, role, nonce) => crypto2.createHmac('sha256', code).update(`${cTok}|${role}|${nonce}`).digest('hex');
  // Connects, answers the challenge with `code` (or not at all), resolves once authed or closed.
  const connectCoded = (role, code, { name, ip = '198.51.100.1', answer = true } = {}) => new Promise((resolve, reject) => {
    const w = new WebSocket(`ws://localhost:${port}/ws?role=${role}&token=${cTok}`, { headers: { 'x-forwarded-for': ip } });
    w.msgs = [];
    w.on('message', (d) => {
      const m = JSON.parse(d.toString());
      w.msgs.push(m);
      if (m.type === 'challenge' && answer) w.send(JSON.stringify({ type: 'auth', proof: proof(code, role, m.nonce), name }));
      if (m.type === 'authed') resolve({ w, closed: false });
    });
    w.on('close', (c) => resolve({ w, closed: true, code: c }));
    w.on('error', reject);
  });
  const pcOk = await connectCoded('pc', 'pc-secret-456');
  assert.ok(!pcOk.closed && pcOk.w.msgs.some((m) => m.type === 'authed' && m.guarded === true), 'PC with the right code gets in');
  const phoneOk = await connectCoded('phone', 'open-sesame-123', { name: 'Almog’s phone' });
  assert.ok(!phoneOk.closed, 'phone with the right code gets in');
  const directId='b'.repeat(32),directSdp='v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 udp 123 192.168.1.2 12345 typ host\r\n';
  phoneOk.w.send(JSON.stringify({type:'direct_offer',id:directId,sdp:directSdp.replace('typ host','typ relay')}));await wait(100);
  assert(!pcOk.w.msgs.some(m=>m.type==='direct_offer'),'non-host candidate refused');
  phoneOk.w.send(JSON.stringify({type:'direct_offer',id:directId,sdp:directSdp}));await wait(100);
  assert(pcOk.w.msgs.some(m=>m.type==='direct_offer'&&m.id===directId),'authenticated owner signal forwarded');
  pcOk.w.send(JSON.stringify({type:'direct_answer',id:'c'.repeat(32),sdp:directSdp}));await wait(100);
  assert(!phoneOk.w.msgs.some(m=>m.type==='direct_answer'),'unmatched signal rejected');
  pcOk.w.send(JSON.stringify({type:'direct_answer',id:directId,sdp:directSdp}));await wait(100);
  assert(phoneOk.w.msgs.some(m=>m.type==='direct_answer'&&m.id===directId),'answer returned to requesting owner');
  phoneOk.w.send(JSON.stringify({type:'direct_close',id:directId}));await wait(100);
  assert(pcOk.w.msgs.some(m=>m.type==='direct_close'&&m.id===directId),'peer closed by owner');
  assert.ok(!phoneOk.w.msgs.some((m) => m.type === 'state' || m.type === 'pc_status') || phoneOk.w.msgs.findIndex((m) => m.type === 'challenge') < phoneOk.w.msgs.findIndex((m) => m.type === 'pc_status'), 'nothing is sent before the code is verified');

  // Native status is separate from music and available only to an authenticated owner.
  {
    const native=await connectCoded('native','pc-secret-456',{ip:'198.51.100.40'});
    assert(!native.closed,'native companion authenticated');
    native.w.send(JSON.stringify({type:'native_snapshot',version:'0.1.0.3',uptime:123,ramTotal:16384,ramAvailable:8192,power:'ac',battery:93,privateField:'must not travel'}));
    await wait(100);
    const ask=(w,request)=>w.send(JSON.stringify({type:'cmd',cmd:'native_status',value:{request}}));
    const find=(w,request)=>w.msgs.find(m=>m.type==='native_status'&&m.request===request);
    ask(phoneOk.w,'native1');await wait(100);
    const state=find(phoneOk.w,'native1').data.state;
    assert.strictEqual(state.ramAvailable,8192);
    assert.strictEqual(state.battery,93);
    assert(!('privateField' in state),'only allowlisted fields');
    const wrong=await connectCoded('native','open-sesame-123',{ip:'198.51.100.41'});
    assert(wrong.closed&&wrong.code===4003,'native needs PC code');
    const duplicate=await connectCoded('native','pc-secret-456',{ip:'198.51.100.42'});
    assert(duplicate.closed&&duplicate.code===4000,'native duplicate cannot replace active connection');
    assert.strictEqual(native.w.readyState,1);
    phoneOk.w.send(JSON.stringify({type:'native_snapshot',ramTotal:1}));
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'eval',value:'forbidden'}));
    await wait(100);
    assert(!native.w.msgs.some(m=>m.type==='cmd'),'no command forwarded to native');
    const action=(w,request,action,value)=>w.send(JSON.stringify({type:'cmd',cmd:'native_action',value:{request,action,value}}));
    action(phoneOk.w,'disabled','volume',50);await wait(100);
    assert(find(phoneOk.w,'disabled').error,'read-only companion cannot be controlled');
    assert(!native.w.msgs.some(m=>m.type==='native_action'));
    // File access is independent of audio/browser controls and never forwards mutations or paths.
    native.w.send(JSON.stringify({type:'native_snapshot',controls:false,filesEnabled:true,fileFavorites:true,fileLive:true}));await wait(100);
    const fileKey=require('crypto').generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'der',type:'spki'}).toString('base64');
    const fileAsk=(w,request,action,entry='')=>w.send(JSON.stringify({type:'cmd',cmd:'pc_files',value:{request,action,entry,page:0,key:fileKey}}));
    fileAsk(phoneOk.w,'file_delete','delete','desktop');await wait(100);
    fileAsk(phoneOk.w,'file_escape','list','../private');await wait(100);
    assert(!native.w.msgs.some(m=>m.type==='files_request'),'invalid file requests are never forwarded');
    fileAsk(phoneOk.w,'file_roots','roots');await wait(100);
    const fr=native.w.msgs.find(m=>m.type==='files_request');assert(fr&&fr.action==='roots');
    native.w.send(JSON.stringify({type:'files_result',id:'0'.repeat(32),index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));await wait(100);
    assert(!phoneOk.w.msgs.some(m=>m.type==='pc_files'&&m.request==='file_roots'),'unmatched file result ignored');
    native.w.send(JSON.stringify({type:'files_result',id:fr.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));
    await waitForMessage(phoneOk.w,m=>m.type==='pc_files'&&m.request==='file_roots'&&m.data==='YWJj','opaque result returned to originating owner');
    await wait(400);
    fileAsk(phoneOk.w,'fav_path','favorite_add','../private');await wait(100);
    assert.equal(native.w.msgs.filter(m=>m.type==='files_request').length,1,'favorite raw path rejected');
    fileAsk(phoneOk.w,'fav_list','favorites');await wait(100);
    const favReq=native.w.msgs.filter(m=>m.type==='files_request').at(-1);assert.equal(favReq.action,'favorites');
    native.w.send(JSON.stringify({type:'files_result',id:favReq.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));await wait(400);
    fileAsk(phoneOk.w,'fav_add','favorite_add','a'.repeat(32));await wait(100);
    const addReq=native.w.msgs.filter(m=>m.type==='files_request').at(-1);assert.equal(addReq.action,'favorite_add');
    native.w.send(JSON.stringify({type:'files_result',id:addReq.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));await wait(400);
    fileAsk(phoneOk.w,'live_bad','live','../private');await wait(100);
    fileAsk(phoneOk.w,'live_ok','live','a'.repeat(32));await wait(100);
    const liveReq=native.w.msgs.filter(m=>m.type==='files_request').at(-1);assert.equal(liveReq.action,'live');assert.equal(liveReq.revision,'');
    native.w.send(JSON.stringify({type:'files_result',id:liveReq.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));await wait(400);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:false,filesEnabled:false}));await wait(100);
    fileAsk(phoneOk.w,'file_disabled','roots');await wait(100);
    assert(phoneOk.w.msgs.some(m=>m.type==='pc_files'&&m.request==='file_disabled'&&m.error));
    assert.equal(native.w.msgs.filter(m=>m.type==='files_request').length,4,'disabled file access not forwarded');
    await wait(1100);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:false,filesEnabled:true,fileWatches:true}));await wait(100);
    fileAsk(phoneOk.w,'watch_path','watch_add','../private');await wait(100);
    assert.equal(native.w.msgs.filter(m=>m.type==='files_request').length,4,'watch raw path rejected');
    fileAsk(phoneOk.w,'watch_list','watches');await wait(100);
    const watchReq=native.w.msgs.filter(m=>m.type==='files_request').at(-1);assert.equal(watchReq.action,'watches');
    native.w.send(JSON.stringify({type:'files_result',id:watchReq.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));await wait(400);
    native.w.send(JSON.stringify({type:'document_changed',count:1,name:'private.docx'}));await wait(100);
    assert(phoneOk.w.msgs.some(m=>m.type==='document_changed'&&m.count===1&&!('name' in m)),'generic change sent to owner without name');
    await wait(1100);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:false,filesEnabled:true,fileEditCopy:true}));await wait(100);
    fileAsk(phoneOk.w,'edit_path','edit_prepare','../private');await wait(100);
    assert(!native.w.msgs.some(m=>m.request==='edit_path'),'raw edit path rejected');
    fileAsk(phoneOk.w,'edit_prepare','edit_prepare','a'.repeat(32));
    const editPrep=await waitForMessage(native.w,m=>m.request==='edit_prepare','edit prepare forwarded');assert(editPrep&&editPrep.action==='edit_prepare');
    native.w.send(JSON.stringify({type:'files_result',id:editPrep.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));
    await waitForMessage(phoneOk.w,m=>m.type==='pc_files'&&m.request==='edit_prepare'&&m.data==='YWJj','encrypted edit preparation response');
    await wait(400); // retain the existing test's pacing of file requests
    const editValue={request:'edit_bad',action:'edit_copy',entry:'a'.repeat(32),page:0,key:fileKey,editRevision:'b'.repeat(32),editIv:'A'.repeat(16),editData:'not-valid!'};
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'pc_files',value:editValue}));await wait(100);
    assert(!native.w.msgs.some(m=>m.request==='edit_bad'),'invalid ciphertext rejected');
    const editData='A'.repeat(2000);
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'pc_files',value:{...editValue,request:'edit_valid',editData,text:'must not forward'}}));
    const forwardedEdit=await waitForMessage(native.w,m=>m.request==='edit_valid','bounded encrypted edit forwarded');assert(forwardedEdit&&forwardedEdit.editData===editData&&!('text' in forwardedEdit),'bounded encrypted edit forwarded, extra plaintext omitted');
    native.w.send(JSON.stringify({type:'files_result',id:forwardedEdit.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));
    await waitForMessage(phoneOk.w,m=>m.type==='pc_files'&&m.request==='edit_valid'&&m.data==='YWJj','Encrypted edit response');
    await wait(1100); // preserve the intentional file request rate-limit window
    native.w.send(JSON.stringify({type:'native_snapshot',filesEnabled:true,fileLive:true,fileLiveUnsaved:true}));
    await wait(100);
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'native_status',value:{request:'ai_live_capability'}}));await wait(100);
    assert.equal(find(phoneOk.w,'ai_live_capability').data.state.fileLiveUnsaved,true);
    const aiGrant={request:'ai_authorize_live',action:'ai_authorize',entry:'a'.repeat(32),page:0,key:fileKey,
      mode:'schedule',employee:'נועה',allowUnsaved:true,weeklyPrefix:'',consent:true};
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'pc_files',value:aiGrant}));
    // The single request must reach the native peer with exactly the requested
    // scope; a late frame under CI load is not an authentication failure.
    const aiReq=await waitForMessage(native.w,m=>m.type==='files_request'&&m.request==='ai_authorize_live','AI sharing authorization forwarding');
    assert(aiReq.unsaved===true&&aiReq.employee==='נועה'&&aiReq.weeklyPrefix==='','relay preserves requested unsaved scope for Windows authorization');
    native.w.send(JSON.stringify({type:'files_result',id:aiReq.id,index:0,total:1,key:fileKey,iv:'A'.repeat(16),data:'YWJj'}));await wait(100);
    assert(phoneOk.w.msgs.some(m=>m.type==='pc_files'&&m.request==='ai_authorize_live'&&m.data==='YWJj'));
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'ai_share',value:{request:'ai_storage',action:'list'}}));await wait(1100);
    assert(phoneOk.w.msgs.some(m=>m.type==='ai_share'&&m.request==='ai_storage'&&m.error==='AI document storage is not configured on this relay.'));
    const device='a'.repeat(32);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,chromeRunning:true,chromeOpen:true,audio:{volume:25,muted:false,device,devices:[{id:device,name:'Speakers'}]}}));
    await wait(100);
    action(phoneOk.w,'update_disabled','extension_check',null);
    action(phoneOk.w,'companion_disabled','companion_check',null);
    action(phoneOk.w,'invalid','volume',101);
    action(phoneOk.w,'bad_device','output','b'.repeat(32));
    action(phoneOk.w,'arbitrary','powershell','anything');
    await wait(100);
    assert(find(phoneOk.w,'update_disabled').error);
    assert(find(phoneOk.w,'companion_disabled').error);
    assert(find(phoneOk.w,'invalid').error&&find(phoneOk.w,'bad_device').error&&find(phoneOk.w,'arbitrary').error);
    assert(!native.w.msgs.some(m=>m.type==='native_action'),'invalid actions never forwarded');
    action(phoneOk.w,'volume1','volume',45);await wait(100);
    const sent=native.w.msgs.find(m=>m.type==='native_action');
    assert(sent&&sent.action==='volume'&&sent.value===45&&/^[0-9a-f]{32}$/.test(sent.id));
    native.w.send(JSON.stringify({type:'native_result',id:'0'.repeat(32),ok:true,message:'spoof'}));
    await wait(100);assert(!find(phoneOk.w,'volume1'),'wrong request ID ignored');
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,audio:{volume:45,muted:false,device,devices:[{id:device,name:'Speakers'}]}}));
    native.w.send(JSON.stringify({type:'native_result',id:sent.id,ok:true,message:'Windows audio updated.'}));
    await wait(100);
    assert.strictEqual(find(phoneOk.w,'volume1').data.state.audio.volume,45);
    assert.strictEqual(find(phoneOk.w,'volume1').actionOk,true);
    const hash='c'.repeat(64);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,extensionUpdate:{enabled:true,current:'2.4.3',latest:'2.4.4',status:'Signed release available',review:{installed:'2.4.3',version:'2.4.4',hash,details:'ADD "tabs"\n',privateField:'hidden'}}}));
    // Native status reads are rate limited to one every two seconds.
    await wait(2100);
    ask(phoneOk.w,'update_versions');await wait(100);
    const versionReply=find(phoneOk.w,'update_versions');
    assert(versionReply?.data?.state, 'Expected native update snapshot: '+JSON.stringify(versionReply));
    const u=versionReply.data.state.extensionUpdate;
    assert.strictEqual(u.current,'2.4.3');assert.strictEqual(u.latest,'2.4.4');
    assert.strictEqual(u.review.details,'ADD "tabs"\n');assert(!('privateField' in u.review));
    action(phoneOk.w,'wrong_hash','extension_update','d'.repeat(64));
    const wrongHashReply=await waitForMessage(phoneOk.w,m=>m.request==='wrong_hash','wrong archive hash rejected');
    assert(wrongHashReply.error,'only reviewed archive hash is forwarded');
    action(phoneOk.w,'update_check','extension_check',null);await wait(100);
    const checkRequest=native.w.msgs.filter(m=>m.type==='native_action').at(-1);
    assert.strictEqual(checkRequest.action,'extension_check');
    native.w.send(JSON.stringify({type:'native_result',id:checkRequest.id,ok:true,message:'Checked'}));await wait(100);
    assert(find(phoneOk.w,'update_check').actionOk);
    action(phoneOk.w,'update_apply','extension_update',hash);await wait(100);
    const applyRequest=native.w.msgs.filter(m=>m.type==='native_action').at(-1);
    assert.strictEqual(applyRequest.action,'extension_update');assert.strictEqual(applyRequest.value,hash);
    native.w.send(JSON.stringify({type:'native_result',id:applyRequest.id,ok:true,message:'Installed'}));await wait(100);
    assert(find(phoneOk.w,'update_apply').actionOk);
    await wait(2100);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,companionUpdate:{supported:true,enabled:true,current:'0.1.0.7',latest:'0.1.0.8',status:'Available',privateField:'hidden'}}));
    await wait(100);
    ask(phoneOk.w,'companion_versions');await wait(100);
    const cu=find(phoneOk.w,'companion_versions').data.state.companionUpdate;
    assert.strictEqual(cu.current,'0.1.0.7');assert.strictEqual(cu.latest,'0.1.0.8');assert(!('privateField' in cu));
    action(phoneOk.w,'bad_companion','companion_update','0.1.0.9');await wait(100);
    assert(find(phoneOk.w,'bad_companion').error);
    action(phoneOk.w,'companion_check','companion_check',null);await wait(100);
    const checkCompanion=native.w.msgs.filter(m=>m.type==='native_action').at(-1);
    assert.strictEqual(checkCompanion.action,'companion_check');
    native.w.send(JSON.stringify({type:'native_result',id:checkCompanion.id,ok:true,message:'Checked'}));await wait(100);
    assert(find(phoneOk.w,'companion_check').actionOk);
    action(phoneOk.w,'companion_apply','companion_update','0.1.0.8');await wait(100);
    const applyCompanion=native.w.msgs.filter(m=>m.type==='native_action').at(-1);
    assert.strictEqual(applyCompanion.action,'companion_update');assert.strictEqual(applyCompanion.value,'0.1.0.8');
    native.w.send(JSON.stringify({type:'native_result',id:applyCompanion.id,ok:true,message:'Requested'}));await wait(100);
    assert(find(phoneOk.w,'companion_apply').actionOk);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,chromeProfiles:[{id:'Default',name:'Music',user_name:'private@example.com'},{id:'../bad',name:'Bad'},{id:'Profile 2',name:'Personal'}]}));await wait(100);
    action(phoneOk.w,'bad_profile','chrome_profile_open',{profile:'../bad',site:'chrome'});await wait(100);
    assert(find(phoneOk.w,'bad_profile').error);
    action(phoneOk.w,'bad_profile_site','chrome_profile_open',{profile:'Default',site:'https://example.com'});await wait(100);
    assert(find(phoneOk.w,'bad_profile_site').error);
    action(phoneOk.w,'profile_open','chrome_profile_open',{profile:'Profile 2',site:'calendar'});await wait(100);
    const launch=native.w.msgs.filter(m=>m.type==='native_action').at(-1);
    assert.equal(launch.action,'chrome_profile_open');assert.deepStrictEqual(launch.value,{profile:'Profile 2',site:'calendar'});
    native.w.send(JSON.stringify({type:'native_result',id:launch.id,ok:true,message:'Launch requested'}));await wait(100);
    assert.deepStrictEqual(find(phoneOk.w,'profile_open').data.state.chromeProfiles,[{id:'Default',name:'Music'},{id:'Profile 2',name:'Personal'}]);
    // Start a fresh rate-limit window before the additional launch tests.
    await wait(1100);
    action(phoneOk.w,'min_old','chrome_open_minimized',null);await wait(100);
    assert(find(phoneOk.w,'min_old').error);
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,chromeOpen:false,canLaunchChromeMinimized:true,chromeProfiles:[{id:'Profile 2',name:'Personal'}]}));await wait(100);
    action(phoneOk.w,'min_bad','chrome_open_minimized','../Default');await wait(100);
    assert(find(phoneOk.w,'min_bad').error);
    action(phoneOk.w,'min_missing','chrome_open_minimized','Default');await wait(100);
    assert(find(phoneOk.w,'min_missing').error);
    for(const [request,profile] of [['min_default',null],['min_selected','Profile 2']]){
      const before=native.w.msgs.filter(m=>m.type==='native_action').length;
      action(phoneOk.w,request,'chrome_open_minimized',profile);await wait(100);
      const forwarded=native.w.msgs.filter(m=>m.type==='native_action');
      assert.equal(forwarded.length,before+1,'exactly one new minimized launch forwarded');
      const min=forwarded.at(-1);
      assert.equal(min.action,'chrome_open_minimized');assert.strictEqual(min.value,profile);
      native.w.send(JSON.stringify({type:'native_result',id:min.id,ok:true,message:'Chrome launched minimized.'}));await wait(100);
      assert(find(phoneOk.w,request).actionOk);
    }
    native.w.send(JSON.stringify({type:'native_snapshot',controls:true,chromeOpen:true,canLaunchChromeMinimized:true}));await wait(100);
    action(phoneOk.w,'min_existing','chrome_open_minimized',null);await wait(100);
    assert(find(phoneOk.w,'min_existing').error);
    const otherToken='other_native_room_token_12345';
    const isolated=await new Promise((resolve,reject)=>{
      const w=new WebSocket(`ws://localhost:${port}/ws?role=phone&token=${otherToken}`,{headers:{'x-forwarded-for':'198.51.100.43'}});
      w.msgs=[];w.on('message',raw=>{const m=JSON.parse(raw);w.msgs.push(m);if(m.type==='challenge')w.send(JSON.stringify({type:'auth',proof:crypto2.createHmac('sha256','open-sesame-123').update(`${otherToken}|phone|${m.nonce}`).digest('hex')}));if(m.type==='authed')resolve(w);});w.on('error',reject);
    });
    ask(isolated,'other');action(isolated,'cross','chrome_close',null);await wait(100);
    const isolatedData=find(isolated,'other').data;
    // Unified update center includes public relay build metadata even when this room is offline.
    // Explicitly assert that no other room's live PC, browser or payload information leaks.
    assert.deepStrictEqual(isolatedData,{online:false,state:null,browserOnline:false,browserUpdate:null,payload:null,phoneBuild:isolatedData.phoneBuild,ota:isolatedData.ota});
    assert.match(isolatedData.phoneBuild,/^[a-f0-9]{16}$/);
    assert.match(isolatedData.ota.version,/^[a-f0-9]{6,64}$/);
    assert(Number.isInteger(isolatedData.ota.requiresShell)&&isolatedData.ota.requiresShell>=1);
    assert(find(isolated,'cross').error,'other room cannot control Windows');
    assert.deepStrictEqual(native.w.msgs.filter(m=>m.type==='native_action').map(({action,value})=>({action,value})),[
      {action:'volume',value:45},
      {action:'extension_check',value:null},
      {action:'extension_update',value:hash},
      {action:'companion_check',value:null},
      {action:'companion_update',value:'0.1.0.8'},
      {action:'chrome_profile_open',value:{profile:'Profile 2',site:'calendar'}},
      {action:'chrome_open_minimized',value:null},
      {action:'chrome_open_minimized',value:'Profile 2'}
    ],'only authorized Windows actions forwarded, including both minimized launches');
    isolated.close();
    native.w.close();await wait(2200);
    ask(phoneOk.w,'native2');await wait(100);
    assert.equal(find(phoneOk.w,'native2').data.online,false);assert.equal(find(phoneOk.w,'native2').data.state,null,'snapshot removed on disconnect');
  }

  // Verify the relay cache after tab closure, agent disconnect, new phone and disk reload.
  {
    const agent=await connectCoded('agent','pc-secret-456');
    // Chrome tab requests are forwarded only to the authenticated helper, with a correlated response.
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'chrome_tabs',value:{request:'tabs1',action:'list'}}));await wait(100);
    const tabReq=agent.w.msgs.find(m=>m.type==='chrome_tabs_request');
    agent.w.send(JSON.stringify({type:'caps',yt:true,shellBuild:'2.4.8',shellApi:2,otaVersion:'abcdef123456',otaState:'ok',userScriptsReady:true,private:'secret'}));await wait(100);
    await wait(2100);phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'native_status',value:{request:'compat_status'}}));await wait(100);
    const compat=phoneOk.w.msgs.find(m=>m.type==='native_status'&&m.request==='compat_status');
    assert(compat?.data?.browserUpdate,'live shell metadata reaches owner');assert.equal(compat.data.browserUpdate.shellApi,2);assert(!('private' in compat.data.browserUpdate));assert(Number.isInteger(compat.data.ota.requiresShell));
    assert(tabReq&&tabReq.action==='list'&&/^[0-9a-f]{32}$/.test(tabReq.id));
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:'0'.repeat(32),ok:true,tabs:[]}));await wait(100);
    assert(!phoneOk.w.msgs.some(m=>m.type==='chrome_tabs'&&m.request==='tabs1'),'wrong tab response id rejected');
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:tabReq.id,ok:true,total:1,tabs:[{id:12,title:'Test page',url:'https://private.example/path',active:true,windowId:1}]}));await wait(100);
    const tabReply=phoneOk.w.msgs.find(m=>m.type==='chrome_tabs'&&m.request==='tabs1');
    assert(tabReply&&tabReply.tabs[0].title==='Test page'&&!('url' in tabReply.tabs[0]),'tab response is allowlisted');
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'chrome_tabs',value:{request:'tabBad',action:'navigate',tabId:12}}));await wait(100);
    assert(phoneOk.w.msgs.some(m=>m.type==='chrome_tabs'&&m.request==='tabBad'&&m.error),'arbitrary tab actions denied');
    const browserRequest=async(action,value={})=>{
      const request='browser_'+action;
      phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'chrome_tabs',value:{request,action,...value}}));await wait(100);
      return {request,forward:agent.w.msgs.filter(m=>m.type==='chrome_tabs_request').pop()};
    };
    const mute=await browserRequest('mute',{tabId:12});assert(mute.forward.action==='mute'&&mute.forward.tabId===12);
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:mute.forward.id,ok:true,tabs:[{id:12,title:'Test',muted:true}],advanced:true}));await wait(100);
    assert(phoneOk.w.msgs.some(m=>m.request===mute.request&&m.tabs?.[0]?.muted&&m.advanced));
    const recent=await browserRequest('recent');assert(recent.forward.action==='recent');
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:recent.forward.id,ok:true,recent:[{sessionId:'123',title:'Closed page',url:'https://private.example'}]}));await wait(100);
    const rec=phoneOk.w.msgs.find(m=>m.request===recent.request);assert.deepStrictEqual(rec.recent,[{sessionId:'123',title:'Closed page'}]);
    const restore=await browserRequest('restore',{sessionId:'123'});assert(restore.forward.action==='restore'&&restore.forward.sessionId==='123');
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:restore.forward.id,ok:true,recent:[]}));await wait(100);
    const ext=await browserRequest('extensions');assert(ext.forward.action==='extensions');
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:ext.forward.id,ok:true,extensions:[{name:'Tab Helper',version:'2.4.7',enabled:true,id:'private-id',permissions:['tabs']}]}));await wait(100);
    assert.deepStrictEqual(phoneOk.w.msgs.find(m=>m.request===ext.request).extensions,[{name:'Tab Helper',version:'2.4.7',enabled:true}]);
    const nav=await browserRequest('navigate',{url:'https://example.org/'});assert(nav.forward.action==='navigate'&&nav.forward.url==='https://example.org/');
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:nav.forward.id,ok:true,tabs:[]}));await wait(100);
    await browserRequest('calendar_sync');
    assert(phoneOk.w.msgs.some(m=>m.request==='browser_calendar_sync'&&m.error?.includes('2.4.10')),'old shell receives upgrade hint');
    agent.w.send(JSON.stringify({type:'caps',yt:true,shellBuild:'2.4.10',shellApi:2}));await wait(100);
    const sync=await browserRequest('calendar_sync',{url:'https://example.org/private'});
    assert.equal(sync.forward.action,'calendar_sync');assert(!('url' in sync.forward));
    agent.w.send(JSON.stringify({type:'chrome_tabs_result',id:sync.forward.id,ok:true,synced:true,reused:true,tabs:[{id:12,title:'Private'}]}));await wait(100);
    const syncReply=phoneOk.w.msgs.filter(m=>m.request===sync.request).at(-1);
    assert.equal(syncReply.synced,true);assert.equal(syncReply.reused,true);assert(!('tabs' in syncReply));
    for(const [i,url] of ['javascript:alert(1)','file:///C:/test','chrome://settings','https://user:pass@example.org'].entries()){
      phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'chrome_tabs',value:{request:'unsafe'+i,action:'navigate',url}}));await wait(100);
      assert(phoneOk.w.msgs.some(m=>m.request==='unsafe'+i&&m.error),'unsafe navigation rejected');
    }
    // Preference relay allows only owner and native companion requests, with exact read-back.
    await wait(1100);
    const prefNative=await connectCoded('native','pc-secret-456');
    const settingsRequest=(request,action,key,value)=>({request,action,key,value});
    const sendPref=(w,request,action,key,value)=>w.send(JSON.stringify({type:'cmd',cmd:'extension_settings',value:settingsRequest(request,action,key,value)}));
    const forwarded=()=>agent.w.msgs.filter(m=>m.type==='extension_settings_request');
    const reply=(req,data)=>agent.w.send(JSON.stringify({type:'extension_settings_result',id:req.id,ok:true,settings:data}));
    const data={values:{reloadShellAtStartup:false,calendar:true,youtube:false,sound:false,token:'private'},permissions:{reloadShellAtStartup:true,calendar:true,youtube:false,sound:true},agent:true,remoteTabs:true,remoteBrowserTools:false,backup:true,pcCode:'private'};
    sendPref(phoneOk.w,'pref_get','get');await wait(120);
    const firstPref=forwarded().at(-1);assert(firstPref&&firstPref.action==='get');
    reply({...firstPref,id:'0'.repeat(32)},data);await wait(80);
    assert(!phoneOk.w.msgs.some(m=>m.request==='pref_get'));
    reply(firstPref,data);await wait(120);
    const confirmed=phoneOk.w.msgs.find(m=>m.request==='pref_get');
    assert(confirmed.settings.values.calendar===true&&!('token' in confirmed.settings.values)&&!('pcCode' in confirmed.settings));
    const count=forwarded().length;
    sendPref(phoneOk.w,'pref_bad','set','agent',false);await wait(120);
    assert(forwarded().length===count&&phoneOk.w.msgs.some(m=>m.request==='pref_bad'&&m.error));
    prefNative.w.send(JSON.stringify({type:'extension_settings',...settingsRequest('native_pref','set','sound',true)}));await wait(120);
    const nativePref=forwarded().at(-1);assert(nativePref.action==='set'&&nativePref.key==='sound'&&nativePref.value===true);
    reply(nativePref,data);await wait(120);
    assert(prefNative.w.msgs.some(m=>m.request==='native_pref'&&m.error),'mismatched read-back rejected');
    prefNative.w.send(JSON.stringify({type:'extension_settings',...settingsRequest('native_pref_ok','set','sound',true)}));await wait(120);
    reply(forwarded().at(-1),{...data,values:{...data.values,sound:true}});await wait(120);
    assert(prefNative.w.msgs.some(m=>m.request==='native_pref_ok'&&m.settings?.values.sound===true));
    prefNative.w.close();
    const at=Date.now(), start=at+3600000,end=start+1800000;
    const event={title:'Server cached event',date:new Date(start).toISOString().slice(0,10),start,end,time:'14:00 עד 14:30',live:true};
    agent.w.send(JSON.stringify({type:'calendar_snapshot',status:'ok',at,items:[event]}));
    await wait(150);
    const latestCal=w=>w.msgs.filter(m=>m.type==='calendar').pop();
    assert.strictEqual(latestCal(phoneOk.w).items[0].end,end,'end time reaches phone');
    agent.w.send(JSON.stringify({type:'calendar_snapshot',status:'offline',items:[]}));
    await wait(150);
    assert.strictEqual(latestCal(phoneOk.w).status,'cached');
    assert.strictEqual(latestCal(phoneOk.w).items[0].title,event.title);
    agent.w.close(); await wait(150);
    phoneOk.w.send(JSON.stringify({type:'cmd',cmd:'calendar_get'}));await wait(150);
    assert.strictEqual(latestCal(phoneOk.w).items[0].end,end,'PC disconnected, end time still cached');
    const newPhone=await connectCoded('phone','open-sesame-123');
    await wait(150);
    assert.strictEqual(latestCal(newPhone.w).items[0].title,event.title,'new authenticated phone can read server cache');
    newPhone.w.close();
    const stored=require('./calendar-cache').createCalendarCache(process.env.CALENDAR_CACHE_FILE);
    assert.strictEqual(stored.get(cTok).items[0].end,end,'disk cache survives reopening');
    assert.strictEqual(stored.get('another-private-room'),null,'room cache isolation');
    assert(!require('fs').readFileSync(process.env.CALENDAR_CACHE_FILE,'utf8').includes(cTok),'raw room token is not persisted');
  }

  // Token only (wrong code): refused, and gets nothing
  const bad = await connectCoded('phone', 'wrong-code');
  assert.ok(bad.closed && bad.code === 4003, 'wrong phone code refused with 4003');
  assert.ok(!bad.w.msgs.some((m) => m.type === 'pc_status' || m.type === 'state'), 'a refused phone learns nothing');
  // The phone's code does not open the PC slot, and the real PC is not kicked off
  const badPc = await connectCoded('pc', 'open-sesame-123');
  assert.ok(badPc.closed && badPc.code === 4003, 'PC slot needs the PC code');
  assert.strictEqual(pcOk.w.readyState, 1, 'the real PC was not replaced');
  // A connection that never answers cannot send commands
  const mute = await new Promise((resolve) => {
    const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&token=${cTok}`, { headers: { 'x-forwarded-for': '198.51.100.2' } });
    w.on('open', () => { w.send(JSON.stringify({ type: 'cmd', cmd: 'toggle' })); setTimeout(() => { w.close(); resolve(); }, 300); });
  });
  pcOk.w.msgs.length = 0;
  await wait(100);
  assert.ok(!pcOk.w.msgs.some((m) => m.type === 'cmd' && m.cmd === 'toggle'), 'commands before the code are ignored');

  // Names: the PC is told who added a song; unnamed devices fall back to the device label
  phoneOk.w.send(JSON.stringify({ type: 'cmd', cmd: 'play_next', value: 'AAAAAAAAAA1' }));
  phoneOk.w.send(JSON.stringify({ type: 'name', name: '  Dana <b>phone</b>  ' }));
  await wait(80);
  phoneOk.w.send(JSON.stringify({ type: 'cmd', cmd: 'queue_end', value: 'BBBBBBBBBB2' }));
  phoneOk.w.send(JSON.stringify({ type: 'cmd', cmd: 'radio', value: 'current' }));
  phoneOk.w.send(JSON.stringify({ type: 'cmd', cmd: 'radio', value: 'AAAAAAAAAA1' }));
  phoneOk.w.send(JSON.stringify({ type: 'cmd', cmd: 'radio', value: 'nope nope' }));
  phoneOk.w.send(JSON.stringify({ type: 'cmd', cmd: 'health' }));
  await wait(300);
  const cmds = pcOk.w.msgs.filter((m) => m.type === 'cmd' && m.cmd !== 'get_state');
  assert.strictEqual(cmds[0].by, 'Almog’s phone', 'name given at login is used');
  assert.strictEqual(cmds[1].by, 'Dana bphoneb', 'renamed, and markup characters stripped');
  assert.deepStrictEqual(cmds.slice(2).map((m) => m.cmd + ' ' + (m.value ?? '')), ['radio current', 'radio AAAAAAAAAA1', 'health quick'], 'radio and health pass, a bad radio id does not');
  // Health results and "added by" labels reach phones, cleaned
  pcOk.w.send(JSON.stringify({ type: 'health', checks: [{ name: 'Queue', ok: true, detail: 'ok\n<script>' }, { name: 'Volume', ok: false, detail: 'no setVolume' }] }));
  pcOk.w.send(JSON.stringify({ type: 'ytqueue', items: [{ kind: 'song', videoId: 'AAAAAAAAAA1', title: 'T', by: 'Dana <i>' }] }));
  await wait(200);
  const hm = phoneOk.w.msgs.find((m) => m.type === 'health');
  assert.deepStrictEqual(hm.checks.map((c) => [c.name, c.ok]), [['Queue', true], ['Volume', false]]);
  assert.ok(!/[\n\r]/.test(hm.checks[0].detail), 'health text has no control characters');
  assert.strictEqual(phoneOk.w.msgs.find((m) => m.type === 'ytqueue').items[0].by, 'Dana i', 'added-by label cleaned');

  // Five wrong codes from one address block it for a while (the blocked address can't even connect)
  for (let i = 0; i < 5; i++) await connectCoded('phone', 'nope', { ip: '203.0.113.99' });
  const blocked = await new Promise((resolve) => {
    const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&token=${cTok}`, { headers: { 'x-forwarded-for': '203.0.113.99' } });
    w.on('open', () => resolve('connected')); w.on('error', (e) => resolve(String(e.message)));
  });
  assert.ok(/429/.test(blocked), 'address blocked after repeated wrong codes: ' + blocked);
  const elsewhere = await connectCoded('phone', 'open-sesame-123', { ip: '203.0.113.50' });
  assert.ok(!elsewhere.closed, 'other addresses are not affected');
  assert.ok(logLines.some((l) => /WRONG code/.test(l)) && !logLines.some((l) => l.includes('open-sesame-123') || l.includes('pc-secret-456')), 'wrong codes are logged, codes never are');
  elsewhere.w.close(); phoneOk.w.close(); pcOk.w.close();
  delete process.env.ACCESS_CODE; delete process.env.PC_CODE;
  await wait(100);

  // ---- Pairing a second phone with a short code ----
  {
    const PT = 'pairpairpairpairpairpair_1';
    const pcP = await open('pc', PT);
    let owner = await open('phone', PT);
    await wait(100);
    owner.send(JSON.stringify({ type: 'cmd', cmd: 'pair_start' }));
    await wait(150);
    const pcMsg = owner.msgs.find((m) => m.type === 'pair_code');
    assert.ok(pcMsg && /^[A-Z2-9]{8}$/.test(pcMsg.code) && pcMsg.ttl === 120, 'owner gets an 8-character pairing code');
    const claim = (code, ip) => new Promise((resolve) => {
      const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&pair=${code}`, { headers: ip ? { 'x-forwarded-for': ip } : {} });
      const out = { msgs: [], code: 0 };
      w.on('message', (d) => out.msgs.push(JSON.parse(d.toString())));
      w.on('close', (c) => { out.code = c; resolve(out); });
      w.on('error', (e) => { out.err = String(e.message); resolve(out); });
    });
    const bad = await claim('AAAAAAAA', '198.51.100.7');
    assert.strictEqual(bad.code, 4006, 'a wrong pairing code is refused');
    const good = await claim(pcMsg.code);
    const key = good.msgs.find((m) => m.type === 'paired')?.device;
    assert.ok(key && /^[0-9a-f]{16}\.[A-Za-z0-9_-]{20,}$/.test(key), 'the right code gives a device key');
    assert.strictEqual((await claim(pcMsg.code)).code, 4006, 'a code works only once');
    await wait(100);
    assert.ok(owner.msgs.some((m) => m.type === 'devices' && m.list.length === 1), 'owner is told about the new phone');
    // The key alone (no token, no code) joins the room and can send commands
    const dev = await new Promise((resolve, reject) => {
      const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&device=${encodeURIComponent(key)}`);
      w.msgs = []; w.on('message', (d) => w.msgs.push(JSON.parse(d.toString()))); w.on('open', () => resolve(w)); w.on('error', reject);
      w.on('close', (c) => { w.closed = c; });
    });
    await wait(150);
    assert.ok(dev.msgs.some((m) => m.type === 'pc_status' && m.online), 'paired phone sees the PC');
    dev.send(JSON.stringify({ type: 'cmd', cmd: 'next' }));
    await wait(100);
    assert.ok(pcP.msgs.some((m) => m.cmd === 'next'), 'paired phone can control the PC');
    dev.send(JSON.stringify({ type: 'cmd', cmd: 'pair_start' }));
    dev.send(JSON.stringify({ type: 'cmd', cmd: 'device_list' }));
    await wait(150);
    assert.ok(!dev.msgs.some((m) => m.type === 'pair_code' || m.type === 'devices'), 'a paired phone cannot pair or list phones');
    dev.send(JSON.stringify({type:'cmd',cmd:'native_action',value:{request:'guest',action:'chrome_open',value:null}}));
    dev.send(JSON.stringify({type:'cmd',cmd:'native_action',value:{request:'guest_minimized',action:'chrome_open_minimized',value:null}}));
    dev.send(JSON.stringify({type:'cmd',cmd:'native_status',value:{request:'guest_status'}}));
    await wait(100);
    assert(!dev.msgs.some(m=>m.type==='native_status'),'guest cannot request native actions or state');
    dev.send(JSON.stringify({type:'cmd',cmd:'pc_files',value:{request:'guest_files',action:'roots',entry:'',page:0,key:'YWJj'}}));await wait(100);
    assert(!dev.msgs.some(m=>m.type==='pc_files'),'guest cannot request file previews');
    dev.send(JSON.stringify({type:'cmd',cmd:'pc_files',value:{request:'guest_favorites',action:'favorites',entry:'',page:0,key:require('crypto').generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'der',type:'spki'}).toString('base64')}}));await wait(100);
    assert(!dev.msgs.some(m=>m.type==='pc_files'),'guest cannot list favorites');
    dev.send(JSON.stringify({type:'cmd',cmd:'chrome_tabs',value:{request:'guest_tabs',action:'list'}}));await wait(100);
    dev.send(JSON.stringify({type:'cmd',cmd:'chrome_tabs',value:{request:'guest_calendar_sync',action:'calendar_sync'}}));await wait(100);
    assert(!dev.msgs.some(m=>m.type==='chrome_tabs'),'guest cannot request browser tabs or Calendar sync');
    // Reauthenticate the owner with strong codes before granting restricted profiles.
    owner.close();await wait(100);
    process.env.ACCESS_CODE='profile-owner-code';process.env.PC_CODE='profile-pc-code';
    owner=await new Promise((resolve,reject)=>{
      const w=new WebSocket('ws://localhost:'+port+'/ws?role=phone&token='+PT);
      w.msgs=[];w.on('message',raw=>{const m=JSON.parse(raw);w.msgs.push(m);if(m.type==='challenge')w.send(JSON.stringify({type:'auth',proof:require('crypto').createHmac('sha256','profile-owner-code').update(PT+'|phone|'+m.nonce).digest('hex')}));if(m.type==='authed')resolve(w);});w.on('error',reject);
    });
    const profileId=key.split('.')[0];
    const change=async profile=>{owner.send(JSON.stringify({type:'cmd',cmd:'device_profile',value:profileId+':'+profile}));await wait(500);assert.equal(dev.msgs.filter(m=>m.type==='device_profile').at(-1)?.profile,profile);};
    await change('viewer');
    const before=pcP.msgs.filter(m=>m.cmd==='next').length;
    dev.send(JSON.stringify({type:'cmd',cmd:'next'}));dev.send(JSON.stringify({type:'cmd',cmd:'device_profile',value:profileId+':full'}));await wait(150);
    assert.equal(pcP.msgs.filter(m=>m.cmd==='next').length,before,'viewer cannot mutate playback or grant own privileges');
    await change('dj');dev.send(JSON.stringify({type:'cmd',cmd:'next'}));dev.send(JSON.stringify({type:'cmd',cmd:'save_playlist',value:'blocked'}));await wait(150);
    assert.equal(pcP.msgs.filter(m=>m.cmd==='next').length,before+1,'DJ can control playback');
    assert(!pcP.msgs.some(m=>m.cmd==='save_playlist'),'DJ cannot save playlists');
    await change('full');
    dev.send(JSON.stringify({type:'cmd',cmd:'extension_settings',value:{request:'guest_preferences',action:'get'}}));await wait(100);
    assert(!dev.msgs.some(m=>m.type==='extension_settings'),'even full paired phones cannot access extension preferences');
    const vaultNative=await new Promise((resolve,reject)=>{
      const w=new WebSocket('ws://localhost:'+port+'/ws?role=native&token='+PT);
      w.msgs=[];w.on('message',raw=>{const m=JSON.parse(raw);w.msgs.push(m);if(m.type==='challenge')w.send(JSON.stringify({type:'auth',proof:require('crypto').createHmac('sha256','profile-pc-code').update(PT+'|native|'+m.nonce).digest('hex')}));if(m.type==='authed')resolve(w);});w.on('error',reject);
    });
    const vaultReq={type:'password_vault_request',request:'a'.repeat(32),target:'companion',action:'status'};
    dev.send(JSON.stringify(vaultReq));await wait(100);
    assert(!vaultNative.msgs.some(m=>m.type==='password_vault_request')&&!dev.msgs.some(m=>m.type==='password_vault_result'),'full guest cannot query password status or reach target');
    owner.send(JSON.stringify(vaultReq));await wait(100);
    assert(vaultNative.msgs.some(m=>m.type==='password_vault_request'&&m.request===vaultReq.request),'guarded owner status reaches intended native endpoint');
    vaultNative.send(JSON.stringify({type:'password_vault_result',target:'companion',request:vaultReq.request,available:false,connected:true}));await wait(100);
    assert(owner.msgs.some(m=>m.type==='password_vault_result'&&m.request===vaultReq.request&&m.available===false),'owner received bound password status');
    assert(!dev.msgs.some(m=>m.type==='password_vault_result'),'password reply not broadcast to guest');
    vaultNative.close();await wait(100);

    delete process.env.ACCESS_CODE;delete process.env.PC_CODE;
    // Wrong key
    const wrongKey = await new Promise((resolve) => {
      const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&device=${key.slice(0, 17)}${'A'.repeat(32)}`);
      w.on('close', (c) => resolve(c)); w.on('error', () => {});
    });
    assert.strictEqual(wrongKey, 4005, 'a wrong device key is refused');
    // Owner removes it
    owner.send(JSON.stringify({ type: 'cmd', cmd: 'device_list' }));
    await wait(100);
    const id = owner.msgs.filter((m) => m.type === 'devices').pop().list[0].id;
    owner.send(JSON.stringify({ type: 'cmd', cmd: 'device_revoke', value: id }));
    await wait(200);
    assert.strictEqual(dev.closed, 4005, 'a removed phone is disconnected at once');
    assert.strictEqual(owner.msgs.filter((m) => m.type === 'devices').pop().list.length, 0, 'the list is empty after removing');
    const again = await new Promise((resolve) => {
      const w = new WebSocket(`ws://localhost:${port}/ws?role=phone&device=${encodeURIComponent(key)}`);
      w.on('close', (c) => resolve(c)); w.on('error', () => {});
    });
    assert.strictEqual(again, 4005, 'a removed key no longer works');
    // Pairing codes are brute-force protected like access codes
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await claim('BBBBBBBB', '198.51.100.9')).err ? 429 : 0;
    assert.strictEqual(last, 429, 'too many wrong pairing codes blocks the address');
    assert.ok(!logLines.some((l) => l.includes(pcMsg.code) || l.includes(key)), 'codes and keys are never logged');
    owner.close(); pcP.close();
    try { require('fs').unlinkSync(DEV_FILE); } catch {}
  }

  // ---- boost and artist radio are validated ----
  {
    const BT = 'boostboostboostboost_1';
    const pcB = await open('pc', BT);
    const ph = await open('phone', BT);
    await wait(100);
    const tryCmd = async (cmd, value) => { const n = pcB.msgs.length; ph.send(JSON.stringify({ type: 'cmd', cmd, value })); await wait(130); return pcB.msgs.length > n ? pcB.msgs[pcB.msgs.length - 1] : null; };
    assert.strictEqual((await tryCmd('activate_sound', {x:10,y:10}))?.cmd,'activate_sound','manual sound activation forwarded');
    assert.strictEqual(pcB.msgs.filter(m=>m.cmd==='activate_sound').pop().value,undefined,'phone cannot supply tap coordinates');
    assert.strictEqual(await tryCmd('activate_sound'),null,'manual activation rate limited');
    assert.strictEqual((await tryCmd('boost', 200))?.value, 200, 'boost 200 is forwarded');
    assert.strictEqual(await tryCmd('boost', 900), null, 'boost above 500 is refused');
    assert.strictEqual(await tryCmd('boost', 50), null, 'boost below 100 is refused');
    assert.strictEqual(await tryCmd('boost', 'loud'), null, 'a non-number boost is refused');
    assert.strictEqual((await tryCmd('artist_radio', 'current'))?.value, 'current', 'artist radio of the current song is forwarded');
    assert.strictEqual((await tryCmd('artist_radio', 'UCartistAAAAAAAAAAAAAAAA'))?.value, 'UCartistAAAAAAAAAAAAAAAA', 'artist radio by artist id is forwarded');
    assert.strictEqual(await tryCmd('artist_radio', 'MPREb_albumAAAAA1'), null, 'artist radio refuses a non-artist id');
    assert.strictEqual(await tryCmd('artist_radio', 'UC"><script>'), null, 'artist radio refuses odd characters');
    pcB.send(JSON.stringify({ type: 'state', state: { title: 't', artist: 'a', playing: true, volume: 50, boost: 250 } }));
    await wait(100);
    assert.strictEqual(ph.msgs.filter((m) => m.type === 'state').pop().state.boost, 250, 'boost is part of the state');
    pcB.send(JSON.stringify({ type: 'state', state: { title: 't', playing: true, boost: 9999 } }));
    await wait(100);
    assert.strictEqual(ph.msgs.filter((m) => m.type === 'state').pop().state.boost, 500, 'a silly boost in the state is clamped');
    pcB.close(); await wait(100);
    const pcB2 = await open('pc', BT);
    await wait(150);
    assert.ok(pcB2.msgs.some((m) => m.type === 'cmd' && m.cmd === 'boost' && m.value === 200), 'a PC tab that connects later gets the boost you set');
    ph.close(); pcB2.close();
  }

  // An oversized message used to crash the whole relay (unhandled socket error)
  const big = await open('phone', 'bigbigbigbigbigbigbigbig_1');
  const closed = new Promise((r) => big.on('close', r));
  big.send('x'.repeat(100 * 1024));
  await closed;
  assert.strictEqual((await rawGet('/healthz')).body, 'ok', 'server survived oversized message');

  // Offline commands fail immediately and must never replay on reconnect.
  const offlineToken='offline_receipts_room_12345';
  const offlinePhone=await open('phone',offlineToken);await wait(80);
  offlinePhone.send(JSON.stringify({type:'cmd',cmd:'next',receipt:'offline1',expiresAt:Date.now()+10000}));
  offlinePhone.send(JSON.stringify({type:'cmd',cmd:'connection_check',value:{request:'offlineCheck'}}));
  await wait(100);
  assert(offlinePhone.msgs.some(m=>m.type==='command_receipt'&&m.request==='offline1'&&m.status==='not_sent'));
  assert(offlinePhone.msgs.some(m=>m.type==='connection_check'&&m.request==='offlineCheck'&&m.tab==='offline'));
  const laterPc=await open('pc',offlineToken);await wait(100);
  assert(!laterPc.msgs.some(m=>m.cmd==='next'),'offline command never replayed');
  offlinePhone.close();laterPc.close();

  // A second PC with the same token replaces the first one (close code 4000)
  const pcA = await open('pc', 'replaceme_replaceme_1234');
  const closeCode = new Promise((r) => pcA.on('close', (c) => r(c)));
  const pcB = await open('pc', 'replaceme_replaceme_1234');
  assert.strictEqual(await closeCode, 4000, 'old PC told it was replaced');
  pcB.close();

  // Phones per token are capped
  const tok = 'capcapcapcapcapcapcap_99';
  const phones = [];
  for (let i = 0; i < 10; i++) phones.push(await open('phone', tok));
  const eleventh = await open('phone', tok);
  const code11 = await new Promise((r) => eleventh.on('close', (c) => r(c)));
  assert.strictEqual(code11, 4001, '11th phone refused');
  phones.forEach((p) => p.close());

  console.log = realLog;
  console.log('All relay tests passed');
  process.exit(0);
})().catch((e) => { console.log = realLog; console.error('FAIL:', e.stack || e.message); process.exit(1); });
