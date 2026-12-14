import assert from 'node:assert/strict';
import {encodeCompletedSet,validateCompletedSet,projectCompletedSet,comparableSets,encodePlanSlot,validatePlanSlot,projectPlanSlot,summarizeCompletedSets,selectSharedMetrics,aggregateSharedSummaries} from '../src/connected/measurement.mjs';
import {encodeCanonicalLoad,projectCanonicalLoad} from '../src/measurement/canonical-load.mjs';
const base={setId:'set-1',exerciseId:'lib_bench',slotId:'slot-1',loadType:'external',measurement:'reps',setType:'working',done:true,load:100,loadUnit:'lb',value:10,valueUnit:'reps'};
const enc=(patch={})=>encodeCompletedSet({...base,...patch});
const lb=enc(),kg=enc({load:45.359237,loadUnit:'kg'});
assert.deepEqual(lb,kg);
assert.equal(lb.loadMg,45359237);
const original=structuredClone(lb);
for(let i=0;i<100;i++){
 const display=projectCompletedSet(lb,{loadUnit:i%2?'lb':'kg',distanceUnit:i%2?'ft':'m'});
 assert.deepEqual(encodeCompletedSet(display),original);
}
assert.deepEqual(lb,original);
const assisted=enc({setId:'set-2',exerciseId:'lib_pullup',loadType:'assistance',load:50,value:8});
const zeroAssist=enc({setId:'set-3',exerciseId:'lib_pullup',loadType:'assistance',load:0,value:6});
const {load,loadUnit,...bodyInput}=base;
const body=encodeCompletedSet({...bodyInput,setId:'set-4',exerciseId:'lib_pushup',loadType:'bodyweight',value:15});
const hold=encodeCompletedSet({...bodyInput,setId:'set-5',exerciseId:'lib_plank',loadType:'bodyweight',measurement:'duration',value:35.5,valueUnit:'s'});
const carry=enc({setId:'set-6',exerciseId:'lib_carry',load:40,measurement:'distance',value:40,valueUnit:'ft'});
const warm=enc({setId:'set-7',load:30,setType:'warmup'});
const drop=enc({setId:'set-8',load:70,setType:'drop'});
const failure=enc({setId:'set-9',load:75,setType:'failure'});
const timedLoad=enc({setId:'set-10',exerciseId:'lib_hold',load:20,measurement:'duration',value:10000,valueUnit:'ms'});
assert.equal(carry.distanceMm,12192);
assert.deepEqual(encodeCompletedSet(projectCompletedSet(carry,{loadUnit:'kg',distanceUnit:'m'})),carry);
assert.deepEqual(encodeCompletedSet(projectCompletedSet(hold,{loadUnit:'lb',distanceUnit:'ft'})),hold);
assert(comparableSets(lb,kg));
assert(!comparableSets(lb,enc({loadType:'assistance'})));
assert(!comparableSets(lb,enc({measurement:'duration',valueUnit:'s'})));
assert(!comparableSets(lb,warm));
assert(!comparableSets(lb,enc({exerciseId:'another-exercise'})));
assert(comparableSets(assisted,zeroAssist)); // actual PR engine must use less-assistance semantics
const summary=summarizeCompletedSets([lb,assisted,zeroAssist,body,hold,carry,warm,drop,failure,timedLoad]);
assert.deepEqual(summary,{workingSets:7,externalReps:10,assistedReps:14,bodyweightReps:15,externalVolumeMgReps:453592370,durationMs:45500,distanceMm:12192});
assert.equal(summarizeCompletedSets([kg]).externalVolumeMgReps,summary.externalVolumeMgReps);
assert.equal(summarizeCompletedSets([]).workingSets,0);
assert.throws(()=>summarizeCompletedSets([lb,lb]));
const slot=encodePlanSlot({slotId:'carry-slot',exerciseId:'lib_carry',loadType:'external',measurement:'distance',workingSets:3,min:30,max:100,valueUnit:'ft'});
assert.equal(slot.min,9144);assert.equal(slot.max,30480);
assert.deepEqual(encodePlanSlot(projectPlanSlot(slot,'m')),slot);
assert.deepEqual(encodePlanSlot(projectPlanSlot(slot,'ft')),slot);
assert.throws(()=>encodePlanSlot({...projectPlanSlot(slot,'m'),load:60}));
assert.throws(()=>validatePlanSlot({...slot,max:1}));
assert.throws(()=>validatePlanSlot({...slot,version:2}));
const target=encodePlanSlot({slotId:'bench-slot',exerciseId:'lib_bench',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'});
assert.deepEqual(encodePlanSlot(projectPlanSlot(target,'ft')),target);
const timed=encodePlanSlot({slotId:'hold-slot',exerciseId:'lib_plank',loadType:'bodyweight',measurement:'duration',workingSets:3,min:30,max:45,valueUnit:'s'});
assert.equal(timed.min,30000);
assert.deepEqual(encodePlanSlot(projectPlanSlot(timed,'m')),timed);
// Personal increments stay outside the shared plan; existing draft codec
// maintains physical increment independently for each participant.
const routine={id:'personal',exercises:[{exerciseId:'lib_bench',increment:5,minReps:8,maxReps:12}]};
const privateCodec=encodeCanonicalLoad('routine',routine,{sourceUnit:'lb',provenance:'synthetic completion-time fixture'});
assert(Math.abs(projectCanonicalLoad(privateCodec,'kg').exercises[0].increment-2.267962)<0.000001);
assert.equal(routine.exercises[0].increment,5);
const allowed=['workingSets','externalVolumeMgReps','durationMs','distanceMm'];
const visible=selectSharedMetrics(summary,allowed);
assert(!('assistedReps' in visible));
const rows=[
 {ownerId:'A',workoutId:'w1',revision:1,metrics:visible},
 {ownerId:'A',workoutId:'w1',revision:1,metrics:{...visible}}, // duplicate delivery
 {ownerId:'B',workoutId:'w1',revision:1,metrics:selectSharedMetrics(summarizeCompletedSets([kg]),['externalVolumeMgReps','workingSets'])},
 {ownerId:'B',workoutId:'w2',revision:2,metrics:{workingSets:0}}
];
const group=aggregateSharedSummaries(rows);
assert.equal(group.workouts,3);assert.equal(group.contributors,2);
assert.deepEqual(group.metrics.externalVolumeMgReps,{value:907184740,workouts:2,contributors:2});
assert.deepEqual(group.metrics.workingSets,{value:8,workouts:3,contributors:2});
assert.deepEqual(group.metrics.durationMs,{value:45500,workouts:1,contributors:1});
assert.deepEqual(group.metrics.assistedReps,{value:null,workouts:0,contributors:0});
assert.deepEqual(aggregateSharedSummaries([]).metrics.workingSets,{value:null,workouts:0,contributors:0});
assert.throws(()=>aggregateSharedSummaries([...rows,{...rows[0],revision:2}]));
assert.throws(()=>aggregateSharedSummaries([...rows,{...rows[0],metrics:{workingSets:99}}]));
assert.throws(()=>aggregateSharedSummaries([{ownerId:'A',workoutId:'w',revision:1,metrics:{privateNotes:4}}]));
assert.throws(()=>selectSharedMetrics(summary,['bodyweight']));
assert.throws(()=>selectSharedMetrics(summary,['workingSets','workingSets']));
assert.throws(()=>aggregateSharedSummaries([{ownerId:'A',workoutId:'x',revision:1,metrics:{externalVolumeMgReps:Number.MAX_SAFE_INTEGER}},{ownerId:'B',workoutId:'x',revision:1,metrics:{externalVolumeMgReps:1}}]));
for(const patch of [
 {done:false},{loadUnit:'auto'},{loadUnit:'stone'},{load:-1},{load:'100'},{load:NaN},
 {load:Infinity},{load:1e10},{value:0},{value:1.5},{valueUnit:'s'},{measurement:'auto'},
 {measurement:'duration',value:0,valueUnit:'s'},{measurement:'distance',value:10,valueUnit:'yd'},
 {loadType:'bodyweight'},{loadType:'auto'},{setType:'auto'},{rir:3},{privateNotes:'secret'}
])assert.throws(()=>enc(patch));
assert.throws(()=>validateCompletedSet({...lb,version:2}));
assert.throws(()=>validateCompletedSet({...lb,durationMs:1000}));
assert.throws(()=>validateCompletedSet({...lb,loadMg:1.1}));
assert.throws(()=>validateCompletedSet({...body,loadMg:0}));
assert.throws(()=>projectCompletedSet(lb,{loadUnit:'unknown',distanceUnit:'m'}));
assert.throws(()=>encodeCompletedSet({...bodyInput,loadType:'bodyweight',measurement:'duration',value:0.0001,valueUnit:'s'}));
assert.deepEqual(lb,original);
console.log('CONNECTED_MEASUREMENT_PASS: canonical mixed units, independent targets, load/metric isolation, completed working-set summaries, consent, deduplication and fail-closed validation');
