'use strict';
const crypto=require('node:crypto');
// Shared pure paired-phone identity and permission comparison. No socket,
// room, pending-pairing, network or asynchronous effects.
function pairedDeviceFromKey(devices,key){
  const m=/^([0-9a-f]{16})\.([A-Za-z0-9_-]{20,64})$/.exec(String(key||''));
  const d=m&&devices.get(m[1]);if(!d)return null;
  const a=Buffer.from(crypto.createHash('sha256').update(m[2]).digest('hex')),b=Buffer.from(d.hash);
  return a.length===b.length&&crypto.timingSafeEqual(a,b)?d:null;
}
function pairedPermissionState(guest,current,active,profile){
  if(!current||current.hash!==guest.hash||current.token!==guest.token||!active(guest))return 'removed';
  if(current.paused!==guest.paused||current.calendar!==guest.calendar||profile(current)!==profile(guest))return 'changed';
  return 'verified';
}
module.exports={pairedDeviceFromKey,pairedPermissionState};
