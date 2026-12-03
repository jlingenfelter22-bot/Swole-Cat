import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const dom=new JSDOM(fs.readFileSync('/tmp/swole-cat-test.html','utf8'),{
 runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,
 beforeParse(w){w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));w.fetch=()=>Promise.reject(Error('Synthetic offline'));w.alert=()=>{};w.confirm=()=>true;w.scrollTo=()=>{};}
});
try{
 await new Promise(resolve=>setTimeout(resolve,180));
 const w=dom.window;
 const date=i=>new Date(Date.now()-i*86400000).toISOString();
 const set=(weight,reps,extra={})=>({done:true,type:'working',weight,reps,pr:'',...extra});
 const e=(id,sets,config={})=>({exerciseId:id,sets,config});
 const session=(id,i,exercises,phase='normal')=>({id,date:date(i),routineName:'Synthetic',programPhase:phase,exercises});
 const rows=[
  session('old',5,[e('lib_0',[set(100,8),set(100,10),set(90,15)]),e('lib_32',[set(70,10)],{loadType:'assistance'}),e('lib_307',[set(0,0,{durationSeconds:30})],{measurementType:'duration'})]),
  session('mixed',4,[e('lib_32',[set(0,20)],{loadType:'external'}),e('lib_307',[set(100,20)],{measurementType:'reps',loadType:'external'})]),
  session('new',2,[e('lib_0',[set(105,8,{pr:'Load PR'}),set(105,9,{pr:'Load PR'}),set(500,10,{type:'warmup'})]),e('lib_32',[set(60,8),set(60,12)],{loadType:'assistance'}),e('lib_307',[set(0,0,{durationSeconds:45})],{measurementType:'duration'})]),
  session('deload',1,[e('lib_0',[set(80,8)])],'deload')
 ];
 w.eval('state.sessions='+JSON.stringify(rows)+';state.activeWorkout=null');
 const records=w.lifetimeExerciseRecords();
 const record=id=>w.lifetimeExerciseRecords().find(r=>r.id===id);
 assert.equal(record('lib_0').bestWeight,105);
 assert.equal(record('lib_0').bestWeightReps,9);
 assert.equal(record('lib_0').bestReps,15);
 assert.equal(record('lib_0').bestE1,Math.max(w.estimated1RM(100,10),w.estimated1RM(90,15),w.estimated1RM(105,9)));
 assert.equal(record('lib_32').bestAssistance,60);
 assert.equal(record('lib_32').bestAssistanceReps,12);
 assert.equal(record('lib_32').sessions,2);
 assert.equal(record('lib_307').bestMetric,45);
 assert.equal(record('lib_307').sessions,2);
 assert.equal(w.lifetimeExerciseRecords(),records);
 const metrics=w.exerciseMetrics('lib_0');
 assert.equal(w.exerciseMetrics('lib_0'),metrics);
 assert.equal(metrics.history.length,2,'normal strength metrics exclude deload');
 assert.equal(w.recentPREvents(6).length,1,'duplicate PR labels deduplicate');
 assert.equal(w.recentPREvents(1)[0].sessionId,'new');
 const cached=w.lifetimeExerciseRecords();
 w.eval('state.sessions=state.sessions.map(s=>s.id==="new"?{...s,exercises:s.exercises.map((e,i)=>i===0?{...e,sets:e.sets.map((v,j)=>j===1?{...v,weight:115}:v)}:e)}:s)');
 assert.notEqual(w.lifetimeExerciseRecords(),cached);
 assert.equal(record('lib_0').bestWeight,115);
 assert.notEqual(w.exerciseMetrics('lib_0'),metrics);
 assert.equal(w.exerciseMetrics('lib_0').bestWeight,115);
 const prior=w.lifetimeExerciseRecords();
 w.eval('state.customExercises=state.customExercises.slice()');
 assert.notEqual(w.lifetimeExerciseRecords(),prior);
 w.eval('state.sessions=[]');
 assert.equal(w.lifetimeExerciseRecords().length,0);
 assert.equal(w.exerciseMetrics('lib_0').history.length,0);
 w.eval('state.sessions='+JSON.stringify(rows));
 // Dashboard coverage calculations reuse per-session scores within a single render.
 const original=w.sessionMuscleScores,seen=new Map();
 w.sessionMuscleScores=function(s){seen.set(s,(seen.get(s)||0)+1);return original(s)};
 try{w.renderAnalytics();assert(seen.size>0);assert([...seen.values()].every(n=>n===1));}
 finally{w.sessionMuscleScores=original;}
 assert.doesNotMatch(w.document.getElementById('analyticsArea').textContent,/Progress could not display/);
 // On a warm records modal query, no historical set aggregation is performed.
 const cachedRecords=w.lifetimeExerciseRecords();
 const metricFn=w.exerciseMetricValue;
 let calls=0;
 w.exerciseMetricValue=function(...args){calls++;return metricFn.apply(this,args)};
 try{
  for(let i=0;i<20;i++)assert.equal(w.lifetimeExerciseRecords(),cachedRecords);
  assert.equal(calls,0);
 }finally{w.exerciseMetricValue=metricFn;}
 const beforeRebuild=w.lifetimeExerciseRecords();
 w.rebuildAllPRs();
 assert.notEqual(w.lifetimeExerciseRecords(),beforeRebuild,'PR reconstruction invalidates lifetime label cache even without array replacement');
 console.log('V095_PROGRESS_AGGREGATION_PASS: load-aware records, tie handling, warm cache, invalidation, bounded recent PRs and per-render muscle reuse');
}finally{dom.window.close();}
