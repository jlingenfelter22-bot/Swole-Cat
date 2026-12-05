import assert from 'node:assert/strict';
import {createPromotionAdapter} from '../src/connected/workout-promotion.mjs';
const clone=structuredClone;
const fixtureWorkout=(id='personal-A')=>({
 id,routineId:'routine-1',routineName:'Private push',trainingMode:'guided',programId:'program-1',programPhase:'deload',programWeekKey:'week-1',programWeekIndex:3,startDate:'2026-12-04T23:00:00Z',status:'active',lastSavedAt:'2026-12-04T23:05:00Z',structureDirty:true,structureNoticeSeen:true,pausedAt:null,pausedDurationMs:10000,focusExerciseIndex:0,focusSetIndex:1,deferredExerciseIndexes:[2],
 exercises:[
 {exerciseId:'bench',routineIndex:0,config:{sets:3,minReps:8,maxReps:12,measurementType:'reps',loadType:'external',increment:5,restSeconds:120,adaptiveProgression:true},targetOverride:{weight:150,reps:8,reason:'private'},supersetId:null,skipped:false,expanded:true,notes:'private shoulder note',sets:[
 {weight:45,reps:8,done:true,type:'warmup',rir:'',pr:''},
 {weight:145,reps:10,done:true,type:'working',rir:2,pr:'private PR'},
 {weight:150,reps:8,done:false,type:'working',rir:'',metricRecorded:false}]},
 {exerciseId:'bench',routineIndex:1,config:{sets:2,minReps:6,maxReps:8,measurementType:'reps',loadType:'external',increment:10},targetOverride:null,skipped:false,sets:[{weight:100,reps:6,done:false,type:'working'}]},
 {exerciseId:'plank',routineIndex:2,config:{sets:3,minDurationSeconds:30,maxDurationSeconds:45,measurementType:'duration',loadType:'bodyweight'},skipped:false,sets:[{weight:0,reps:0,durationSeconds:21,metricRecorded:true,done:false,type:'working'}]},
 {exerciseId:'carry',routineIndex:3,config:{sets:2,minDistanceMeters:9.144,maxDistanceMeters:30.48,measurementType:'distance',loadType:'external'},skipped:true,sets:[{weight:40,distanceMeters:10,done:true,metricRecorded:true,type:'working'}]}
 ]});
