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
})().catch(e=>{console.error(e);process.exitCode=1;});
