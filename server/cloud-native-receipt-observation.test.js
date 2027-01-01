'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createNativeReceiptObservation}=require('./cloud-native-receipt-observation');
const source=fs.readFileSync(require.resolve('./server'),'utf8');
const proof={version:1,independentAcceptance:false,durableJournalAck:false,scope:'fixture-private-scope',operationId:'fixture-private-uuid',receiptDigest:'ab'.repeat(32)};
const verified=(kind,operation)=>({...proof,kind,...(operation?{operation}:{}),verified:true});
const noDispatch={...proof,mutationDispatched:false};
const opsNames=['mark_read','cloud_warning','layout','ai_share_revoke'];
function actualSend(observer){
 const a=source.indexOf('function send(ws, obj) {'),b=source.indexOf('\n}',a)+2;
 assert(a>0&&b>a);
 return new Function('nativeReceiptRuntime','deviceAccessPending','devicePermissionUnconfirmed','databaseRouter',source.slice(a,b)+';return send;')(observer,new Set(),new Set(),null);
}
test('actual relay send observes only accepted native response frames, never payloads, duplicates are response counts',()=>{
 const observation=createNativeReceiptObservation(),send=actualSend(observation);
 const frames=[],ws={readyState:1,send:s=>frames.push(JSON.parse(s))},closed={readyState:3,send(){assert.fail('sent to closed socket');}},failed={readyState:1,send(){throw Error('socket failed');}};
 const alert={type:'ops_mark_read_native',data:{nativeReceipt:verified('legacy-native-only'),prefs:{private:'fixture-private-payload'}}};
 assert.equal(send(ws,alert,'mark_read'),true);
 assert.equal(send(ws,alert,'mark_read'),true);
 assert.equal(send(closed,alert,'mark_read'),undefined);assert.equal(send(failed,alert,'mark_read'),undefined);
 assert.equal(send(ws,alert),true); // ordinary/noninstrumented send does not count
 assert.equal(send(ws,alert,'fixture-private-kind'),true);
 assert.equal(send(ws,{type:'ops_cloud_warning_native',data:{nativeReceipt:verified('legacy-native-only','cloud-warning')}},'cloud_warning'),true);
 assert.equal(send(ws,{type:'phone_layout_native',nativeReceipt:verified('legacy-native-only','phone-layout')},'layout'),true);
 assert.equal(send(ws,{type:'ai_share',nativeReceipt:verified('legacy-native-only-ai-share-revoke')},'ai_share_revoke'),true);
 const snapshot=observation.snapshot();
 assert.equal(snapshot.operations.mark_read.verifiedReceiptReturned,2);
 for(const k of opsNames.slice(1))assert.equal(snapshot.operations[k].verifiedReceiptReturned,1);
 assert.equal(snapshot.unit,'outbound_relay_frames_accepted');assert.equal(snapshot.uniqueOperationsObserved,false);assert.equal(snapshot.occupancyObserved,false);
 assert.equal(snapshot.resetOnRestart,true);assert.equal(snapshot.globalReceiptCapacity,512);
 assert.equal(snapshot.independentAcceptance,false);assert.equal(snapshot.durableJournalAck,false);
 const serialized=JSON.stringify(snapshot);
 for(const privateValue of ['fixture-private','operationId','receiptDigest','scope','payload','secret','abababab'])assert(!serialized.includes(privateValue),privateValue);
 // A failing diagnostic cannot turn a sent response into a retry.
 const failing=actualSend({returned(){throw Error('observer fault');}});assert.equal(failing(ws,alert,'mark_read'),true);
 assert.equal(createNativeReceiptObservation().snapshot().operations.mark_read.verifiedReceiptReturned,0);
});
test('strict fixed outcome classes distinguish capability from receipt, stale/cap/lease/uncertain and current-state-only',()=>{
 const o=createNativeReceiptObservation();
 const send=(k,v)=>o.returned(k,v);
 send('mark_read_capability',{data:{nativeAlertReceipt:{version:1,mode:'native_only',...proof}}});
 send('cloud_warning_capability',{data:{nativeWarningReceipt:{version:1,mode:'ordinary_explicit'}}});
 send('layout_capability',{outcome:'pending_confirmation',error:'fixture-private-error'});
 send('layout_capability',{nativeLayoutBase:{version:1,mode:'native_only'}});
 send('ai_share_revoke_capability',{nativeShareRevokeReceipt:{version:1,mode:'unavailable'}});
 send('mark_read',{outcome:'not_admitted_capacity',data:{nativeReceiptFull:noDispatch}});
 send('cloud_warning',{outcome:'not_admitted_stale_predecessor',data:{nativeReceiptStale:noDispatch}});
 send('layout',{outcome:'not_admitted_lease_busy',nativeNotAdmitted:noDispatch});
 send('ai_share_revoke',{outcome:'not_admitted_stale',nativeRevocationState:{...noDispatch,receiptAbsent:true,currentState:'active'}});
 send('ai_share_revoke',{outcome:'current_revoked',nativeRevocationState:{...noDispatch,receiptAbsent:true,currentState:'revoked'}});
 send('mark_read',{outcome:'pending_confirmation',error:'fixture-private-error'});
 send('cloud_warning',{outcome:'not_admitted_capacity',data:{nativeReceiptFull:{...noDispatch,mutationDispatched:true}}});
 send('layout',{nativeReceipt:{...verified('legacy-native-only','phone-layout'),durableJournalAck:true}});
 send('mark_read',{data:{nativeReceipt:verified('legacy-native-only','cloud-warning')}});
 send('mark_read',{outcome:'not_admitted_stale_predecessor',data:{nativeReceiptStale:noDispatch}});
 send('ai_share_revoke',{nativeReceipt:verified('legacy-native-only')});
 const s=o.snapshot({mark_read:{enabled:true,configured:true,eligible:true},cloud_warning:{enabled:true,configured:true,eligible:false},layout:{enabled:true,configured:false,eligible:true},ai_share_revoke:{enabled:false,configured:true,eligible:true}});
 assert.deepEqual(Object.keys(s.operations),opsNames);
 const {mark_read:m,cloud_warning:w,layout:l,ai_share_revoke:h}=s.operations;
 assert.equal(m.capabilityGrantedReturned,1);assert.equal(m.capacityNonadmittedReturned,1);assert.equal(m.pendingOrUnavailableReturned,1);assert.equal(m.otherReturned,2);assert.equal(m.staleNonadmittedReturned,0);
 assert.equal(w.capabilityUnavailableReturned,1);assert.equal(w.staleNonadmittedReturned,1);assert.equal(w.capacityNonadmittedReturned,0);assert.equal(w.otherReturned,1);
 assert.equal(l.capabilityGrantedReturned,1);assert.equal(l.capabilityUnavailableReturned,1);assert.equal(l.leaseBusyNonadmittedReturned,1);assert.equal(l.otherReturned,1);
 assert.equal(h.capabilityUnavailableReturned,1);assert.equal(h.staleNonadmittedReturned,1);assert.equal(h.currentStateOnlyReturned,1);assert.equal(h.otherReturned,1);
 for(const row of [m,w,l,h])assert.equal(row.verifiedReceiptReturned,0);
 assert.deepEqual([m.enabled,m.configured,m.eligible],[true,true,true]);assert.deepEqual([w.enabled,w.configured,w.eligible],[true,true,false]);
 assert.deepEqual([l.enabled,l.configured,l.eligible],[true,false,false]);assert.deepEqual([h.enabled,h.configured,h.eligible],[false,false,false]);
 assert(!JSON.stringify(s).includes('fixture-private'));
});
test('actual process-local capability construction and report gate use no provider query and expose only to verified current owner',()=>{
 const a=source.indexOf('function nativeReceiptCapabilities(){'),b=source.indexOf('\n}',a)+2;
 assert(a>0&&b>a);
 let availableCalls=0,ready=true,uncertain=false;
 const adapter={available(){availableCalls++;return true;}};
 const build=new Function('databaseReady','databaseRouter','process','nativeAlertReceipts','nativeLayoutReceipts','nativeShareRevokeReceipts','ops','phoneLayout',
  source.slice(a,b)+';return nativeReceiptCapabilities();');
 const options={env:{YTMR_NATIVE_SHARE_REVOKE_RECEIPTS:'0'}};
 const local=()=>build(ready,{uncertain:()=>uncertain},options,adapter,adapter,null,{markReadNative(){},setCloudWarningNative(){},nativeWarningBase(){}},{prepareNative(){},saveNative(){}});
 const cap=local();assert.equal(availableCalls,3);assert.equal(cap.mark_read.eligible,true);assert.equal(cap.cloud_warning.eligible,true);assert.equal(cap.layout.eligible,true);assert.equal(cap.ai_share_revoke.enabled,false);
 const n=availableCalls;uncertain=true;assert.equal(local().layout.eligible,false);assert.equal(availableCalls,n);uncertain=false;
 ready=false;assert.equal(local().mark_read.configured,true);assert.equal(local().mark_read.eligible,false);assert.equal(availableCalls,n);
 options.env.YTMR_WARNING_JOURNAL_POLICY='required';assert.equal(local().cloud_warning.enabled,false);
 // Exact owner-only report insertion. No public health/status observation.
 const before="          if(msg.cmd==='ops_cloud'&&calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws))";
 const start=source.indexOf(before),end=source.indexOf("          if(msg.cmd==='ops_cloud'&&",start+before.length);
 assert(start>0&&end>start);
 const report=new Function('msg','calendarOwner','ws','room','data','nativeReceiptRuntime','nativeReceiptCapabilities',source.slice(start,end));
 const ws={joined:true,readyState:1},room={phones:new Set([ws])},o=createNativeReceiptObservation();
 let data={};report({cmd:'ops_cloud'},()=>false,ws,room,data,o,local);assert.equal(data.nativeReceiptRuntimeObservation,undefined);
 data={};report({cmd:'ops_cloud'},()=>true,ws,{phones:new Set()},data,o,local);assert.equal(data.nativeReceiptRuntimeObservation,undefined);
 data={};report({cmd:'ops_overview'},()=>true,ws,room,data,o,local);assert.equal(data.nativeReceiptRuntimeObservation,undefined);
 report({cmd:'ops_cloud'},()=>true,ws,room,data,o,local);assert.equal(data.nativeReceiptRuntimeObservation.format,'native_receipt_runtime_v1');
 assert.equal(data.nativeReceiptRuntimeObservation.operations.mark_read.eligible,false);
 assert.equal((source.match(/data\.nativeReceiptRuntimeObservation=/g)||[]).length,1);
});
test('actual native route replies tag owner response kinds without counting ordinary or unauthorized frames',async()=>{
 const o=createNativeReceiptObservation(),send=actualSend(o),ws={joined:true,readyState:1,send(){}},room={phones:new Set([ws])};
 const a=source.indexOf("      if(msg.cmd==='phone_layout_native'){"),b=source.indexOf("      if(msg.cmd==='phone_layout'){",a);
 assert(a>0&&b>a);
 const build=new Function('deps',`let phoneLayoutBusy=false,lastNativeLayout=0,preparedNativeLayout=false;return async msg=>{const {calendarOwner,ws,room,databaseReady,send,require,phoneLayout,nativeLayoutReceipts,roomKey,token,isUnconfirmedMutation}=deps;${source.slice(a,b)}}`);
 const intent={version:1,operationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',at:1710000000000,expectedVersion:null,expectedDigest:null,expectedLease:null,
  layout:{landing:'playing',density:'normal',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:[],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))}};
 let allowed=true;
 const handler=build({calendarOwner:()=>allowed,ws,room,databaseReady:true,send,require,nativeLayoutReceipts:{available:()=>true},roomKey:()=>proof.scope,
  token:'fictional',isUnconfirmedMutation:()=>false,phoneLayout:{prepareNative:async()=>({version:1,mode:'native_only'}),saveNative:async()=>({updated:1710000000000,nativeReceipt:verified('legacy-native-only','phone-layout')})}});
 await handler({cmd:'phone_layout_native',value:{request:'test1',action:'prepare'}});
 await handler({cmd:'phone_layout_native',value:{request:'test2',action:'save',intent}});
 allowed=false;await handler({cmd:'phone_layout_native',value:{request:'test3',action:'save',intent}});
 assert.equal(o.snapshot().operations.layout.capabilityGrantedReturned,1);assert.equal(o.snapshot().operations.layout.verifiedReceiptReturned,1);
 // Actual common ops reply path chooses fixed mark/warning/capability tags
 // only in the direct current owner condition, not ordinary preferences.
 const start=source.indexOf('          const nativeObservationKind='),end=source.indexOf('\n        }catch(e){',start);
 assert(start>0&&end>start);
 const reply=new Function('calendarOwner','ws','room','databaseReady','msg','data','send','request',source.slice(start,end));
 reply(()=>true,ws,room,true,{cmd:'ops_mark_read_native'},{nativeReceipt:verified('legacy-native-only')},send,'req');
 reply(()=>true,ws,room,true,{cmd:'ops_cloud_warning_native'},{nativeReceipt:verified('legacy-native-only','cloud-warning')},send,'req');
 reply(()=>false,ws,room,true,{cmd:'ops_mark_read_native'},{nativeReceipt:verified('legacy-native-only')},send,'req');
 reply(()=>true,ws,room,true,{cmd:'ops_mark_read'},{nativeReceipt:verified('legacy-native-only')},send,'req');
 assert.equal(o.snapshot().operations.mark_read.verifiedReceiptReturned,1);assert.equal(o.snapshot().operations.cloud_warning.verifiedReceiptReturned,1);
 assert.match(source,/v\.action==='revoke_native'\?'ai_share_revoke':v\.action==='list'&&result\.nativeShareRevokeReceipt\?'ai_share_revoke_capability'/);
});

test('process counters saturate without growth in observation shape or retained response values',()=>{
 const o=createNativeReceiptObservation(),frame={outcome:'pending_confirmation',error:'fixture-private-error'};
 for(let i=0;i<1000001;i++)o.returned('mark_read',frame);
 const s=o.snapshot(),row=s.operations.mark_read;assert.equal(row.pendingOrUnavailableReturned,1000000);assert.equal(s.saturated,true);
 assert(!JSON.stringify(s).includes('fixture-private-error'));
});
