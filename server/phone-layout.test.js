'use strict';
const assert=require('node:assert/strict');
const {cleanLayout,createPhoneLayoutStore}=require('./phone-layout');
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:false}))};
(async()=>{
  const clean=cleanLayout({...layout,token:'do not store'});assert(!('token' in clean));assert.equal(clean.nav[0].show,true);assert.equal(clean.nav[1].show,true);assert.equal(clean.nav[2].show,false);
  assert.throws(()=>cleanLayout({...layout,actions:['__proto__']}));assert.throws(()=>cleanLayout({...layout,cards:[...layout.cards.slice(0,4),layout.cards[0]]}));
  const records=new Map();let creates=0;
  const store=createPhoneLayoutStore(async(q,p)=>{if(q.startsWith('CREATE')){creates++;return [];}if(q.startsWith('INSERT')){records.set(p[0],{layout:p[1],updated:p[2]});return [];}return records.has(p[0])?[records.get(p[0])]:[];});
  const a='a'.repeat(64),b='b'.repeat(64);await store.save(a,layout);assert.deepEqual((await store.load(a)).layout,clean);assert.deepEqual(await store.load(b),{layout:null});assert.equal(creates,1);
  await assert.rejects(()=>store.save('invalid',layout));await assert.rejects(()=>createPhoneLayoutStore(null).load(a));
  console.log('PASS: phone cloud layout validation, credential stripping, room isolation and round trip');

  // Exercise the actual phone implementation without loading the network or DOM.
  const vm=require('node:vm'),html=require('node:fs').readFileSync(require('node:path').join(__dirname,'public/index.html'),'utf8');
  function part(start,end){const a=html.indexOf(start),b=html.indexOf(end,a);assert(a>=0&&b>a,'Missing phone source: '+start);return html.slice(a,b);}
  const storage={theme:'midnight',polling:'adaptive',token:'SECRET_DO_NOT_EXPORT',code:'SECRET_DO_NOT_EXPORT'};
  const ctx=vm.createContext({URL,location:{origin:'https://old.example'},phoneRead:(k,d)=>storage[k]??d,dashboardNative:null});
  vm.runInContext(part('const DASH_CARDS=','let dashboardPrefs;')+'\nlet dashboardPrefs=dashboardDefaults();\n'+part('const phonePrefAllowed=','function applyPortablePhonePrefs')+part('function trustedRelayOrigin','function migrationDraw')+part('let pcPollFailures=0;','function pollPolicyRefresh'),ctx);
  const run=code=>vm.runInContext(code,ctx);
  const exported=run('JSON.stringify(portablePhonePrefs())');assert(!exported.includes('SECRET_DO_NOT_EXPORT'));assert.equal(JSON.parse(exported).preferences.theme,'midnight');
  const sanitized=run('JSON.stringify(normalizePortablePhonePrefs({...portablePhonePrefs(),token:"SECRET",layout:{...dashboardPrefs,code:"SECRET"}}))');assert(!sanitized.includes('SECRET'));
  assert.throws(()=>run('normalizePortablePhonePrefs({...portablePhonePrefs(),preferences:{...portablePhonePrefs().preferences,theme:"invalid"}})'));
  assert.equal(run('trustedRelayOrigin("https://new.example/")'),'https://new.example');
  for(const invalid of ['http://new.example','https://user:pw@new.example','https://old.example','https://new.example/?token=secret','https://new.example/path','javascript:alert(1)'])assert.equal(run('trustedRelayOrigin('+JSON.stringify(invalid)+')'),'');
  assert.equal(run('pcPollDelay(false,false)'),5000);assert.equal(run('pcPollDelay(false,false)'),10000);assert.equal(run('pcPollDelay(false,false)'),20000);assert.equal(run('pcPollDelay(false,false)'),30000);assert.equal(run('pcPollDelay(true,false)'),60000);assert.equal(run('pcPollDelay(false,true)'),5000);
  storage.polling='economy';assert.equal(run('pollInterval("update")'),900000);assert.equal(run('pollInterval("dashboard")'),60000);
  storage.polling='standard';assert.equal(run('pcPollDelay(false,false)'),5000);
  console.log('PASS: portable preference allowlist, relay URL validation and adaptive polling');

  const cryptoContext=vm.createContext({URL,TextEncoder,TextDecoder,crypto:require('node:crypto').webcrypto,btoa,atob,Uint8Array,phoneRead:(k,d)=>d});
  vm.runInContext(part('const DASH_CARDS=','let dashboardPrefs;')+'\nlet dashboardPrefs=dashboardDefaults();\n'+part('const phonePrefAllowed=','function applyPortablePhonePrefs')+'\nconst TOKEN_RE=/^[A-Za-z0-9_-]{20,}$/;\n'+part('const MIGRATION_ROUNDS=','let secureMigrationMode=')+part('function healDecision','function healTick'),cryptoContext);
  const secretRun=code=>vm.runInContext(code,cryptoContext);
  const envelope=await secretRun('sealMigration({version:1,destination:"https://new.example",token:"test_token_1234567890123456",accessCode:"phone-code-secret",secrets:{PC_CODE:"pc-code-secret",DATABASE_URL:"postgresql://example-secret"},prefs:portablePhonePrefs()},"a sufficiently strong password")');
  assert(!JSON.stringify(envelope).includes('secret'));
  cryptoContext.envelope=envelope;
  const restored=await secretRun('openMigration(envelope,"a sufficiently strong password","https://new.example")');
  assert.equal(restored.accessCode,'phone-code-secret');assert.equal(restored.secrets.PC_CODE,'pc-code-secret');
  assert.equal(restored.token,'test_token_1234567890123456');
  await assert.rejects(()=>secretRun('openMigration(envelope,"a sufficiently strong password","https://wrong.example")'));
  await assert.rejects(()=>secretRun('openMigration(envelope,"a different strong password","https://new.example")'));
  await assert.rejects(()=>secretRun('openMigration({...envelope,ciphertext:(envelope.ciphertext[0]==="A"?"B":"A")+envelope.ciphertext.slice(1)},"a sufficiently strong password","https://new.example")'));
  assert.equal(secretRun('healDecision({online:false,authed:false})'),'internet');
  assert.equal(secretRun('healDecision({online:true,authed:false})'),'relay');
  assert.equal(secretRun('healDecision({online:true,authed:true,music:true})'),'');
  assert.equal(secretRun('healDecision({online:true,authed:true,music:false,helper:true,wake:true,why:"tab",autoWake:true})'),'music');
  assert.equal(secretRun('healDecision({online:true,authed:true,music:false,helper:true,wake:true,why:"tab",autoWake:false})'),'pc');
  assert.equal(secretRun('healDecision({online:true,authed:true,music:false,helper:false,wake:true,why:"chrome",autoWake:true})'),'pc');
  console.log('PASS: encrypted migration round trip, wrong relay/password, tamper rejection and recovery eligibility');


})().catch(e=>{console.error(e);process.exitCode=1;});
