import test from 'node:test';
import assert from 'node:assert/strict';
import {createWakeHandoffFixture} from './wake-client-handoff-fixture.mjs';
test('isolated handoff authorizes only fresh exact quiescence and a current peer/broker barrier, resumes ordinary relay on uncertainty',()=>{
 let w=1000000,m=10000;
 const fresh=()=>({relay:{configGeneration:1,normalSessionGeneration:1,connected:true,authenticated:true,authCooldown:false},broker:{scope:'a'.repeat(32),instance:'b'.repeat(32),grantId:'c'.repeat(32),role:'agent',generation:1,registered:true,originPinned:true,roundTripVerified:true,revoked:false,grantExpiresAt:w+3600000,reachabilityUntilElapsed:m+600000},schedule:{enabled:true,active:false,revision:1,nextWakeAt:w+600000,validUntilElapsed:m+600000,observedElapsed:m},local:{complete:true,watchersQualified:true,workRevision:1,watchersUntilElapsed:m+600000,playing:false,userActive:false,activeSessions:false,documentWork:false,updateWork:false,pendingOperations:0,observedElapsed:m},barrier:{verified:true,allParticipantsReady:true,changeDeliveryQualified:true,membershipRevision:1,barrierId:'d'.repeat(32),validUntilElapsed:m+600000,observedElapsed:m}});
 const f=createWakeHandoffFixture({wall:()=>w,elapsed:()=>m});
 assert.equal(f.mode(),'normal_required');assert.equal(f.prepare(fresh()).type,'none');f.normalAuthenticated();
 for(const [key,value] of [['playing',true],['pendingOperations',1],['documentWork',true],['userActive',true],['activeSessions',true],['complete',false],['updateWork',true],['watchersQualified',false]]){
   const e=fresh();e.local[key]=value;assert.equal(f.prepare(e).type,'retain_normal');
 }
 const unavailable=fresh();unavailable.barrier.allParticipantsReady=false;assert.equal(f.prepare(unavailable).type,'retain_normal');
 let p=f.prepare(fresh());const changed=fresh();changed.local.workRevision++;assert.equal(f.commit(p.token,changed).type,'retain_normal');
 p=f.prepare(fresh());f.demand();assert.equal(f.commit(p.token,fresh()).type,'none');
 p=f.prepare(fresh());m+=5000;assert.equal(f.commit(p.token,fresh()).type,'retain_normal');
 const enter=()=>{f.normalAuthenticated();const p=f.prepare(fresh());assert.equal(p.type,'prepare_standby');assert.equal(f.commit(p.token,fresh()).type,'voluntary_standby_intent');return p.token;};
 let tok=enter();f.demand();assert.equal(f.authorizeDetach(tok,fresh()).type,'none');
 tok=enter();const work=fresh();work.local.pendingOperations=1;assert.equal(f.authorizeDetach(tok,work).type,'normal_required');
 const standby=()=>{const tok=enter();assert.equal(f.authorizeDetach(tok,fresh()).type,'detach_authorized_fixture_only');assert.equal(f.mode(),'standby');};
 standby();const quiet=fresh();quiet.relay.connected=false;quiet.relay.authenticated=false;assert.equal(f.observe(quiet).type,'none');
 const revoked=fresh();revoked.broker.revoked=true;assert.equal(f.observe(revoked).type,'normal_required');
 for(const fn of ['wakeNotice','deadline','brokerLost','failedDetach','restart']){standby();assert.equal(f[fn]().type,'normal_required');}
 standby();const active=fresh();active.schedule.active=true;assert.equal(f.observe(active).type,'normal_required');
 standby();const changedGrant=fresh();changedGrant.broker.generation++;assert.equal(f.observe(changedGrant).type,'normal_required');
 standby();const changedPeer=fresh();changedPeer.barrier.membershipRevision++;assert.equal(f.observe(changedPeer).type,'normal_required');
 standby();const oldDeadline=m+600000;m=oldDeadline;assert.equal(f.observe(fresh()).type,'normal_required','later evidence cannot extend committed deadline');
 standby();w--;assert.equal(f.observe(fresh()).type,'normal_required','clock rollback cannot authorize standby');
});
