import assert from 'node:assert/strict';
import {
 CANONICAL_LOAD_FORMAT,loadToMilligrams,milligramsToLoad,encodeCanonicalLoad,projectCanonicalLoad,
 encodeLegacyBackup,projectLegacyBackup
} from '../src/measurement/canonical-load.mjs';

const provenance='synthetic known single-unit fixture';
const lb={sourceUnit:'lb',provenance},kg={sourceUnit:'kg',provenance};
const near=(a,b,epsilon=0.000002)=>assert(Math.abs(a-b)<=epsilon,`${a} != ${b}`);
const clone=x=>structuredClone(x);
const routine={id:'r1',name:'Test',exercises:[
 {exerciseId:'barbell',increment:5,sets:3,minReps:8,maxReps:12,resetPercent:7.5,restSeconds:120,setStructure:{backoffPercent:90}},
 {exerciseId:'assist',increment:0,loadType:'assistance',minDurationSeconds:20,maxDistanceMeters:30}
]};
const session={id:'s1',routineId:'r1',date:'2026-10-10T10:00:00.000Z',exercises:[
 {exerciseId:'barbell',config:{increment:5},sets:[{weight:100,reps:10,rir:2,done:true},{weight:80,reps:8,rir:0,done:true}]},
 {exerciseId:'assist',config:{loadType:'assistance',increment:5},sets:[{weight:60,reps:10,done:true},{weight:0,reps:8,done:true}]},
 {exerciseId:'carry',config:{measurementType:'distance'},sets:[{weight:40,distanceMeters:12.192,done:true}]},
 {exerciseId:'hold',sets:[{weight:0,durationSeconds:35,done:true},{reps:0,done:false}]}
]};
const active={id:'active',exercises:[{exerciseId:'barbell',config:{increment:2.5},targetOverride:{weight:95,reps:6},sets:[{weight:95,reps:6,done:false}]}]};
const state={schemaVersion:1,profile:{name:'Synthetic',unit:'lb'},settings:{defaultIncrement:5,defaultSets:3},
 routines:[routine],sessions:[session],bodyweight:[{id:'bw1',value:150,date:'2026-10-10'}],activeWorkout:active,
 programs:[{id:'p1',routineIds:['r1'],deload:{enabled:true,intervalWeeks:4}}],
 customExercises:[],favorites:['barbell'],exercisePreferences:{barbell:'prefer'},ui:{onboardingDone:true},meta:{lastBackupAt:null}};
const original=clone(state);
assert.equal(loadToMilligrams(100,'lb'),45359237);
assert.equal(loadToMilligrams(45.359237,'kg'),45359237);
assert.equal(loadToMilligrams(0,'lb'),0);
for(const bad of [-1,NaN,Infinity,'100',null,Number.MAX_VALUE])assert.throws(()=>loadToMilligrams(bad,'lb'));
for(const bad of [-1,1.5,Infinity,Number.MAX_SAFE_INTEGER+1,'1'])assert.throws(()=>milligramsToLoad(bad,'kg'));
assert.throws(()=>loadToMilligrams(1,'unknown'));
const canonical=encodeCanonicalLoad('workspace',state,lb);
assert.deepEqual(state,original,'codec never modifies input');
assert.equal(canonical.loadUnit,'mg');
assert.equal(canonical.payload.profile.unit,undefined);
assert.equal(canonical.payload.sessions[0].exercises[0].sets[0].weight,45359237);
assert.equal(canonical.payload.sessions[0].exercises[1].sets[1].weight,0);
assert.equal(canonical.payload.routines[0].exercises[1].increment,0);
assert.equal(Object.hasOwn(canonical.payload.sessions[0].exercises[3].sets[1],'weight'),false);
const serialized=JSON.stringify(canonical);
const imperial=projectCanonicalLoad(canonical,'lb'),metric=projectCanonicalLoad(canonical,'kg');
near(imperial.sessions[0].exercises[0].sets[0].weight,100);
near(metric.sessions[0].exercises[0].sets[0].weight,45.359237);
near(metric.bodyweight[0].value,68.0388555);
near(metric.activeWorkout.exercises[0].targetOverride.weight,43.09127515);
assert.equal(metric.sessions[0].exercises[0].sets[0].reps,10);
assert.equal(metric.sessions[0].exercises[0].sets[1].rir,0);
assert.equal(metric.sessions[0].exercises[2].sets[0].distanceMeters,12.192);
assert.equal(metric.sessions[0].exercises[3].sets[0].durationSeconds,35);
assert.equal(metric.routines[0].exercises[0].setStructure.backoffPercent,90);
assert.deepEqual(metric.programs,original.programs);
assert.deepEqual(metric.favorites,original.favorites);
for(let i=0;i<100;i++){
 const view=projectCanonicalLoad(canonical,i%2?'lb':'kg');
 assert.equal(view.profile.unit,i%2?'lb':'kg');
}
assert.equal(JSON.stringify(canonical),serialized,'switching displays does not alter canonical records');
assert.deepEqual(encodeCanonicalLoad('workspace',state,lb),canonical,'encoding is deterministic');
assert.throws(()=>encodeCanonicalLoad('workspace',state,kg),/disagree/);
assert.throws(()=>encodeCanonicalLoad('workspace',state,{sourceUnit:'lb'}),/provenance/);
assert.throws(()=>encodeCanonicalLoad('workspace',{...state,profile:{name:'Unknown'}},lb),/disagree/);
assert.throws(()=>encodeCanonicalLoad('workspace',{...state,schemaVersion:2},lb),/schema/);
assert.throws(()=>encodeCanonicalLoad('routine',canonical,lb),/Already canonical/);
assert.throws(()=>projectCanonicalLoad({...canonical,version:99},'lb'),/Unsupported/);
assert.throws(()=>projectCanonicalLoad({...canonical,payload:{...canonical.payload,profile:{unit:'lb'}}},'kg'),/Unexpected legacy unit/);
const broken=clone(state);broken.sessions[0].exercises[0].sets[0].weight=NaN;
assert.throws(()=>encodeCanonicalLoad('workspace',broken,lb),/sessions.*weight/);
assert(Number.isNaN(broken.sessions[0].exercises[0].sets[0].weight),'failed conversion is nonmutating');

