import assert from 'node:assert/strict';
import {createConnectedIdentityBridge} from '../src/connected/identity-bridge.mjs';
const events=new EventTarget();
const env='connected-test';
const signed=owner=>({status:'signed_in',signedIn:true,configured:true,providerReady:true,user:{id:owner,email:'private@example.test',displayName:'Not the username'},environmentId:env});
const workspace=(owner,bindingId)=>({ownerId:owner,bindingId,environmentId:env,verified:true,transitioning:false});
let auth=signed('A'),local=workspace('A','a-original'),readsFail=false;
const notify=(name='identity:changed')=>events.dispatchEvent(new Event(name));
const bridge=createConnectedIdentityBridge({environmentId:env,events,readIdentity:()=>auth,readWorkspace:()=>{if(readsFail)throw Error('Storage unavailable');return local},makeGeneration:()=> 'fixture-instance'});
const changes=[];bridge.subscribe((t,reason)=>changes.push({t,reason}));
const first=bridge.getIdentity();
assert.deepEqual(Object.keys(first).sort(),['generation','ownerId']);
assert.equal(first.ownerId,'A');assert.deepEqual(bridge.getStatus(),{ready:true,reason:'ready'});
assert.deepEqual(bridge.getIdentity(),first);
auth={...auth,user:{...auth.user,email:'changed@example.test'}};
notify();assert.deepEqual(bridge.getIdentity(),first); // same-owner refresh
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
let sends=0;
const credentials=deferred();
const delayed=bridge.run(first,async(t,guard)=>{await credentials.promise;guard();sends++;return 'sent'});
const ticket=bridge.beginTransition();
assert.equal(bridge.getIdentity(),null);
assert.throws(()=>bridge.beginTransition(),/pending/);
assert.throws(()=>bridge.settleTransition({}),{code:'STALE_IDENTITY'});
auth=signed('B');notify();
assert.equal(bridge.getIdentity(),null);
local=workspace('B','b-confirmed');notify('connectedWorkspace:changed');
assert.equal(bridge.getIdentity(),null); // even when both sources match
const second=bridge.settleTransition(ticket);
assert.equal(second.ownerId,'B');
credentials.resolve();await assert.rejects(delayed,{code:'STALE_IDENTITY'});assert.equal(sends,0);
assert.throws(()=>bridge.settleTransition(ticket),{code:'STALE_IDENTITY'});
const result=deferred();
const outstanding=bridge.run(second,async()=>{sends++;return result.promise});
const toA=bridge.beginTransition();
auth=signed('A');notify();
local=workspace('A','a-original');notify('connectedWorkspace:changed');
const third=bridge.settleTransition(toA);
assert.equal(third.ownerId,'A');assert.notEqual(third.generation,first.generation);
result.resolve('old remote response');await assert.rejects(outstanding,{code:'STALE_IDENTITY'});
assert.throws(()=>bridge.assertCurrent(first),{code:'STALE_IDENTITY'});
assert.equal(sends,1);
console.log('CONNECTED_IDENTITY_BRIDGE_TRANSITION_PASS');
// Unexpected auth switch must fail closed with the old workspace. A
// subsequent A/B/A cannot revive the old generation, even without an explicit
// transition ticket, provided the trusted identity event source reports it.
auth=signed('B');notify();assert.equal(bridge.getIdentity(),null);
auth=signed('A');notify();const fourth=bridge.getIdentity();
assert.notEqual(fourth.generation,third.generation);
local={...local,verified:false};notify('connectedWorkspace:changed');assert.equal(bridge.getIdentity(),null);
local=workspace('A','a-restored');notify('connectedWorkspace:changed');const restored=bridge.getIdentity();
assert.notEqual(restored.generation,fourth.generation);
local={...local,bindingId:'a-replaced'}; // recheck even without an event
const replaced=bridge.getIdentity();assert.notEqual(replaced.generation,restored.generation);
auth={...auth,environmentId:'production'};notify();assert.equal(bridge.getIdentity(),null);
auth=signed('A');local={...local,environmentId:'production'};notify();assert.equal(bridge.getIdentity(),null);
local=workspace('A','a-replaced');readsFail=true;assert.equal(bridge.getIdentity(),null);
readsFail=false;auth={...auth,status:'restoring'};notify();assert.equal(bridge.getIdentity(),null);
auth=signed('A');notify();const final=bridge.getIdentity();assert(final);
local={...local,transitioning:true};notify('connectedWorkspace:changed');assert.equal(bridge.getIdentity(),null);
local=workspace('A','a-replaced');notify('connectedWorkspace:changed');assert.notEqual(bridge.getIdentity().generation,final.generation);
auth={status:'signed_out',signedIn:false,user:null,environmentId:env};notify();
assert.equal(bridge.getIdentity(),null);
assert.deepEqual(bridge.getStatus(),{ready:false,reason:'identity-unavailable'});
assert(changes.some(x=>x.reason==='transition'));assert(changes.some(x=>x.reason==='environment-mismatch'));
bridge.close();auth=signed('A');notify();assert.equal(bridge.getIdentity(),null);
assert.throws(()=>bridge.assertCurrent(final),{code:'STALE_IDENTITY'});
console.log('CONNECTED_IDENTITY_BRIDGE_WORKSPACE_FENCE_PASS');
