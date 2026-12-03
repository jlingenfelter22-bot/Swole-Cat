import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const html=fs.readFileSync('/tmp/swole-cat-test.html','utf8');
const scrollCalls=[];
const dom=new JSDOM(html,{
  runScripts:'dangerously',
  url:'https://swole-cat.test/',
  pretendToBeVisual:true,
  beforeParse(window){
    window.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
    window.alert=()=>{};
    window.confirm=()=>true;
    window.scrollTo=arg=>scrollCalls.push(arg);
  }
});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const read=()=>JSON.parse(dom.window.localStorage.getItem('overload_v3'));

await wait(100);
const w=dom.window;
if(w.HTMLElement)w.HTMLElement.prototype.scrollIntoView=()=>{};

w.installRegressionFixturePlan();
let state=read();
const rid=state.routines[0].id;
const routineBefore=JSON.stringify(state.routines.find(r=>r.id===rid));
const sessionsBefore=JSON.stringify(state.sessions);

w.openRoutine(rid);
await wait(50);
state=read();
assert(state.activeWorkout,'fixture workout should start');
assert(state.activeWorkout.exercises.length>=4,'beta-flow regression needs a multi-exercise workout');
assert.equal(state.activeWorkout.focusExerciseIndex,0,'fresh workout should focus exercise one');
assert.equal(state.activeWorkout.focusSetIndex,0,'fresh workout should focus set one');

assert.equal(w.document.querySelector('#workout .workout-cancel-btn'),null,'destructive Cancel should not occupy the normal workout surface');
assert(w.document.querySelector('#workout .focus-session-strip'),'active workout should use the compact session strip');

function focusState(){
  return w.eval('({ei:state.activeWorkout.focusExerciseIndex,si:state.activeWorkout.focusSetIndex})');
}
function assertFocus(ei,si,label){
  const focus=focusState();
  assert.equal(focus.ei,ei,label+' exercise focus');
  assert.equal(focus.si,si,label+' set focus');
  assert.equal(w.document.querySelectorAll('#workout .focus-exercise-canvas').length,1,label+' should render one exercise canvas');
  assert.equal(w.document.querySelectorAll('#workout .focus-set-card').length,1,label+' should render one primary set card');
  const nav=w.document.querySelector('#workout .focus-exercise-nav');
  assert(nav,label+' should render exercise navigator');
  const ex=w.eval('state.activeWorkout.exercises')[ei];
  const name=w.exById(ex.exerciseId)?.name||'Exercise';
  assert(nav.textContent.toLowerCase().includes(name.toLowerCase()),label+' navigator should identify focused exercise');
  const setCard=w.document.querySelector('#workout .focus-set-card');
  assert.equal(Number(setCard?.dataset.setIndex),si,label+' primary card should match focused set');
  assert(w.document.querySelector('#workout .focus-set-rail'),label+' should retain compact access to all sets');
}

assertFocus(0,0,'initial');
assert.equal(w.document.getElementById('activeExerciseDock'),null,'retired scroll-era Now Training dock should not render');

// Set 1 -> Set 2 in the same physical Focus Mode canvas.
scrollCalls.length=0;
w.toggleSet(0,0);w.stopRestTimer();
await wait(60);
state=read();
assert.equal(state.activeWorkout.exercises[0].sets[0].done,true,'set one should log complete');
assertFocus(0,1,'after set one');
assert.equal(scrollCalls.length,0,'normal set advancement should not require scroll navigation');

// Finish the remaining sets of exercise one. The canvas should become exercise two.
for(;;){
  state=read();
  if(w.exerciseSetProgress(state.activeWorkout.exercises[0]).complete)break;
  const si=state.activeWorkout.focusSetIndex;
  w.toggleSet(0,si);w.stopRestTimer();
}
await wait(70);
state=read();
assert.equal(w.exerciseSetProgress(state.activeWorkout.exercises[0]).complete,true,'exercise one should complete');
assert.equal(state.activeWorkout.focusExerciseIndex,1,'completed exercise should advance to exercise two');
assertFocus(1,state.activeWorkout.focusSetIndex,'after exercise one');

// Manual Next defers, it does not skip.
const deferredIndex=state.activeWorkout.focusExerciseIndex;
const deferredName=w.exById(state.activeWorkout.exercises[deferredIndex].exerciseId)?.name||'Exercise';
w.deferFocusedExercise();
await wait(40);
state=read();
assert.notEqual(state.activeWorkout.focusExerciseIndex,deferredIndex,'Next Exercise should advance focus');
assert(state.activeWorkout.deferredExerciseIndexes.includes(deferredIndex),'unfinished exercise should become pending');
assert.equal(state.activeWorkout.exercises[deferredIndex].skipped,false,'defer must not mark exercise skipped');
assert(w.document.querySelector('#workout .focus-nav-row.pending'),'navigator should expose pending state');