const backup={format:'swole-cat-backup',formatVersion:1,schemaVersion:1,exportedAt:'2026-10-11',state};
const encodedBackup=encodeLegacyBackup(backup,lb);
const restored=projectLegacyBackup(encodedBackup,'kg');
assert.equal(restored.format,backup.format);
assert.equal(restored.exportedAt,backup.exportedAt);
near(restored.state.sessions[0].exercises[0].sets[0].weight,45.359237);
assert.throws(()=>encodeLegacyBackup({...backup,formatVersion:2},lb));
const share={format:'swole-cat-share',version:1,kind:'program',unit:'lb',program:{routineKeys:['a','a','b']},routines:[{...routine,shareKey:'a'},{...routine,shareKey:'b'}],customExercises:[]};
const shared=projectCanonicalLoad(encodeCanonicalLoad('share',share,lb),'kg');
near(shared.routines[0].exercises[0].increment,2.267962);
assert.deepEqual(shared.program,share.program);
assert.equal(shared.routines[1].exercises[1].increment,0);
const single={...share,kind:'routine',routine};delete single.routines;delete single.program;
near(projectCanonicalLoad(encodeCanonicalLoad('share',single,lb),'kg').routine.exercises[0].increment,2.267962);
assert.throws(()=>encodeCanonicalLoad('share',{...share,unit:'mg'},lb));
assert.throws(()=>encodeCanonicalLoad('share',{...share,version:2},lb));

// Independently encoded records simulate the physical measurement boundary,
// NOT the production sync protocol or a server-side compatibility guarantee.
const records=[
 ['routine',routine],['session',session],['settings',state.settings],['bodyweight',{entries:state.bodyweight}],['active_workout',active]
];
for(const [kind,data] of records){
 const encoded=encodeCanonicalLoad(kind,data,lb);
 assert.equal(encoded.format,CANONICAL_LOAD_FORMAT);
 const kgView=projectCanonicalLoad(encoded,'kg');
 const reencoded=encodeCanonicalLoad(kind,kgView,kg);
 assert.deepEqual(reencoded.payload,encoded.payload,'physical load parity for '+kind);
}
const phoneRecord=encodeCanonicalLoad('session',{...session,id:'phone'},lb);
const webRecord=encodeCanonicalLoad('session',{...session,id:'web',exercises:[{exerciseId:'barbell',sets:[{weight:45.359237,reps:10,done:true}]}]},kg);
assert.equal(phoneRecord.payload.exercises[0].sets[0].weight,webRecord.payload.exercises[0].sets[0].weight);
// Large synthetic history: full conversion remains nonmutating and repeatable.
const large={...state,sessions:Array.from({length:5000},(_,i)=>({...session,id:'synthetic-'+i}))};
const largeEncoded=encodeCanonicalLoad('workspace',large,lb);
assert.equal(largeEncoded.payload.sessions.length,5000);
assert.equal(largeEncoded.payload.sessions.at(-1).id,'synthetic-4999');
assert.equal(large.sessions.at(-1).exercises[0].sets[0].weight,100);
assert.equal(projectCanonicalLoad(largeEncoded,'lb').sessions.length,5000);
console.log('V095_CANONICAL_LOAD_PASS: exact physical units, nonmutating projections, record/backup/share compatibility, invalid provenance and 5000 synthetic sessions');
