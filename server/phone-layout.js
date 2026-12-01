'use strict';
const CARDS=['music','pc','chrome','calendar','health'];
const NAV=['dashboard','playing','search','library','queue','pc'];
const ACTIONS=['toggle','next','previous','site','calendar','sync','pc','health','settings'];
function cleanLayout(v){
  if(!v||typeof v!=='object'||!Array.isArray(v.cards)||!Array.isArray(v.nav)||!Array.isArray(v.actions))throw Error('Invalid layout');
  function rows(source,allowed,wide){
    if(source.length!==allowed.length)throw Error('Invalid layout rows');
    const seen=new Set();
    return source.map(r=>{
      if(!r||!allowed.includes(r.id)||seen.has(r.id)||typeof r.show!=='boolean'||wide&&typeof r.wide!=='boolean')throw Error('Invalid row');
      seen.add(r.id);return {id:r.id,show:r.id==='dashboard'||r.id==='playing'||r.show,...(wide?{wide:r.wide}:{})};
    });
  }
  if(!['playing','dashboard'].includes(v.landing)||!['normal','compact'].includes(v.density)||v.actions.length>ACTIONS.length||v.actions.some(x=>!ACTIONS.includes(x))||new Set(v.actions).size!==v.actions.length)throw Error('Invalid layout values');
  return {landing:v.landing,density:v.density,cards:rows(v.cards,CARDS,true),actions:[...v.actions],nav:rows(v.nav,NAV,false)};
}
function createPhoneLayoutStore(query){
  let initialized=null;
  function init(){if(!query)throw Error('Neon unavailable');if(!initialized)initialized=query('CREATE TABLE IF NOT EXISTS ytmr_phone_layout_v1 (room text PRIMARY KEY, layout jsonb NOT NULL, updated bigint NOT NULL)').catch(e=>{initialized=null;throw e;});return initialized;}
  function key(room){if(typeof room!=='string'||!/^[0-9a-f]{64}$/.test(room))throw Error('Invalid scope');return room;}
  async function save(room,input){const scope=key(room),layout=cleanLayout(input);await init();const updated=Date.now();await query('INSERT INTO ytmr_phone_layout_v1(room,layout,updated) VALUES ($1,$2::jsonb,$3) ON CONFLICT(room) DO UPDATE SET layout=EXCLUDED.layout,updated=EXCLUDED.updated',[scope,JSON.stringify(layout),String(updated)]);return {updated};}
  async function load(room){const scope=key(room);await init();const rows=await query('SELECT layout::text AS layout,updated FROM ytmr_phone_layout_v1 WHERE room=$1',[scope]);return rows.length?{layout:cleanLayout(JSON.parse(rows[0].layout)),updated:Number(rows[0].updated)}:{layout:null};}
  return {save,load};
}
module.exports={cleanLayout,createPhoneLayoutStore};