function row(ownerId,generation){
 return {ownerId,context:{ownerId,generation},revision:0,structureRevision:0,occurrenceIds:['occ-1','occ-2','occ-3','occ-4'],intents:[],associations:[],core:{activeWorkout:fixtureWorkout('personal-'+ownerId),sessions:[{id:'older-'+ownerId,exercises:[]}],routines:[{id:'routine-1',name:'Private'}],programs:[{id:'program-1',nextIndex:2}],profile:{unit:'lb'},settings:{defaultIncrement:5}}};
}
function fixture(){
 let selected={ownerId:'A',generation:'a1'},durable=row('A','a1'),fault=null,hook=null;
 const owners=new Map([['A',durable]]);
 const store={async read(){return clone(durable)},async compareAndSwap(expected,next){
  if(hook){const h=hook;hook=null;await h()}
  if(durable.revision!==expected)return false;
  if(fault==='before'){fault=null;throw Error('storage failure')}
  durable=clone(next);owners.set(durable.ownerId,durable);
  if(fault==='after'){fault=null;throw Error('lost commit acknowledgement')}
  return true;
 }};
 const resolveExercise=(exerciseId,c)=>['bench','plank','carry'].includes(exerciseId)?{exerciseId,measurement:c.measurementType,loadType:c.loadType}:null;
 return {open:()=>createPromotionAdapter({store,getIdentity:()=>clone(selected),resolveExercise}),
  token:()=>clone(selected),raw:()=>clone(durable),
  fail:x=>fault=x,hook:f=>hook=f,
  edit(fn,{structural=false}={}){const next=clone(durable);fn(next);next.revision++;if(structural)next.structureRevision++;durable=next;owners.set(next.ownerId,next);},
  choose(ownerId,generation){selected={ownerId,generation};const next=clone(owners.get(ownerId)??row(ownerId,generation));next.context=clone(selected);next.revision=durable.revision+1;durable=next;owners.set(ownerId,next);}
 };
}
const proof=(payload,ownerId='A')=>({ownerId,operationId:payload.operationId,sessionId:'session-'+payload.operationId,participantId:'member-'+payload.operationId,remoteWorkoutId:'remote-'+payload.operationId,role:'host',status:'active',revision:0,planRevision:0,slots:clone(payload.slots)});
const f=fixture();let app=f.open(),a=f.token(),original=f.raw().core;
const runtimeTimers={restDeadlineMs:1796426400000,holdClock:{startedAt:1796426300000,elapsed:21},editSession:{ei:0,si:2}};
const timerReference=runtimeTimers.holdClock;
f.fail('before');await assert.rejects(app.prepare(a,'op-1'),/storage failure/);
assert.deepEqual(f.raw().core,original);assert.equal(f.raw().intents.length,0);
f.fail('after');await assert.rejects(app.prepare(a,'op-1'),/lost commit/);
app=f.open();const payload=await app.retryPayload(a,'op-1');
assert.deepEqual(await app.prepare(a,'op-1'),payload);
assert.equal(f.raw().intents.length,1);assert.deepEqual(f.raw().core,original);
assert.deepEqual(Object.keys(payload).sort(),['operationId','slots']);
assert.equal(payload.slots.length,4);
assert.notEqual(payload.slots[0].slotId,payload.slots[1].slotId);
assert.equal(payload.slots[2].min,30000);assert.equal(payload.slots[3].min,9144);
for(const slot of payload.slots)assert.deepEqual(Object.keys(slot).sort(),['format','version','slotId','exerciseId','loadType','measurement','workingSets','min','max'].sort());
assert(!JSON.stringify(payload).includes('private'));
assert(!JSON.stringify(payload).includes('personal-A'));
await assert.rejects(app.prepare(a,'op-2'),/already associated or pending/);
// The host keeps logging while invitation setup is in flight. Structure
// revision unchanged; actual sets and focus may change, never overwritten.
f.edit(r=>{const w=r.core.activeWorkout;w.exercises[0].sets[2].done=true;w.exercises[0].sets[2].reps=9;w.exercises[0].sets[2].rir=1;w.focusSetIndex=2;});
const latest=f.raw().core;
await assert.rejects(app.attach(a,{...proof(payload),ownerId:'B'}),/Foreign/);
await assert.rejects(app.attach(a,{...proof(payload),role:'participant'}),/Invalid/);
await assert.rejects(app.attach(a,{...proof(payload),revision:1,planRevision:1}),/Server plan changed/);
f.fail('before');await assert.rejects(app.attach(a,proof(payload)),/storage failure/);
assert.equal(f.raw().associations.length,0);assert.deepEqual(f.raw().core,latest);
f.fail('after');await assert.rejects(app.attach(a,proof(payload)),/lost commit/);
app=f.open();const attached=await app.attach(a,proof(payload));
assert.equal(attached.workoutId,'personal-A');assert.equal(attached.proof.remoteWorkoutId,'remote-op-1');assert.equal(attached.shareEnabled,false);
assert.equal(f.raw().associations.length,1);assert.deepEqual(f.raw().core,latest);
assert.equal(attached.mapping[0].occurrenceId,'occ-1');assert.equal(attached.mapping[1].occurrenceId,'occ-2');
assert.equal(runtimeTimers.holdClock,timerReference);assert.equal(runtimeTimers.restDeadlineMs,1796426400000);
await app.detach(a,'personal-A');assert.deepEqual(f.raw().core,latest);
await assert.rejects(app.attach(a,proof(payload)),/no longer active/);
assert(f.raw().associations[0].remoteCleanupRequired);
console.log('CONNECTED_PROMOTION_PRESERVE_RETRY_PASS');

