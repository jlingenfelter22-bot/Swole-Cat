import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {encodePlanSlot,validatePlanSlot} from '../src/connected/measurement.mjs';
const app=fs.readFileSync('www/app.js','utf8'),bridge=fs.readFileSync('dev/connected/core-local-proof.js','utf8');
assert(!app.includes('function launchGuest('));
const html=fs.readFileSync('www/index.html','utf8').replace('<script src="./app.js"></script>',()=>'<script>'+[app,fs.readFileSync('scripts/test-runtime-fixture.js','utf8'),bridge].join('\n').replace(/<\/script/gi,'<\\/script')+'</script>');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const open=raw=>new JSDOM(html,{runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,beforeParse(w){
 w.localStorage.setItem('overload_v3',raw||JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
 w.fetch=()=>Promise.reject(Error('Offline fixture'));w.confirm=()=>true;w.alert=()=>{};w.scrollTo=()=>{};
}});
const read=w=>JSON.parse(w.localStorage.getItem('overload_v3'));
const plain=x=>JSON.parse(JSON.stringify(x));
function install(w,ownerId,generation){w.HTMLElement.prototype.scrollIntoView=()=>{};w.context={ownerId,generation};w.validateSlot=x=>validatePlanSlot(plain(x));w.eval('window.bridge=installConnectedLocalProof(()=>window.context,window.validateSlot)');}
const dom=open(),other=open();let reopened;
try{
 await wait(100);const w=dom.window,u=other.window;
 for(const v of [w,u])v.installRegressionFixturePlan();
 install(w,'B','b1');install(u,'C','c1');
 const bench=w.eval('allExercises().find(e=>e.name==="Barbell Bench Press").id');
 const timed=w.eval('allExercises().find(e=>exerciseMeasurementType(e.id)==="duration"&&exerciseLoadType(e.id)==="bodyweight").id');
 const plan=[encodePlanSlot({slotId:'bench-one',exerciseId:bench,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'}),
 encodePlanSlot({slotId:'bench-two',exerciseId:bench,loadType:'external',measurement:'reps',workingSets:2,min:6,max:10,valueUnit:'reps'}),
 encodePlanSlot({slotId:'hold',exerciseId:timed,loadType:'bodyweight',measurement:'duration',workingSets:2,min:20,max:30,valueUnit:'s'})];
 function seed(v,weight){
  v.seed={id:'previous-'+v.context.ownerId,routineName:'Personal',status:'finished',date:'2026-12-01T12:00:00Z',exercises:[{exerciseId:bench,config:{measurementType:'reps',loadType:'external'},sets:Array.from({length:3},()=>({weight,reps:8,done:true,type:'working',rir:2}))}]};
  v.eval('state.sessions=[window.seed];save()');
 }
 seed(w,65);seed(u,145);
 const handoff=(v)=>({context:plain(v.context),snapshot:{sessionId:'session-1',revision:2,planRevision:1,status:'active',slots:plan,viewer:{ownerId:v.context.ownerId,participantId:'member-'+v.context.ownerId,workoutId:'remote-'+v.context.ownerId,role:'participant',status:'active',authorityRevision:2}}});
 const initial=read(w),h=handoff(w),api=w.bridge,t=w.context;
 const corrupt=structuredClone(h);corrupt.snapshot.slots[0].loadMg=145;
 assert.throws(()=>api.launchGuest(t,corrupt),/Unknown field/);
 const foreign=structuredClone(h);foreign.snapshot.viewer.ownerId='C';assert.throws(()=>api.launchGuest(t,foreign),/Invalid guest handoff/);
 const storage=w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
 storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return write.call(this,k,v)};
 try{assert.throws(()=>api.launchGuest(t,h),/Local save failed/)}finally{storage.setItem=write}
 assert.equal(w.eval('state.activeWorkout'),null);assert.equal(read(w).activeWorkout,null);
 const result=api.launchGuest(t,h),a=read(w).activeWorkout;
 const b=u.bridge.launchGuest(u.context,handoff(u)),otherWorkout=read(u).activeWorkout;
 assert.equal(a.exercises[0].sets[0].weight,65);assert.equal(otherWorkout.exercises[0].sets[0].weight,145);
 assert.equal(a.exercises[0].sets.every(s=>!s.done),true);
 assert.equal(a.exercises[2].config.minDurationSeconds,20);
 assert.notEqual(a.exercises[0].connectedOccurrence.id,a.exercises[1].connectedOccurrence.id);
 assert.notEqual(result.workoutId,b.workoutId);
 assert.equal(a.programId,null);assert.equal(a.routineId,null);
 assert.deepEqual(read(w).routines,initial.routines);assert.deepEqual(read(w).programs,initial.programs);assert.deepEqual(read(w).sessions,initial.sessions);
 assert.equal(api.launchGuest(t,h).workoutId,result.workoutId);
 const different=structuredClone(h);different.snapshot.sessionId='other-session';assert.throws(()=>api.launchGuest(t,different),/Existing active workout/);
 w.context={ownerId:'B',generation:'b2'};assert.throws(()=>api.launchGuest(t,h),/Stale identity/);
 console.log('CONNECTED_GUEST_PERSONAL_PROGRESSION_PASS');
 // Actual hold clock remains the same object during idempotent launch.
 const fresh=handoff(w);
 w.selectWorkoutSet(2,0);
 w.toggleWorkoutHoldTimer(2,0);
 w.eval('window.holdRef=workoutHoldClock');
 assert(w.holdRef);
 assert.equal(api.launchGuest(w.context,fresh).workoutId,result.workoutId);
 assert(w.eval('workoutHoldClock===holdRef&&workoutHoldClock.set===state.activeWorkout.exercises[2].sets[0]'));
 w.stopWorkoutHoldTimer(false);
 w.toggleSet(0,0);w.stopRestTimer();assert(w.beginWorkoutSetEdit(0,0));
 w.eval('window.editRef=workoutSetEditSession;workoutSetEditSession.draft.reps=13');
 assert.equal(api.launchGuest(w.context,fresh).workoutId,result.workoutId);
 assert(w.eval('workoutSetEditSession===editRef&&workoutSetEditSession.draft.reps===13'));
 w.cancelWorkoutSetEdit();
 w.dispatchEvent(new w.Event('pagehide'));
 const raw=w.localStorage.getItem('overload_v3');
 reopened=open(raw);await wait(100);const v=reopened.window;install(v,'B','b3');
 const resumed=v.bridge.launchGuest(v.context,handoff(v));assert.equal(resumed.workoutId,result.workoutId);
 const baseline=read(v),programBefore=plain(v.eval('state.programs'));
 v.finalizeWorkout(false);v.finalizeWorkout(false);
 const final=read(v);
 assert.equal(final.sessions.filter(s=>s.id===result.workoutId).length,1);
 assert.equal(final.activeWorkout,null);
 assert.equal(final.sessions.find(s=>s.id===result.workoutId).connectedLocalProof.association.remoteWorkoutId,'remote-B');
 assert.deepEqual(final.programs,programBefore);
 assert.throws(()=>v.bridge.launchGuest(v.context,handoff(v)),/already completed/);
 // Exercise actual export/import and record projection on a completed
 // associated workout. Keep original personal data and local association.
 const clean=v.eval('JSON.stringify(createBackupEnvelope(undefined,false))');
 assert(!clean.includes('connectedLocalProof')&&!clean.includes('connectedOccurrence'));
 const exported=JSON.parse(clean).state;
 assert.equal(exported.sessions.filter(s=>s.id===result.workoutId).length,1);
 assert.deepEqual(exported.sessions.find(s=>s.id===result.workoutId).exercises,final.sessions.find(s=>s.id===result.workoutId).exercises.map(e=>{const {connectedOccurrence,...rest}=e;return rest}));
 const projected=JSON.parse(v.eval('JSON.stringify([...syncProjectState().values()])'));
 assert(!JSON.stringify(projected).includes('connectedLocalProof'));
 assert(projected.some(r=>r.type==='session'&&r.id===result.workoutId));
 v.contaminated=JSON.stringify({format:v.eval('BACKUP_FORMAT'),formatVersion:1,state:final});
 const imported=JSON.parse(v.eval('JSON.stringify(parseBackupText(window.contaminated))'));
 assert(!JSON.stringify(imported).includes('connectedLocalProof'));
 assert.equal(imported.sessions.filter(s=>s.id===result.workoutId).length,1);
 v.remoteFixture={type:'session',id:result.workoutId,payload:final.sessions.find(s=>s.id===result.workoutId)};
 assert.throws(()=>v.eval('syncApplyRemoteToState(window.remoteFixture)'),/Unexpected Connected metadata/);
 assert.equal(read(v).sessions.find(s=>s.id===result.workoutId).connectedLocalProof.association.remoteWorkoutId,'remote-B');
 console.log('CONNECTED_PRIVATE_PROJECTION_PASS');
 console.log('CONNECTED_GUEST_RECOVERY_PASS');
 // Actual in-place substitution must allocate new occurrence identity.
 const old=u.eval('state.activeWorkout.exercises[1].connectedOccurrence.id');
 const replacement=u.eval('allExercises().find(e=>e.id!==state.activeWorkout.exercises[1].exerciseId&&exerciseMeasurementType(e.id)==="reps"&&exerciseLoadType(e.id)==="external").id');
 u.swapWorkoutExercise(1,replacement,false,true);
 assert.notEqual(u.eval('state.activeWorkout.exercises[1].connectedOccurrence.id'),old);
 assert.equal(u.bridge.inspect(u.context).association.needsReconcile,true);
 assert.throws(()=>u.bridge.launchGuest(u.context,handoff(u)),/Existing active workout/);
 console.log('CONNECTED_GUEST_CORE_PASS');
}finally{reopened?.window.close();dom.window.close();other.window.close()}
