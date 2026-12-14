import assert from 'node:assert/strict';
import {initialConnectedWorkspace,createConnectedWorkspace} from '../src/connected/owner-workspace.mjs';
import {encodeCompletedSet} from '../src/connected/measurement.mjs';

const clone=structuredClone;
function fixture(){
 let durable=initialConnectedWorkspace(),selected={ownerId:'A',generation:'a1'},fault=null,beforeCAS=null;
 const store={
  async read(){return clone(durable)},
  async compareAndSwap(expected,next){
   const hook=beforeCAS;beforeCAS=null;
   if(hook)await hook();
   if(durable.revision!==expected)return false;
   if(fault==='before'){fault=null;throw Error('simulated storage failure')}
   assert.equal(next.revision,expected+1);
   durable=clone(next);
   if(fault==='after'){fault=null;throw Error('simulated lost storage ack')}
   return true;
  }
 };
 const getSelection=()=>clone(selected);
 return {open:()=>createConnectedWorkspace(store,{getSelection}),
  choose:(ownerId,generation)=>{selected=ownerId?{ownerId,generation}:null},
  fail:(when)=>{fault=when},hook:(fn)=>{beforeCAS=fn},raw:()=>clone(durable)};
}
const proof=(ownerId,revision=1,role='participant',status='active',sessionId='session-1',participantId='member-'+ownerId)=>({ownerId,sessionId,participantId,revision,role,status});
const set=(setId='set-1',load=100)=>encodeCompletedSet({setId,exerciseId:'bench',slotId:'slot-1',loadType:'external',measurement:'reps',setType:'working',done:true,load,loadUnit:'lb',value:10,valueUnit:'reps'});
const f=fixture();
let app=f.open(),a=await app.bind();
await app.begin(a,{workoutId:'w1',proof:proof('A'),shareEnabled:true,allowed:['workingSets','externalVolumeMgReps']});
await app.logSet(a,'w1',set());
await app.logSet(a,'w1',set()); // duplicate event harmless
assert.equal((await app.inspect(a)).workspace.active.sets.length,1);
await assert.rejects(app.logSet(a,'w1',set('set-1',110)),/identity/);
await assert.rejects(app.begin(a,{workoutId:'other',proof:proof('A')}),/Active workout/);
await assert.rejects(app.prepareExit(a),/Finish your active workout/);
assert.equal(await app.canEditSharedPlan(a,'w1',proof('A')),false);
assert.equal(await app.canEditSharedPlan(a,'w1',proof('A',2,'editor')),true);
assert.equal(await app.canEditSharedPlan(a,'w1',proof('A',3,'participant')),false);
await assert.rejects(app.canEditSharedPlan(a,'w1',proof('A',2,'editor')),/Stale/);
await assert.rejects(app.refreshAuthority(a,'w1',proof('B',4,'host')),/Mismatched/);
await assert.rejects(app.refreshAuthority(a,'w1',proof('A',3,'host')),/Contradictory/);
console.log('CONNECTED_OWNER_ROLE_REVOKE_PASS');
// Unexpected foreign identity: old workspace inaccessible even BEFORE binding.
f.choose('B','b1');
await assert.rejects(app.inspect(a),/Stale/);
const b=await app.bind();
assert.deepEqual((await app.inspect(b)).workspace.finished,[]);
assert.equal((await app.inspect(b)).workspace.active,null);
await assert.rejects(app.logSet(a,'w1',set('set-2')),/Stale/);
await assert.rejects(app.begin(b,{workoutId:'w2',proof:proof('A')}),/membership/);
await app.begin(b,{workoutId:'w1',proof:proof('B',1,'host')});
await app.logSet(b,'w1',set('set-1',60));
await app.finish(b,'w1');
assert.equal((await app.inspect(b)).workspace.outbox.length,0);
assert.equal((await app.inspect(b)).workspace.finished[0].sets[0].loadMg,set('set-1',60).loadMg);
f.choose('A','a2');
a=await app.bind();
assert.equal((await app.inspect(a)).workspace.active.sets[0].loadMg,set().loadMg);
assert.equal((await app.inspect(a)).workspace.finished.length,0);
await assert.rejects(app.inspect(b),/Stale/);
// Stale callback from first A generation cannot act after A/B/A.
const firstA={ownerId:'A',generation:'a1',epoch:1};
await assert.rejects(app.logSet(firstA,'w1',set('old-event')),/Stale/);
console.log('CONNECTED_OWNER_ABA_PASS');
// Simulated local failure before and after commit. Reopen the durable store
// without resetting selection. No cloud request is required to finish.
f.fail('before');
await assert.rejects(app.finish(a,'w1'),/storage failure/);
app=f.open();a=await app.bind();
assert.equal((await app.inspect(a)).workspace.active.sets.length,1);
assert.equal((await app.inspect(a)).workspace.finished.length,0);
assert.equal((await app.inspect(a)).workspace.outbox.length,0);
f.fail('after');
await assert.rejects(app.finish(a,'w1'),/lost storage ack/);
app=f.open();a=await app.bind();
const completed=await app.finish(a,'w1');
let w=(await app.inspect(a)).workspace;
assert.equal(w.active,null);assert.equal(w.finished.length,1);assert.equal(w.outbox.length,1);
assert.deepEqual(completed,w.finished[0]);assert.equal(w.outbox[0].status,'pending');
const prepared=await app.preparePublication(a,'w1',proof('A',4,'participant','finished'));
assert.deepEqual(Object.keys(prepared.payload).sort(),['metrics','operationId','ownerId','participantId','sessionId','workoutId'].sort());
assert.deepEqual(prepared.payload.metrics,{workingSets:1,externalVolumeMgReps:453592370});
assert(!JSON.stringify(prepared.payload).includes('sets'));
assert.deepEqual(await app.preparePublication(a,'w1',proof('A',4,'participant','finished')),prepared);
const receipt={...prepared.payload,accepted:true};
// Lost server ack is represented by stable operation ID on retry, not proof
// of server exactly-once processing (requires a durable server receipt).
await assert.rejects(app.acknowledgePublication(a,{...receipt,ownerId:'B'}),/Mismatched/);
await assert.rejects(app.acknowledgePublication(a,{...receipt,operationId:'wrong'}),/Mismatched/);
assert.equal((await app.prepareExit(a)).pending,1);
const oldContext=a;
f.choose('B','b2');
const b2=await app.bind();
await assert.rejects(app.acknowledgePublication(oldContext,receipt),/Stale/);
assert.equal((await app.inspect(b2)).workspace.outbox.length,0);
f.choose('A','a3');
a=await app.bind();
await assert.rejects(app.acknowledgePublication(oldContext,receipt),/Stale/);
const retry=await app.preparePublication(a,'w1',proof('A',4,'participant','finished'));
assert.deepEqual(retry.payload,prepared.payload);
await app.acknowledgePublication(a,receipt);
await app.acknowledgePublication(a,receipt);
assert.equal(await app.preparePublication(a,'w1',proof('A',4,'participant','finished')),null);
assert.equal((await app.inspect(a)).workspace.outbox[0].status,'acknowledged');
console.log('CONNECTED_OWNER_FINISH_OUTBOX_PASS');
// New session, revocation while disconnected: local completion is independent.
const p2=proof('A',1,'editor','active','session-2','member-A-2');
await app.begin(a,{workoutId:'w2',proof:p2,shareEnabled:true,allowed:['workingSets']});
await app.logSet(a,'w2',set('w2-set'));
await app.refreshAuthority(a,'w2',{...p2,revision:2,status:'removed'});
await assert.rejects(app.canEditSharedPlan(a,'w2',p2),/Stale/);
await assert.rejects(app.canEditSharedPlan(a,'w2',{...p2,revision:3}),/revoked/);
await app.logSet(a,'w2',set('w2-local'));
const solo=await app.finish(a,'w2');
assert(solo.detached);assert.equal(solo.sets.length,2);
assert.equal((await app.inspect(a)).workspace.outbox.length,1);
const p3=proof('A',1,'host','active','session-3','member-A-3');
await app.begin(a,{workoutId:'w3',proof:p3,shareEnabled:true,allowed:['workingSets']});
await app.logSet(a,'w3',set('w3-set'));
await app.finish(a,'w3');
const pending=await app.preparePublication(a,'w3',p3);
await app.revokeSharing(a,'w3');
assert.equal(await app.preparePublication(a,'w3',p3),null);
await assert.rejects(app.acknowledgePublication(a,{...pending.payload,accepted:true}),/cancelled/);
assert.equal((await app.inspect(a)).workspace.finished.length,3);
console.log('CONNECTED_OWNER_DETACH_CONSENT_PASS');
// Competing local writers and identity transitions during CAS.
const p4=proof('A',1,'participant','active','session-4','member-A-4');
await app.begin(a,{workoutId:'w4',proof:p4});
let arrived,release;
const blocked=new Promise(r=>{arrived=r}),gate=new Promise(r=>{release=r});
f.hook(async()=>{arrived();await gate});
const delayed=app.logSet(a,'w4',set('stale'));
await blocked;
await app.logSet(a,'w4',set('winner'));
release();
await assert.rejects(delayed,/concurrently/);
assert.deepEqual((await app.inspect(a)).workspace.active.sets.map(x=>x.setId),['winner']);
await app.logSet(a,'w4',set('stale')); // explicit retry
let reached,unblock;
const reachedGate=new Promise(r=>{reached=r}),switchGate=new Promise(r=>{unblock=r});
f.hook(async()=>{reached();await switchGate});
const late=app.logSet(a,'w4',set('late-old-owner'));
await reachedGate;
f.choose('B','b3');
const b3=await app.bind();
unblock();
await assert.rejects(late,/concurrently/);
assert.equal((await app.inspect(b3)).workspace.active,null);
f.choose('A','a4');
a=await app.bind();
assert.deepEqual((await app.inspect(a)).workspace.active.sets.map(x=>x.setId),['winner','stale']);
await app.leave(a,'w4');
await app.finish(a,'w4');
f.choose(null,null);
assert.equal(await app.bind(),null);
await assert.rejects(app.inspect(a),/Stale/);
console.log('CONNECTED_OWNER_CAS_RECOVERY_PASS');
console.log('CONNECTED_OWNER_WORKSPACE_PASS: owner selection, ABA, permissions, durable finish, retry, consent, detach and concurrent storage');
