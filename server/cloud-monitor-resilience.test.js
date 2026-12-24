'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {monitor}=require('./cloud-monitor');
test('ownership and shadow alerts are transition-based and deduplicated',()=>{
  let at=1e9;const seen=[];
  const m=monitor({env:{},crypt:null,stores:{},now:()=>at,notify:(kind,provider)=>seen.push([kind,provider]),usage:{exportHistory:()=>({})}});
  const healthy={witness:'verified',database:'verified',primary:'Supabase'};
  const blocked={...healthy,database:'uncertain'};
  const failed={enabled:true,provider:'turso',phase:'blocked',reason:'verification_required'};
  m.inspect([],healthy);m.inspect([],blocked,failed);m.inspect([],blocked,failed);
  m.backupCopy('Turso','failed');m.backupCopy('Turso','failed');
  assert.deepEqual(seen.map(e=>e[0]),['cloud_authority_failed','cloud_shadow_failed','cloud_backup_copy_failed']);
  at+=3600000;
  m.inspect([],healthy,{...failed,phase:'verified',reason:''});m.backupCopy('Turso','verified');
  assert.deepEqual(seen.slice(-3).map(e=>e[0]),['cloud_authority_recovered','cloud_shadow_recovered','cloud_backup_copy_recovered']);
});
