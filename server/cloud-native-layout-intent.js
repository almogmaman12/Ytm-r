'use strict';
// Shared pure legacy-native layout intent contract; no router, providers, or write admission.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {cleanLayout,LEGACY_LAYOUT_VERSION_MAX}=require('./phone-layout');
const MAX_RAW=65536;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const version=x=>dec(x)&&BigInt(x)<=BigInt(LEGACY_LAYOUT_VERSION_MAX);
const lease=x=>x===null||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(x)&&Number.isFinite(Date.parse(x));
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const bad=()=>Error('Native layout receipt unconfirmed');
const fields=['version','operationId','at','expectedVersion','expectedDigest','expectedLease','layout'];
function intentOf(x){
 if(!exact(x,fields)||x.version!==1||!uuid(x.operationId)||!clock(x.at)||
    !(x.expectedVersion===null?x.expectedDigest===null&&x.expectedLease===null:version(x.expectedVersion)&&hex(x.expectedDigest)&&lease(x.expectedLease)))
   throw bad();
 const layout=cleanLayout(x.layout),raw=canonicalJson(JSON.stringify(x.layout)),canonical=canonicalJson(JSON.stringify(layout));
 if(raw!==canonical||Buffer.byteLength(canonical)>MAX_RAW)throw bad();
 return Object.freeze({version:1,operationId:x.operationId,at:x.at,expectedVersion:x.expectedVersion,expectedDigest:x.expectedDigest,expectedLease:x.expectedLease,layout,canonical});
}
const validLayoutIntent=x=>{try{intentOf(x);return true;}catch{return false;}};
const layoutIntentProof=x=>{const i=intentOf(x);return {version:1,operationId:i.operationId,at:i.at,expectedVersion:i.expectedVersion,expectedDigest:i.expectedDigest,expectedLease:i.expectedLease,layoutDigest:sha(i.canonical)};};
module.exports={intentOf,validLayoutIntent,layoutIntentProof};
