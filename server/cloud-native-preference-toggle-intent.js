'use strict';
// Shared portable leaf for the existing native phone toggle intent. No
// storage, authority, service constructor, or receipt provider dependency.
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const categories=['quota','provider','sync','routing','backup'],notificationCategories=['documents','calendar'];
const validToggleIntent=(x,allowed)=>exact(x,['version','operationId','at','category','enabled','expectedDigest','expectedRevision','expectedEnabled'])&&x.version===1&&uuid(x.operationId)&&clock(x.at)&&x.at>0&&allowed.includes(x.category)&&typeof x.enabled==='boolean'&&hex(x.expectedDigest)&&dec(x.expectedRevision)&&typeof x.expectedEnabled==='boolean'&&x.expectedEnabled!==x.enabled;
const validWarningIntent=x=>validToggleIntent(x,categories),validNotificationIntent=x=>validToggleIntent(x,notificationCategories);
const validLegacyNotificationIntent=x=>validToggleIntent(x,[...notificationCategories,'push']);
module.exports={validWarningIntent,validNotificationIntent,validLegacyNotificationIntent};
