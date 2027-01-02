'use strict';
// Read-only preparation. Native receipt authentication does NOT verify current
// owner, reconstruct an independent acceptance, permit publication or free cap.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {createNativeReceiptArchiveCodec,HOT_PREFIX,MAX_ENTRIES,MAX_HOT}=require('./cloud-native-receipt-archive-codec');
const inspectors=[
 require('./cloud-native-alert-receipt').inspectHistoricalReceipt,
 require('./cloud-native-layout-receipt').inspectHistoricalReceipt,
 require('./cloud-native-share-revoke-receipt').inspectHistoricalReceipt,
 require('./cloud-native-device-revoke-receipt').inspectHistoricalReceipt,
 require('./cloud-native-device-rename-receipt').inspectHistoricalReceipt,
 require('./cloud-native-backup-delete-receipt').inspectHistoricalReceipt
];
const fail=()=>Error('Historical receipt candidate unconfirmed');
const exact=(x,fields)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const keyName=x=>typeof x==='string'&&x.startsWith(HOT_PREFIX)&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(x.slice(HOT_PREFIX.length));
const digest=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
function prepareReceiptHistory({receiptKey,archiveKey,namespace,checkpoint,entries}={}){
 if(typeof receiptKey!=='string'||!Buffer.isBuffer(archiveKey)||archiveKey.length!==32||
    !Array.isArray(entries)||!entries.length||entries.length>MAX_ENTRIES||
    !exact(checkpoint,['owner','resourceDigest','authorityDigest','epoch','revision','digest'])||
    !['Neon','Supabase'].includes(checkpoint.owner)||![checkpoint.resourceDigest,checkpoint.authorityDigest,checkpoint.digest].every(hex)||
    !dec(checkpoint.epoch)||checkpoint.epoch==='0'||!dec(checkpoint.revision))throw fail();
 const names=new Set(),rows=[],evidence=[];
 for(let i=0;i<entries.length;i++){
  const entry=Object.hasOwn(entries,i)?entries[i]:null;
  if(!exact(entry,['name','raw'])||!keyName(entry.name)||names.has(entry.name)||typeof entry.raw!=='string'||Buffer.byteLength(entry.raw)>MAX_HOT)throw fail();
  names.add(entry.name);
  let raw;try{raw=canonicalJson(entry.raw);}catch{throw fail();}
  const matches=[];
  for(const inspector of inspectors){try{matches.push(inspector(receiptKey,entry.name,raw));}catch{}}
  // We purposely refuse older epoch receipts until their independently
  // retained lineage can be proven. They stay in hot rows unchanged.
  if(matches.length!==1)throw fail();
  const item=matches[0];
  if(item.provider!==checkpoint.owner||item.epoch!==checkpoint.epoch||!dec(item.baseRevision)||!dec(item.effectRevision)||
    BigInt(item.effectRevision)>BigInt(checkpoint.revision)||item.receiptDigest!==digest(raw))throw fail();
  rows.push({name:entry.name,raw});
  evidence.push(Object.freeze({name:entry.name,...item}));
 }
 // A durable legacy owner serializes every effect through the same guard.
 // Each authenticated receipt advances exactly two revisions. Distinct
 // operation IDs cannot occupy overlapping (base,effect] intervals in one
 // owner/epoch, even if both ciphertexts are authentic. Gaps are legitimate
 // unrelated writes; this is not proof of completeness or predecessor chain.
 const ordered=[...evidence].sort((a,b)=>BigInt(a.effectRevision)<BigInt(b.effectRevision)?-1:
  BigInt(a.effectRevision)>BigInt(b.effectRevision)?1:0);
 for(let i=1;i<ordered.length;i++)if(BigInt(ordered[i].baseRevision)<BigInt(ordered[i-1].effectRevision))throw fail();
 evidence.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 const segment=createNativeReceiptArchiveCodec({key:archiveKey,namespace}).buildSegment({checkpoint,entries:rows});
 return Object.freeze({segment,evidence:Object.freeze(evidence),independentAcceptance:false,publicationAuthorized:false,pruneAllowed:false,applicationAck:false});
}
module.exports={prepareReceiptHistory};
