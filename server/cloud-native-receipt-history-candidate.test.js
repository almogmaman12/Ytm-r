'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {prepareReceiptHistory}=require('./cloud-native-receipt-history-candidate');
const {createNativeReceiptArchiveCodec,HOT_PREFIX}=require('./cloud-native-receipt-archive-codec');
const key=crypto.randomBytes(32),receiptKey=key.toString('hex'),archiveKey=crypto.randomBytes(32);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const namespace=hash('synthetic namespace'),scope=hash('synthetic scope'),createdAt=1800000000000;
const checkpoint={owner:'Supabase',resourceDigest:hash('resource'),authorityDigest:hash('authority'),epoch:'9',revision:'32',digest:hash('checkpoint')};
const common={version:1,scope,provider:'Supabase',epoch:'9',baseRevision:'30',effectRevision:'32',createdAt};
function seal(body,domain,aad,name){
 const material=crypto.hkdfSync('sha256',key,domain,'legacy-native-receipts',32),iv=crypto.randomBytes(12);
 const c=crypto.createCipheriv('aes-256-gcm',material,iv);c.setAAD(Buffer.from(aad));
 return {name,raw:canonicalJson(JSON.stringify({version:1,ciphertext:Buffer.concat([iv,c.update(JSON.stringify(body)),c.final(),c.getAuthTag()]).toString('base64')}))};
}
function alert(patch={},domain='ytmr-native-alert-receipt-v1',suffix=''){
 const id=crypto.randomUUID(),name=HOT_PREFIX+id;
 const body={...common,kind:'legacy-native-alert-mark-read',operationId:id,readAt:createdAt,appliedReadAt:createdAt,priorDigest:null,effectDigest:hash('effect'),...patch};
 return seal(body,domain,HOT_PREFIX+suffix+id,name);
}
const revisions=base=>({baseRevision:base,effectRevision:String(BigInt(base)+2n)});
function toggle(notification=false,base='30'){
 const id=crypto.randomUUID(),name=HOT_PREFIX+id;
 const category=notification?'calendar':'quota';
 return seal({...common,...revisions(base),kind:notification?'legacy-native-notification-category':'legacy-native-cloud-warning',operationId:id,at:createdAt,category,enabled:false,expectedDigest:hash('old'),expectedRevision:base,expectedEnabled:true,priorDigest:hash('old'),effectDigest:hash('new')},
 notification?'ytmr-native-notification-category-receipt-v1':'ytmr-native-cloud-warning-receipt-v1',HOT_PREFIX+(notification?'notification-category-v1:':'cloud-warning-v1:')+id,name);
}
function layout(base='30'){
 const id=crypto.randomUUID(),name=HOT_PREFIX+id;
 return seal({...common,...revisions(base),kind:'legacy-native-phone-layout',operationId:id,at:createdAt,expectedVersion:null,expectedDigest:null,expectedLease:null,layoutDigest:hash('layout'),appliedVersion:String(createdAt)},
 'ytmr-native-phone-layout-receipt-v1',HOT_PREFIX+'phone-layout-v1:'+id,name);
}
function share(base='30'){
 const id=crypto.randomUUID(),name=HOT_PREFIX+id;
 return seal({...common,...revisions(base),kind:'legacy-native-ai-share-revoke',operationId:id,shareId:'a'.repeat(32),configVersion:'b'.repeat(32),linkVersion:'c'.repeat(24),priorDigest:hash('prior'),effectDigest:hash('tombstone')},
 'ytmr-native-share-revoke-receipt-v1',name,name);
}
function device(patch={}){
 const generationDigest=hash('opaque generation'),identity=crypto.hkdfSync('sha256',key,'ytmr-native-device-revoke-receipt-v1','immutable-pairing-generation',32);
 const hmac=x=>crypto.createHmac('sha256',identity).update(JSON.stringify(x)).digest('hex');
 const bytes=Buffer.from(hmac(['operation-id',generationDigest]).slice(0,32),'hex');bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const h=bytes.toString('hex'),id=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-'),name=HOT_PREFIX+id;
 return seal({...common,kind:'legacy-native-device-revoke',operationId:id,deviceId:'a'.repeat(16),generationDigest,priorDigest:hash('prior'),effectDigest:hmac(['confirmed-absent',generationDigest]),...patch},
 'ytmr-native-device-revoke-receipt-v1','device-revoke-v1:'+name,name);
}
const prepare=(entries,patch={})=>prepareReceiptHistory({receiptKey,archiveKey,namespace,checkpoint,entries,...patch});
test('all six supported historical native receipt classes authenticate with existing crypto/AAD and retain exact ciphertext; no publication or ACK',()=>{
 const rows=[alert(revisions('20')),toggle(false,'22'),toggle(true,'24'),layout('26'),share('28'),device()],result=prepare(rows);
 assert.deepEqual(result.evidence.map(x=>x.kind).sort(),['ai-share-revoke','alert-mark-read','cloud-warning','device-revoke','notification-category','phone-layout']);
 for(const item of result.evidence){assert.equal(item.receiptDigest,hash(rows.find(r=>r.name===item.name).raw));assert.equal(BigInt(item.effectRevision),BigInt(item.baseRevision)+2n);assert(!Object.hasOwn(item,'scope'));}
 assert.deepEqual(result.evidence.map(e=>e.effectRevision).sort(),['22','24','26','28','30','32']);
 assert.equal(result.publicationAuthorized,false);assert.equal(result.pruneAllowed,false);assert.equal(result.applicationAck,false);
 const opened=createNativeReceiptArchiveCodec({key:archiveKey,namespace}).openSegment(result.segment.name,result.segment.raw);
 assert.deepEqual(opened.entries,rows.sort((a,b)=>a.name.localeCompare(b.name)));
});
test('rejects wrong key, UUID swap, malformed and independent receipts, wrong epoch or future revision, forged valid AEAD body, duplicates and mixed unsupported input',()=>{
 const a=alert(),b=alert();
 for(const rows of [[a,a],[a,b],[alert(revisions('29')),a],[a,{...b,name:a.name}],[{...a,name:b.name}],
  [alert({effectRevision:'33'})],[alert({scope:'bad'})],[alert({epoch:'8'})],
  [alert({provider:'Neon'})],[alert({kind:'legacy-native-alert-mark-read-independent-v1'},'ytmr-native-alert-independent-receipt-v1','independent-alert-v1:')],
  [device({effectDigest:hash('wrong')})],[a,{name:b.name,raw:'{}'}]]) assert.throws(()=>prepare(rows));
 assert.throws(()=>prepare([a],{receiptKey:crypto.randomBytes(32).toString('hex')}));
 assert.throws(()=>prepare([a],{checkpoint:{...checkpoint,revision:'31'}}));
});

