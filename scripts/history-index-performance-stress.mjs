import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const dom=new JSDOM(fs.readFileSync('/tmp/swole-cat-test.html','utf8'),{
 runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,
 beforeParse(w){
  w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
  w.fetch=()=>Promise.reject(Error('Synthetic offline test'));
  w.alert=()=>{};w.confirm=()=>true;w.scrollTo=()=>{};
 }
});
try{
 await new Promise(resolve=>setTimeout(resolve,180));
 const w=dom.window;
 const target='lib_0',unrelated='lib_8';
 const cfg={loadType:'external',measurementType:'reps'};
 const row=(id,weight,{exerciseId=target,programId='p1',phase='normal',skipped=false,config=cfg,done=true,day=1}={})=>({
  id,programId,programPhase:phase,date:new Date(Date.UTC(2026,0,day)).toISOString(),
  exercises:[{exerciseId,config,skipped,sets:[{weight,reps:8,type:'working',done}]}]
 });
 const rows=Array.from({length:2000},(_,i)=>row('unrelated-'+i,100,{exerciseId:unrelated,day:i+1}));
 rows.push(row('program-old',100,{day:10}),row('global-new',120,{programId:'p2',day:11}),
  row('deload',130,{phase:'deload',day:12}),row('wrong-kind',90,{config:{loadType:'assistance',measurementType:'reps'},day:13}),
  row('skipped',140,{skipped:true,day:14}),row('unfinished',150,{done:false,day:15}),
  row('zero',0,{day:16}));
 w.eval('state.sessions='+JSON.stringify(rows)+';state.activeWorkout=null');
 const index=w.derivedSessionData();
 assert.equal(index.entriesByExercise.get(target).length,7);
 assert.equal(index.entriesByExercise.get(unrelated).length,2000);
 // Compare the indexed selection to the previous reference algorithm.
 function reference(id,program,config){
  const sessions=w.eval('state.sessions').filter(s=>s.programPhase!=='deload').sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  const type=w.exerciseLoadType(id,config),measure=w.exerciseMeasurementType(id,config);
  const eligible=s=>(s.exercises||[]).find(e=>e.exerciseId===id&&!e.skipped&&w.comparableProgressionSets(e,id,config).some(set=>type!=='external'||measure!=='reps'||Number(set.weight)>0));
  const selected=(program?sessions.filter(s=>s.programId===program):sessions).find(eligible)||sessions.find(eligible);
  const exercise=selected&&eligible(selected);
  return exercise?{...exercise,date:selected.date}:null;
 }
 for(const id of [target,unrelated,'missing-id'])for(const program of [null,'p1','p2','unknown'])for(const config of [cfg,{loadType:'assistance',measurementType:'reps'}]){
  assert.equal(JSON.stringify(w.previousExercise(id,program,config)),JSON.stringify(reference(id,program,config)),'indexed selection must match previous semantics');
 }
 assert.equal(w.previousExercise(target,'p1',cfg).sets[0].weight,100);
 assert.equal(w.previousExercise(target,'unknown',cfg).sets[0].weight,120);
 const compare=w.comparableProgressionSets;
 let calls=0;
 w.comparableProgressionSets=function(...args){calls++;return compare.apply(this,args)};
 try{
  for(let i=0;i<100;i++){
   assert.equal(w.previousExercise(target,'p1',cfg).sets[0].weight,100);
   assert.equal(w.previousExercise('missing-id',null,cfg),null);
   assert.equal(w.derivedSessionData(),index,'warm lookups reuse the same index');
  }
  assert(calls<=700,'warm lookups inspect only matching exercise entries, not unrelated sessions');
 }finally{w.comparableProgressionSets=compare}
 // Replacing history at equal length must invalidate the index.
 w.eval('state.sessions=state.sessions.map(s=>s.id==="program-old"?{...s,exercises:s.exercises.map(e=>({...e,sets:e.sets.map(v=>({...v,weight:105}))}))}:s)');
 assert.notEqual(w.derivedSessionData(),index);
 assert.equal(w.previousExercise(target,'p1',cfg).sets[0].weight,105);
 const afterEdit=w.derivedSessionData();
 w.eval('state.customExercises=state.customExercises.slice()');
 assert.notEqual(w.derivedSessionData(),afterEdit,'catalog edits must invalidate cached movement semantics');
 // Live PR lookup uses only comparable exercise entries (including actual
 // deload records, consistent with the pre-index PR behavior).
 w.eval('state.activeWorkout={exercises:[{exerciseId:"lib_0",config:{loadType:"external",measurementType:"reps"},sets:[]}]}');
 const current={weight:145,reps:8,done:true,type:'working'};
 assert.match(w.detectPR(target,current),/Load PR/);
 assert.equal(w.detectPR(target,{...current,weight:100,reps:8}),'');
 console.log('V095_HISTORY_INDEX_PASS: equivalent prior selection, bounded warm lookups, history/catalog invalidation and PR parity across 2007 synthetic sessions');
}finally{dom.window.close()}
