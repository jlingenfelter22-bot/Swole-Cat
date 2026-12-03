import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {coachSelectionReferenceSource} from './fixtures/coach-selection-reference.mjs';
const dom=new JSDOM(fs.readFileSync('/tmp/swole-cat-test.html','utf8'),{
 runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,
 beforeParse(w){w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));w.fetch=()=>Promise.reject(Error('Synthetic offline'));w.alert=()=>{};w.confirm=()=>true;w.scrollTo=()=>{};}
});
try{
 await new Promise(resolve=>setTimeout(resolve,180));
 const w=dom.window,now=Date.now();
 w.Date.now=()=>now;
 w.eval(coachSelectionReferenceSource);
 const fixture=w.installRegressionFixturePlan();
 w.startProgramWorkout(fixture.program.id);
 const history=Array.from({length:300},(_,i)=>({id:'coach-'+i,date:new Date(now-(i+1)*86400000).toISOString(),
 programPhase:i%12===0?'deload':'normal',exercises:['lib_0','lib_8','lib_16','lib_32','lib_41'].map((id,j)=>({exerciseId:id,sets:Array.from({length:3},()=>({weight:70+j*10+i%7,reps:8,rir:2,done:true,type:'working'}))}))}));
 w.eval('state.sessions='+JSON.stringify(history)+';state.activeWorkout=null;save()');
 const base=w.coachCandidateBaseScore;
 const ids=rows=>Array.from(rows,x=>x.id);
 let calls=0;
 w.coachCandidateBaseScore=function(...args){calls++;return base.apply(this,args)};
 function compare(req,count){
  calls=0;const expected=ids(w.coachSelectExercisesReference(req,count)),oldCalls=calls;
  calls=0;const actual=ids(w.coachSelectExercises(req,count)),newCalls=calls;
  assert.deepEqual(actual,expected,'optimized ordered selection must match pre-optimization loop');
  assert(newCalls<=oldCalls,'memoization cannot increase base-score calls');
  assert(newCalls<=w.visibleExercises().length,'each candidate base score is computed at most once');
  return {actual,oldCalls,newCalls};
 }
 const cases=[
 ['60 minute full body muscle growth at the gym','hypertrophy'],
 ['45 minute push workout at the gym','hypertrophy'],
 ['45 minute pull workout with dumbbells only','hypertrophy'],
 ['30 minute legs bodyweight only','general'],
 ['60 minute advanced strength back workout','strength'],
 ['45 minute shoulders and arms workout','hypertrophy'],
 ['30 minute chest workout with dumbbells','general']
 ];
 let referenceCalls=0,optimizedCalls=0;
 for(const [prompt,goal] of cases){
  const req=w.coachParsePrompt(prompt,goal);
  req.referenceDate=new Date(now).toISOString();
  const result=compare(req,6);
  assert(result.actual.length>0,prompt+' must remain feasible');
  referenceCalls+=result.oldCalls;optimizedCalls+=result.newCalls;
 }
 const req=w.coachParsePrompt('60 minute full body workout at the gym','hypertrophy');
 req.referenceDate=new Date(now).toISOString();
 const initial=compare(req,7);
 const excluded=initial.actual[0];
 req.excludedExerciseIds=[excluded];
 const revised=compare(req,7);
 assert(!revised.actual.includes(excluded),'new request constraints must not reuse previous candidate score');
 w.eval('state.exercisePreferences['+JSON.stringify(revised.actual[0])+']="hide";save()');
 const hidden=compare(req,7);
 assert(!hidden.actual.includes(revised.actual[0]),'changed exercise preferences must take effect');
 w.eval('state.sessions=[];save()');
 compare(req,7);
 assert(optimizedCalls<referenceCalls,'representative prompts must reduce base scoring work');
 console.log('V095_COACH_SELECTION_PASS '+JSON.stringify({cases:cases.length,referenceCalls,optimizedCalls}));
}finally{dom.window.close();}