test('nonoverlapping historical receipt revision gaps are allowed without claiming completeness',()=>{
 const rows=[alert(revisions('20')),alert(revisions('25'))];
 const result=prepare(rows);assert.deepEqual(result.evidence.map(x=>x.effectRevision).sort(),['22','27']);
 assert.equal(result.independentAcceptance,false);assert.equal(result.publicationAuthorized,false);assert.equal(result.pruneAllowed,false);
});

test('backup-delete history exact purpose, UUID and owner revision; no generation, raw digest or room leakage and no cap authorization',()=>{
 const id=crypto.randomUUID(),name=HOT_PREFIX+id;
 const body={version:1,kind:'legacy-native-backup-delete',room:scope,operationId:id,expectedUpdated:String(createdAt),expectedDigest:hash('encrypted backup'),provider:'Supabase',epoch:'9',baseRevision:'30',effectRevision:'32'};
 const crypt=require('./cloud-archive-codec').codec(Buffer.from(crypto.hkdfSync('sha256',key,'ytmr-native-backup-delete-v1','legacy-native-receipts',32)));
 const backup=patch=>({name,raw:canonicalJson(JSON.stringify({version:1,ciphertext:crypt.seal(JSON.stringify({...body,...patch}),'ytmr-native-backup-delete-v1:'+name)}))});
 const row=backup({}),result=prepare([alert(revisions('28')),row]);
 assert.deepEqual(result.evidence.find(e=>e.name===name),{name,kind:'companion-backup-delete',provider:'Supabase',epoch:'9',baseRevision:'30',effectRevision:'32',receiptDigest:hash(row.raw)});
 assert.equal(result.independentAcceptance,false);assert.equal(result.publicationAuthorized,false);assert.equal(result.pruneAllowed,false);assert.equal(result.applicationAck,false);
 const opened=createNativeReceiptArchiveCodec({key:archiveKey,namespace}).openSegment(result.segment.name,result.segment.raw);
 assert.deepEqual(opened.entries.find(e=>e.name===name),row);
 for(const invalid of [backup({operationId:crypto.randomUUID()}),backup({expectedUpdated:'01'}),backup({expectedDigest:'bad'}),backup({room:'bad'}),backup({effectRevision:'33'}),backup({epoch:'8'}),backup({kind:'legacy-native-alert-mark-read'}),backup({extra:'not allowed'}),{...row,name:HOT_PREFIX+crypto.randomUUID()}])assert.throws(()=>prepare([invalid]));
 assert.throws(()=>prepare([alert(),row])); // same (base,effect] overlap
 assert.throws(()=>prepare([row],{receiptKey:crypto.randomBytes(32).toString('hex')}));
});