// Jumping directly back removes Pending and restores the exact movement.
w.selectWorkoutExercise(deferredIndex);
await wait(40);
state=read();
assert.equal(state.activeWorkout.focusExerciseIndex,deferredIndex,'navigator jump should restore deferred exercise');
assert(!state.activeWorkout.deferredExerciseIndexes.includes(deferredIndex),'restored exercise should leave pending list');
assert(w.document.querySelector('#workout .focus-exercise-actions'),'focused exercise should expose gym-first actions');
const visibleActions=[...w.document.querySelectorAll('#workout .focus-exercise-actions button')].map(b=>b.textContent.trim());
assert(visibleActions.some(x=>/Substitute/i.test(x)),'Substitute should stay directly visible');
assert(visibleActions.some(x=>/More/i.test(x)),'More should stay directly visible');
assert(!visibleActions.some(x=>/Next Exercise/i.test(x)),'redundant Next Exercise should not occupy the normal workout surface');
assert(w.document.querySelector('#workout .focus-nav-add'),'exercise switcher should own Add Exercise');
assert(w.document.querySelector('#workout .focus-set-add'),'set rail should own Add Set');

state=read();
assert.equal(JSON.stringify(state.sessions),sessionsBefore,'Focus Mode navigation must not mutate completed history');
assert.equal(JSON.stringify(state.routines.find(r=>r.id===rid)),routineBefore,'Focus Mode navigation must not rewrite saved routine');
assert(state.activeWorkout,'workout should remain active throughout navigation');

