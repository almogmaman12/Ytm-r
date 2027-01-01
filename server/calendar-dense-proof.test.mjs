import test from 'node:test';
import assert from 'node:assert/strict';
import cloud from './cloud-operations.js';
import calendar from './calendar-neon.js';
const {operations,confirmCalendarRows,confirmCalendarSave}=cloud,{createCalendarCloud}=calendar;
const scope='a'.repeat(64),at=1800000000000,snapshot={at,items:[]},saved={room_key:scope,at_ms:String(at),data:JSON.stringify(snapshot)};
const loaded={room_key:scope,data:JSON.stringify(snapshot)},vapid={name:'vapid-v1',data:'{"synthetic":"key"}'},sub={endpoint:'https://example.invalid/synthetic',room_key:scope,sent:'{}',push_keys:null};
const inherited=row=>Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:row}));
function badRow(row){const [k,...rest]=Object.keys(row),own=Object.fromEntries(rest.map(n=>[n,row[n]]));return Object.assign(Object.create({[k]:row[k]}),own,{extra:true});}
test('calendar named exact snapshot rows cannot accept inherited index or required scope',async()=>{
 const expected=confirmCalendarSave([saved],saved);assert.deepEqual(expected,[saved]);assert.deepEqual(confirmCalendarSave([],saved),[]);
 for(const bad of [undefined,null,{},Array(1),inherited(saved),[badRow(saved)],[saved,saved],[{...saved,extra:true}],[{...saved,room_key:'wrong'}]])
  assert.throws(()=>confirmCalendarSave(bad,saved),/unconfirmed/);
 for(const result of [undefined,null,{},[],Array(1),inherited([saved]),[inherited(saved)],[[badRow(saved)]],[[saved],[]]]){
  let n=0;const adapter=operations('Neon',async()=>{n++;return result;});
  await assert.rejects(adapter.saveCalendar(saved),/unconfirmed/);assert.equal(n,1);
 }
});
for(const mode of ['raw','named'])test(mode+' calendar and legacy notification loading rejects sparse/inherited rows without treating as empty',async()=>{
 const cases=[
  {row:loaded,call:c=>c.loadSnapshots(at),expected:[[scope,snapshot]],operation:'loadCalendar'},
  {row:vapid,call:c=>c.vapid({synthetic:'candidate'}),expected:{synthetic:'key'},operation:'loadNotificationKey'},
  {row:sub,call:c=>c.loadSubscriptions('key'),expected:[{url:sub.endpoint,roomKey:scope,sent:{},keys:null}],operation:'loadSubscriptions'}
 ];
 for(const {row,call,expected,operation} of cases){
  let responses=[row],count=0,outer=null;
  const query=async(sql)=>{count++;return /^SELECT/.test(sql)?responses:[];};
  const named=mode==='named'?operations('Neon',async batch=>{count++;assert.equal(batch.length,2);return outer??[[],responses];}):null;
  const service=createCalendarCloud(query,named);
  assert.deepEqual(await call(service),expected);
  const n=count,malformed=[undefined,null,{},Array(1),inherited(row),[badRow(row)],[{...row,extra:true}]];for(const bad of malformed){
   responses=bad;await assert.rejects(call(service),/unconfirmed/);
  }
  assert.equal(count,n+malformed.length*(mode==='named'?1:2),'no extra dispatch or retry for malformed rows');
  if(named){
   responses=[row];for(const result of [[],[[]],[[],[row],[]],inherited([row]),[inherited(row),[row]],[[{}],[row]]]){
    outer=result;await assert.rejects(call(service),/unconfirmed/);
   }
   outer=null;
  }
  responses=[];if(operation==='loadNotificationKey')await assert.rejects(call(service),/Missing persistent/);else assert.deepEqual(await call(service),[]);
 }
 let rows=[saved],calls=0;const raw=async()=>{calls++;return rows;};
 const adapter=mode==='named'?operations('Neon',async()=>{calls++;return [rows];}):null;
 const service=createCalendarCloud(raw,adapter);
 assert.deepEqual(await service.writeSnapshot(scope,snapshot),{status:'persisted'});
 for(const bad of [Array(1),inherited(saved),[badRow(saved)],[{...saved,extra:true}]]){rows=bad;await assert.rejects(service.writeSnapshot(scope,snapshot),/unconfirmed/);}
 assert.equal(calls,5);
});
