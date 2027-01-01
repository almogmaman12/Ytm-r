const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCalendarCache}=require('./calendar-cache');
const {roomKey}=require('./calendar-neon');
const token='synthetic-room-owner-abcdefghijk',key=roomKey(token),START=1700000000000;
function later(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function fixture(){
 let at=START,hidden=null,rows=[],failure=false,loseAck=false,gate=null;
 const calls=[],statuses=[];
 const cloud={loadSnapshots:async()=>rows,async writeSnapshot(k,v){calls.push({k,v});if(gate){const g=gate;gate=null;await g.promise;}if(failure)throw Error('unconfirmed');if(k===key)hidden=v;if(loseAck){loseAck=false;throw Error('lost ACK');}return {status:v?'persisted':'removed'};}};
 const store=createCalendarCache('never used',{cloud,now:()=>at,warn:()=>{},onStatus:(k,ok)=>statuses.push({k,ok})});
 return {store,calls,statuses,get hidden(){return hidden;},seed:v=>hidden=v,loadRows:v=>rows=v,fail:v=>failure=v,lose:()=>{loseAck=true;},hold:v=>gate=v,clock:v=>at=v,advance:v=>at+=v,now:()=>at};
}
const item={title:'Synthetic',date:'2023-11-14',live:false},snapshot=at=>({at,items:[item]});
test('first disabled frame still deletes hidden/capped cache row; repeat minute frames dedupe until bounded confirmation expiry',async()=>{
 const f=fixture();f.seed(snapshot(f.now()));await f.store.init();
 f.store.remove(token);assert.equal(await f.store.flush(),true);assert.equal(f.hidden,null);assert.equal(f.calls.length,1);
 for(let i=0;i<9;i++){f.advance(60000);f.store.remove(token);await f.store.flush();}
 assert.equal(f.calls.length,1);
 f.advance(60000);f.store.remove(token);await f.store.flush();assert.equal(f.calls.length,2);
 await f.store.init();f.store.remove(token);await f.store.flush();assert.equal(f.calls.length,3,'restart/reload never infers absence');
});
test('uncertain deletion is retained and retried; successful put clears prior confirmed absence',async()=>{
 const f=fixture();f.seed(snapshot(f.now()));f.fail(true);await f.store.init();
 f.store.remove(token);assert.equal(await f.store.flush(),false);assert.notEqual(f.hidden,null);assert.equal(f.store.diagnostics(token).pending,true);
 f.advance(60000);f.fail(false);f.store.sweep();assert.equal(await f.store.flush(),false);assert.equal(f.calls.length,1,'background sweep cannot replay uncertain deletion');f.store.remove(token);assert.equal(await f.store.flush(),true);assert.equal(f.hidden,null);
 assert.deepEqual(f.statuses,[{k:key,ok:false},{k:key,ok:true}]);
 f.store.remove(token);await f.store.flush();assert.equal(f.calls.length,2);
 f.store.put(token,snapshot(f.now()));assert.equal(await f.store.flush(),true);assert.notEqual(f.hidden,null);assert.equal(f.calls.length,3);
 f.store.remove(token);await f.store.flush();assert.equal(f.hidden,null);assert.equal(f.calls.length,4);
});
test('in-flight deletion followed by a new snapshot cannot hide a subsequent disable',async()=>{
 const f=fixture();await f.store.init();const hold=later();f.hold(hold);
 f.store.remove(token);const flush=f.store.flush();f.advance(1000);f.store.put(token,snapshot(f.now()));
 hold.resolve();assert.equal(await flush,true);assert.notEqual(f.hidden,null);assert.equal(f.calls.length,2);
 f.store.remove(token);await f.store.flush();assert.equal(f.hidden,null);assert.equal(f.calls.length,3);
});
test('repeated disable during in-flight deletion coalesces after acknowledgement; clock rollback rechecks',async()=>{
 const f=fixture();await f.store.init();const hold=later();f.hold(hold);
 f.store.remove(token);const flush=f.store.flush();f.store.remove(token);hold.resolve();assert.equal(await flush,true);assert.equal(f.calls.length,1);
 f.store.remove(token);await f.store.flush();assert.equal(f.calls.length,1);
 f.clock(START-1);f.store.remove(token);await f.store.flush();assert.equal(f.calls.length,2);
});
test('lost delete acknowledgement never establishes confirmed absence; retry remains idempotent',async()=>{
 const f=fixture();f.seed(snapshot(f.now()));await f.store.init();f.lose();
 f.store.remove(token);assert.equal(await f.store.flush(),false);assert.equal(f.hidden,null,'simulated commit occurred before lost ACK');
 assert.equal(f.store.diagnostics(token).pending,true);
 for(let i=0;i<3;i++){f.store.sweep();assert.equal(await f.store.flush(),false);}
 assert.equal(f.calls.length,1,'lost acknowledgement is not blindly replayed');
 f.store.remove(token);assert.equal(await f.store.flush(),true);assert.equal(f.calls.length,2);
 f.store.remove(token);await f.store.flush();assert.equal(f.calls.length,2);
});
test('confirmed-delete bookkeeping stays bounded without treating eviction as absence',async()=>{
 const f=fixture();await f.store.init();
 f.store.remove(token);await f.store.flush();
 for(let i=0;i<1000;i++){f.store.remove('synthetic-room-'+i);await f.store.flush();}
 const before=f.calls.length;f.store.remove(token);await f.store.flush();
 assert.equal(f.calls.length,before+1,'old confirmation evicted, explicit disable rechecks storage');
});