console.log('Swole Cat live workout flow PASS: compact session chrome, automatic exercise advance, switcher navigation, set rail actions, pending/defer integrity, and history integrity');

 // Simulate a normal app background / reopen with only persisted data.
 const ei=state.activeWorkout.focusExerciseIndex,si=state.activeWorkout.focusSetIndex;
 w.updateSet(ei,si,'reps','11');
 w.updateNotes(ei,'Offline recovery fixture');
 w.dispatchEvent(new w.Event('pagehide'));
 const persisted=w.localStorage.getItem('overload_v3');
 const persistedState=JSON.parse(persisted);
 assert.equal(persistedState.activeWorkout.exercises[ei].sets[si].reps,11,'pagehide must flush pending set entry');
 assert.equal(persistedState.activeWorkout.exercises[ei].notes,'Offline recovery fixture');
 const reopened=new JSDOM(html,{
  runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,
  beforeParse(win){
   win.localStorage.setItem('overload_v3',persisted);
   win.fetch=()=>Promise.reject(Error('Synthetic offline workout'));
   win.alert=()=>{};win.confirm=()=>true;win.scrollTo=()=>{};
  }
 });
 try{
  await wait(150);
  const v=reopened.window;
  v.HTMLElement.prototype.scrollIntoView=()=>{};
  const readBack=()=>JSON.parse(v.localStorage.getItem('overload_v3'));
  const recovered=v.eval('state.activeWorkout');
  assert.equal(recovered.id,persistedState.activeWorkout.id);
  assert.equal(recovered.exercises[ei].sets[si].reps,11);
  assert.equal(recovered.exercises[ei].notes,'Offline recovery fixture');
  assert.equal(recovered.exercises[0].sets[0].done,true,'completed set survives restart');
  // Attribute the workout to the fixture program to exercise rotation rollback.
  v.eval('state.activeWorkout.programId=state.programs[0].id;saveActiveWorkout()');
  v.moveWorkoutExercise(0,1);
  const before=readBack(),id=before.activeWorkout.id;
  const savedCount=before.sessions.length,programId=before.activeWorkout.programId;
  const programBefore=before.programs.find(p=>p.id===programId).nextIndex;
  const routineBeforeFailure=JSON.stringify(before.routines);
  const storage=v.SwoleCatRuntime.getService('storage'),write=storage.setItem;
  let attempted=0;
  storage.setItem=function(key,value){
   if(key==='overload_v3'){attempted++;throw new Error('Synthetic quota failure');}
   return write.call(this,key,value);
  };
  try{
   for(const updateRoutine of [false,true]){
    v.finalizeWorkout(updateRoutine);
    assert.equal(v.eval('state.activeWorkout.id'),id,'failed save must leave workout active');
    assert.equal(v.eval('state.sessions.length'),savedCount,'failed save must not add a phantom session');
    assert.equal(v.eval('JSON.stringify(state.routines)'),routineBeforeFailure,'failed save must not change routine');
    assert.equal(v.eval('state.programs.find(p=>p.id===state.activeWorkout.programId).nextIndex'),programBefore,'failed save must not advance rotation');
    assert.equal(readBack().activeWorkout.id,id,'persisted draft must survive failure');
    assert.match(v.document.getElementById('modalBody').textContent,/Local storage could not save this workout/);
   }
   assert(attempted>=2,'test must actually simulate persistence failure');
  }finally{storage.setItem=write;}
  v.finalizeWorkout(true);
  v.finalizeWorkout(true);
  const after=readBack();
  assert.equal(after.activeWorkout,null,'successful retry must clear active draft');
  assert.equal(after.sessions.length,savedCount+1);
  assert.equal(after.sessions.filter(s=>s.id===id).length,1,'duplicate completion must not save twice');
  assert.equal(after.sessions.find(s=>s.id===id).exercises.find(e=>e.notes==='Offline recovery fixture').sets[si].reps,11,'completion must retain recovered set data');
  assert.equal(after.routines.find(r=>r.id===before.activeWorkout.routineId).exercises[0].exerciseId,before.activeWorkout.exercises[0].exerciseId,'approved routine update must persist with session');
  const programAfter=after.programs.find(p=>p.id===programId);
  assert.equal(programAfter.nextIndex,(programAfter.routineIds.indexOf(before.activeWorkout.routineId)+1)%programAfter.routineIds.length);
  console.log('V095_WORKOUT_RECOVERY_PASS: pagehide flush, offline restart, storage failure rollback, retry and duplicate completion');
 }finally{reopened.window.close();}


 // Delayed first-weight autofill must not target another movement after reordering.
 // Use deliberately different, eligible synthetic weights to expose an index mixup.
 w.eval(`for(const [i,e] of state.activeWorkout.exercises.slice(0,2).entries()){
  e.firstWeightAutofillDone=false;
  e.sets.forEach((s,j)=>{s.done=false;s.type='working';s.weight=j===0?40+i*30:0;});
 }`);
 w.scheduleFirstExerciseWeightAutofill(0,0,40);
 w.moveWorkoutExercise(0,1);
 const replacementBefore=w.eval('JSON.stringify(state.activeWorkout.exercises[0])');
 await wait(110);
 assert.equal(w.eval('JSON.stringify(state.activeWorkout.exercises[0])'),replacementBefore,'delayed autofill must not modify replacement movement');
 assert.equal(w.eval('state.activeWorkout.exercises[0].sets[1].weight'),0);
 // Normal rapid input and explicit completion remain durable.
 const target=w.eval('state.activeWorkout.exercises[0].sets[0]');
 for(let reps=7;reps<=13;reps++)w.updateSet(0,0,'reps',String(reps));
 w.toggleSet(0,0);w.stopRestTimer();
 assert.equal(read().activeWorkout.exercises[0].sets[0].reps,13);
 assert.equal(read().activeWorkout.exercises[0].sets[0].done,true);
 // Cancelled edit must not leak a change; committed edit must survive storage.
 assert(w.beginWorkoutSetEdit(0,0));
 w.updateSet(0,0,'reps','14');w.cancelWorkoutSetEdit();
 assert.equal(read().activeWorkout.exercises[0].sets[0].reps,13);
 assert(w.beginWorkoutSetEdit(0,0));
 w.updateSet(0,0,'reps','15');w.commitWorkoutSetEdit();
 assert.equal(read().activeWorkout.exercises[0].sets[0].reps,15);
 // Standalone structure-save and cancel failure must not report success.
 const beforeFailure=read(),draftId=beforeFailure.activeWorkout.id;
 const storage=w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
 let failures=0;
 storage.setItem=function(key,value){
  if(key==='overload_v3'){failures++;throw Error('Synthetic storage unavailable');}
  return write.call(this,key,value);
 };
 try{
  assert.equal(w.syncActiveWorkoutStructureToRoutine(),false);
  assert.equal(w.eval('JSON.stringify(state.routines)'),JSON.stringify(beforeFailure.routines));
  assert.equal(w.eval('state.activeWorkout.structureDirty'),beforeFailure.activeWorkout.structureDirty);
  w.cancelWorkout();w.runConfirmedAction();
  assert.equal(w.eval('state.activeWorkout.id'),draftId);
  assert.equal(read().activeWorkout.id,draftId);
  assert.match(w.document.getElementById('modalBody').textContent,/Local storage could not save this cancellation/);
  assert(failures>=2);
 }finally{storage.setItem=write;}
 assert(w.syncActiveWorkoutStructureToRoutine(),'explicit retry must save updated structure');
 assert.equal(read().activeWorkout.structureDirty,false);
 w.cancelWorkout();w.runConfirmedAction();
 assert.equal(read().activeWorkout,null);
 assert.equal(JSON.stringify(read().sessions),sessionsBefore,'cancel must preserve completed history');
 // Late input after closing the workout should be a harmless no-op.
 assert.doesNotThrow(()=>w.updateSet(0,0,'reps','99'));
 assert.doesNotThrow(()=>w.toggleSet(0,0));
 assert.equal(read().activeWorkout,null);
 console.log('V095_WORKOUT_INTERRUPTION_PASS: delayed autofill isolation, rapid input, completed-set edits, routine and cancellation rollback, stale callbacks');

dom.window.close();
