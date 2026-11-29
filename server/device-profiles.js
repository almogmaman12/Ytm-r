'use strict';
// Existing pairings retain their previous music permissions; unknown values fail closed.
const profiles=['full','dj','viewer'];
function profileOf(device){return !device||device.profile===undefined?'full':profiles.includes(device.profile)?device.profile:'viewer';}
const read=new Set(['get_state','search','suggest','library','related','block_list','calendar_get','device_leave']);
const dj=new Set([...read,'play','pause','toggle','next','previous','seek','volume','play_video','play_next','queue_end','queue_remove','queue_clear','queue_restore','yt_jump','yt_remove','yt_reorder','yt_remove_many','yt_move_many','play_collection','collection_next','collection_end','shuffle','repeat','speed','skip','radio','artist_radio','sleep']);
function profileAllows(device,cmd){if(!device)return true;const p=profileOf(device);return p==='full'||(p==='dj'?dj:read).has(cmd);}
module.exports={profiles,profileOf,profileAllows};