const g=fixture();let ga=g.open(),gt=g.token();let gp=await ga.prepare(gt,'stale-plan');
// A same-exercise reorder is still a structural change; occurrence IDs
// distinguish duplicate exercise catalog IDs.
g.edit(r=>{[r.core.activeWorkout.exercises[0],r.core.activeWorkout.exercises[1]]=[r.core.activeWorkout.exercises[1],r.core.activeWorkout.exercises[0]];[r.occurrenceIds[0],r.occurrenceIds[1]]=[r.occurrenceIds[1],r.occurrenceIds[0]]},{structural:true});
await assert.rejects(ga.attach(gt,proof(gp)),/structure changed/);
await assert.rejects(ga.retryPayload(gt,'stale-plan'),/structure changed/);
await ga.cancel(gt,'stale-plan');assert(g.raw().intents[0].remoteCleanupRequired);
await assert.rejects(ga.attach(gt,proof(gp)),/cancelled/);
await assert.rejects(ga.prepare(gt,'new-plan'),/Reconcile prior remote cleanup/);
await assert.rejects(ga.confirmCancelled(gt,{ownerId:'B',operationId:'stale-plan',terminal:true}),/Terminal cancellation/);
await ga.confirmCancelled(gt,{ownerId:'A',operationId:'stale-plan',terminal:true});
const p2=await ga.prepare(gt,'new-plan');
// Finish races a late response. Fixture mimics actual core preserving id in
// history; promotion adapter must not resurrect or create another workout.
g.edit(r=>{const w=r.core.activeWorkout;r.core.sessions.push({...w,status:'finished'});r.core.activeWorkout=null;r.occurrenceIds=[]},{structural:true});
await assert.rejects(ga.attach(gt,proof(p2)),/No supported active workout/);
assert.equal(g.raw().core.sessions.filter(x=>x.id==='personal-A').length,1);
await ga.cancel(gt,'new-plan');assert.equal(g.raw().core.activeWorkout,null);
console.log('CONNECTED_PROMOTION_STALE_FINISH_PASS');

const h=fixture();const ha=h.open(),ht=h.token();
const hp=await ha.prepare(ht,'race');
let entered,release;const reached=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
h.hook(async()=>{entered();await gate});
const pending=ha.attach(ht,proof(hp));await reached;
h.edit(r=>{r.core.activeWorkout.exercises[0].sets[2].reps=11});
release();await assert.rejects(pending,/Concurrent core change/);
assert.equal(h.raw().associations.length,0);
assert.equal(h.raw().core.activeWorkout.exercises[0].sets[2].reps,11);
await ha.attach(ht,proof(hp));assert.equal(h.raw().core.activeWorkout.exercises[0].sets[2].reps,11);
const j=fixture(),ja=j.open(),jt=j.token(),jp=await ja.prepare(jt,'account-race');
let entered2,release2;const reached2=new Promise(r=>entered2=r),gate2=new Promise(r=>release2=r);
j.hook(async()=>{entered2();await gate2});
const late=ja.attach(jt,proof(jp));await reached2;
j.choose('B','b1');release2();await assert.rejects(late,/Concurrent core change/);
assert.equal(j.raw().associations.length,0);assert.equal(j.raw().core.activeWorkout.id,'personal-B');
j.choose('A','a2');await assert.rejects(ja.attach(jt,proof(jp)),/Stale or foreign/);
assert.equal(j.raw().core.activeWorkout.id,'personal-A');assert.equal(j.raw().intents.length,1);
await ja.attach(j.token(),proof(jp));assert.equal(j.raw().associations.length,1);
console.log('CONNECTED_PROMOTION_CAS_OWNER_PASS');
const k=fixture(),ka=k.open(),kt=k.token();
k.edit(r=>{r.occurrenceIds[1]=r.occurrenceIds[0]},{structural:true});
await assert.rejects(ka.prepare(kt,'duplicate'),/Stable occurrence/);
console.log('CONNECTED_PROMOTION_PASS');
