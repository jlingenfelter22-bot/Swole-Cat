/* Small, deterministic exercise intelligence. The catalog defines mechanics, while
   personal targets and history remain in routine/session data. No network calls. */
const EXERCISE_FAMILY_PRESETS=Object.freeze({
 horizontal_press:{general:[6,12],strength:[3,6],hypertrophy:[6,12]},
 incline_press:{general:[6,12],strength:[4,8],hypertrophy:[6,12]},
 squat:{general:[6,12],strength:[3,6],hypertrophy:[6,12]},
 hinge:{general:[6,12],strength:[3,6],hypertrophy:[6,12]},
 horizontal_pull:{general:[8,12],strength:[5,8],hypertrophy:[8,15]},
 vertical_pull:{general:[6,12],strength:[4,8],hypertrophy:[6,12]},
 vertical_press:{general:[6,12],strength:[3,6],hypertrophy:[6,12]},
 elbow_flexion:{general:[8,15],strength:[6,10],hypertrophy:[10,15]},
 elbow_extension:{general:[8,15],strength:[6,10],hypertrophy:[10,15]},
 lateral_raise:{general:[12,20],strength:[8,12],hypertrophy:[12,20]},
 rear_delt:{general:[12,20],strength:[8,12],hypertrophy:[12,20]},
 chest_fly:{general:[10,15],strength:[8,12],hypertrophy:[10,20]},
 calf_raise:{general:[10,20],strength:[8,12],hypertrophy:[10,20]},
 olympic_pull:{general:[2,5],strength:[2,5],hypertrophy:[3,6]}
});
function exerciseMeasurementType(exerciseId,config=null){
 if(['reps','duration','distance'].includes(config?.measurementType))return config.measurementType;
 const ex=exById(exerciseId);
 if(['reps','duration','distance'].includes(ex?.measurementType))return ex.measurementType;
 if(['carry','sled_push','sled_pull'].includes(ex?.pattern))return 'distance';
 return 'reps';
}
function loggedExerciseMeasurement(e){
 const override=e?.config?.measurementType;
 if(['reps','duration','distance'].includes(override))return override;
 if((e?.sets||[]).some(set=>Number(set.durationSeconds)>0))return 'duration';
 if((e?.sets||[]).some(set=>Number(set.distanceMeters)>0))return 'distance';
 if((e?.sets||[]).some(set=>Number(set.reps)>0))return 'reps';
 return exerciseMeasurementType(e?.exerciseId,e?.config);
}
function exerciseMovementProfile(exerciseId,config=null,goal='general'){
 const ex=exById(exerciseId)||{};
 const measurement=exerciseMeasurementType(exerciseId,config);
 const loadType=exerciseLoadType(exerciseId,config);
 const family=EXERCISE_FAMILY_PRESETS[ex.pattern]||null;
 const range=family?.[goal]||family?.general||[8,12];
 const isTimed=measurement==='duration',isDistance=measurement==='distance';
 // Retain explicit choices; offer natural feet rather than a raw 10m conversion
 // for legacy automatic carry templates in the imperial UI.
 const naturalFeet=state.profile.unit!=='kg'&&config?.measurementType!=='distance'&&
  Number(config?.minDistanceMeters)===10&&Number(config?.maxDistanceMeters)===30;
 return {measurement,loadType,pattern:ex.pattern||'unknown',source:config?.measurementType&&config.measurementType!=='auto'?'routine':ex.measurementType?'library':family?'family':'fallback',
  min: isTimed?Math.max(1,Number(config?.minDurationSeconds)||20):isDistance?naturalFeet?distanceToMeters(30):Math.max(1,Number(config?.minDistanceMeters)||10):range[0],
  max: isTimed?Math.max(1,Number(config?.maxDurationSeconds)||45):isDistance?naturalFeet?distanceToMeters(100):Math.max(1,Number(config?.maxDistanceMeters)||30):range[1],
  increment: isTimed?5:isDistance?state.profile.unit==='kg'?2.5:distanceToMeters(5):1,
  suggestedReps:range};
}
function exerciseDefaultRoutineConfig(exerciseId,settings=state.settings,goal='general'){
 const profile=exerciseMovementProfile(exerciseId,null,goal);
 const honorCustomReps=Number(settings?.defaultMin)!==8||Number(settings?.defaultMax)!==12;
 const repRange=honorCustomReps?[Math.max(1,Number(settings.defaultMin)||8),Math.max(1,Number(settings.defaultMax)||12)]:profile.suggestedReps;
 return {exerciseId,sets:Math.max(1,Number(settings?.defaultSets)||3),minReps:repRange[0],maxReps:Math.max(repRange[0],repRange[1]),
   minDurationSeconds:20,maxDurationSeconds:45,minDistanceMeters:state.profile.unit==='kg'?10:distanceToMeters(30),
   maxDistanceMeters:state.profile.unit==='kg'?30:distanceToMeters(100),
   measurementType:'auto',loadType:'auto',increment:Math.max(0,finiteNumber(settings?.defaultIncrement??5,5)),mode:'double',
   restSeconds:profile.measurement==='duration'?75:profile.measurement==='distance'?90:120};
}
function exerciseMetricValue(set,measurement){
 return measurement==='duration'?Math.max(0,Number(set?.durationSeconds)||0):measurement==='distance'?Math.max(0,Number(set?.distanceMeters)||0):Math.max(0,Number(set?.reps)||0);
}
function actualMetricValue(e,set){
 const measurement=exerciseMeasurementType(e?.exerciseId,e?.config);
 if(measurement==='reps')return Number(set?.reps)||0;
 // A previously seeded but untouched recommendation is not an actual result.
 if(!set?.done&&set?.metricRecorded!==true)return 0;
 return exerciseMetricValue(set,measurement);
}
function workoutMetricPreviousSet(e,si){
 if(!e)return null;
 for(let i=si-1;i>=0;i--){
  const previous=e.sets[i];
  if(previous?.done&&isProgressionSet(previous)&&actualMetricValue(e,previous)>0)return previous;
 }
 return null;
}
function carryLoadLabel(ex){
 const name=String(ex?.name||'').toLowerCase();
 if(name.includes('suitcase'))return 'Weight in working hand';
 if(name.includes('dumbbell')||name.includes('kettlebell'))return 'Weight per hand';
 if(name.includes('trap bar'))return 'Total carry weight';
 if(name.includes('plate pinch'))return 'Weight of plate';
 if(name.includes('sled'))return 'Added sled load';
 return 'Carried weight';
}
function distanceUnitLabel(){return state.profile.unit==='kg'?'m':'ft'}
function distanceFromMeters(m){return state.profile.unit==='kg'?Number(m)||0:(Number(m)||0)*3.280839895}
function distanceToMeters(display){return state.profile.unit==='kg'?Number(display)||0:(Number(display)||0)/3.280839895}
function compactMetricNumber(n){return (Math.round(Number(n)*10)/10).toString()}
function setMeasurementText(e,set){
 const kind=exerciseMeasurementType(e.exerciseId,e.config);
 if(kind==='duration'&&Number(set.durationSeconds)>0)return compactMetricNumber(set.durationSeconds)+' sec';
 if(kind==='distance'&&Number(set.distanceMeters)>0)return compactMetricNumber(distanceFromMeters(set.distanceMeters))+' '+distanceUnitLabel();
 if(kind!=='reps'&&Number(set.reps)>0)return set.reps+' legacy reps';
 return String(Number(set.reps)||0)+' reps';
}

// Loading semantics are intentionally separate from numeric weights:
// an assistance value decreases as performance improves, while an unweighted
// bodyweight exercise records reps without treating body mass as external load.
function exerciseLoadType(exerciseId,config=null){
 const override=config?.loadType;
 if(['external','assistance','bodyweight'].includes(override))return override;
 const ex=exById(exerciseId),name=String(ex?.name||'').toLowerCase();
 if(['external','assistance','bodyweight'].includes(ex?.loadType))return ex.loadType;
 if(/\bweighted\b|\badded.weight\b/.test(name))return 'external';
 if(/\bassisted\b|\bcounterweight\b/.test(name))return 'assistance';
 if(ex?.equipment==='bodyweight')return 'bodyweight';
 return 'external';
}
function exerciseLoadLabel(type){
 return type==='assistance'?'Assistance':type==='bodyweight'?'Bodyweight reps':'Weight';
}
function exerciseLoadExplanation(type){
 return type==='assistance'?'A lower counterweight means more of your bodyweight is lifted. Once all sets reach the rep target, reduce assistance by your configured step.':
  type==='bodyweight'?'Track repetitions and effort. No external weight is needed; use the weighted exercise variation if you add resistance.':
  'Build repetitions and increase resistance when the programmed sets meet the progression criteria.';
}
function comparableProgressionSets(prev,exerciseId,config){
 if(!prev)return [];
 const measure=exerciseMeasurementType(exerciseId,config),load=exerciseLoadType(exerciseId,config);
 if(prev.exerciseId&&(loggedExerciseMeasurement(prev)!==measure||exerciseLoadType(prev.exerciseId,prev.config)!==load))return [];
 return progressionSets(prev).filter(s=>exerciseMetricValue(s,measure)>0&&(load==='bodyweight'||Number(s.weight)>=0));
}
function progressionLoadSets(prev,type){
 return progressionSets(prev).filter(s=>type==='bodyweight'||Number(s.weight)>=0);
}

function previousExercise(exerciseId,programId=state.activeWorkout?.programId||null,config=null){
 // Deload performances are genuine history, but not evidence of normal training capacity.
 const candidates=derivedSessionData().entriesByExercise.get(exerciseId)||[];
 const type=exerciseLoadType(exerciseId,config);
 const measure=exerciseMeasurementType(exerciseId,config);
 const eligible=({session,exercise:e})=>session.programPhase!=='deload'&&!e.skipped&&comparableProgressionSets(e,exerciseId,config).some(set=>
    (type!=='external'||measure!=='reps'||Number(set.weight)>0));
 let fallback=null;
 for(const entry of candidates){
   if(!eligible(entry))continue;
   if(!programId||entry.session.programId===programId)return {...entry.exercise,date:entry.session.date};
   if(!fallback)fallback=entry;
 }
 return fallback?{...fallback.exercise,date:fallback.session.date}:null;
}
function setType(set){return ['working','warmup','drop','failure'].includes(set?.type)?set.type:'working'}
function isProgressionSet(set){return setType(set)==='working'}
function completedSets(prev){
 const kind=exerciseMeasurementType(prev?.exerciseId,prev?.config);
 return (prev?.sets||[]).filter(s=>s.done && Number(s.weight)>=0 &&
   (exerciseMetricValue(s,kind)>0||(kind!=='reps'&&Number(s.reps)>0)));
}
function progressionSets(prev){return completedSets(prev).filter(isProgressionSet)}
function workingSetIndexes(e){return (e?.sets||[]).map((s,i)=>isProgressionSet(s)?i:-1).filter(i=>i>=0)}
function workingSetOrdinal(e,si){
 const indexes=workingSetIndexes(e),pos=indexes.indexOf(si);
 return pos>=0?pos:Math.max(0,indexes.filter(i=>i<si).length);
}
function firstWorkingSetIndex(e){const a=workingSetIndexes(e);return a.length?a[0]:0}
function setTypeLabel(type){
 return type==='warmup'?'Warm-up':type==='drop'?'Drop set':type==='failure'?'Failure':'Working';
}
function finiteNumber(value,fallback=0){
 const n=Number(value);
 return Number.isFinite(n)?n:fallback;
}
function distributeTarget(previousReps,minReps,maxReps,setCount){
 // "Beat total reps" mode: add one rep somewhere across the exercise.
 const reps=Array.from({length:setCount},(_,i)=>Math.max(minReps,Math.min(maxReps,finiteNumber(previousReps[i],minReps))));
 for(let i=0;i<reps.length;i++){ if(reps[i]<maxReps){ reps[i]++; break; } }
 return reps;
}
function progressEverySetTarget(previousReps,minReps,maxReps,setCount){
 // Default double progression: every programmed set gets +1 rep next exposure,
 // capped at the top of the rep range.
 return Array.from({length:setCount},(_,i)=>{
   const previous=Math.max(minReps-1,finiteNumber(previousReps[i],minReps-1));
   return Math.min(maxReps,Math.max(minReps,previous+1));
 });
}

function normalizeTrainingMode(mode){return ['guided','strength','track'].includes(mode)?mode:'guided'}
function trainingModeLabel(mode){
 mode=normalizeTrainingMode(mode);
 return mode==='strength'?'Strength Focus':mode==='track'?'Track Only':'Guided Overload';
}
function normalizeProgramTrainingMode(mode){return ['inherit','guided','strength','track'].includes(mode)?mode:'inherit'}
function programTrainingModeLabel(mode){mode=normalizeProgramTrainingMode(mode);return mode==='inherit'?'Use routine modes':trainingModeLabel(mode)}
function trainingModeDescription(mode){
 mode=normalizeTrainingMode(mode);
 if(mode==='strength')return 'Load-priority progression. After you complete the programmed minimum reps across all working sets, Swole Cat can move the configured weight step next time.';
 if(mode==='track')return 'Log what you do without automatic progression targets or coach pressure. Previous numbers are carried forward only as a reference.';
 return 'Rep-first double progression. Build reps through the programmed range, then add the configured weight step after all working sets reach the top.';
}
function goalLabel(goal){
 return goal==='strength'?'Strength':goal==='hypertrophy'?'Muscle growth':'General';
}
function goalRIRText(goal){
 return goal==='hypertrophy'?'Usually aim to finish hard working sets with roughly 1-3 reps in reserve.':
        goal==='strength'?'Quality reps matter more than grinding. Strength can progress without taking every set close to failure.':
        'Use the rep target as the main guide and RIR as optional context.';
}
function averageLoggedRIR(sets){
 const vals=(sets||[]).map(s=>s.rir).filter(v=>v!==''&&v!=null&&Number.isFinite(Number(v))).map(Number);
 return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
}
function recentExerciseSessions(exerciseId,n=4){
 return exerciseHistory(exerciseId).filter(row=>row.programPhase!=='deload').slice(-n);
}
function coachSignal(exerciseId,config){
 if(normalizeTrainingMode(config.routineMode)==='track')return null;
 const hist=exerciseHistory(exerciseId).filter(row=>row.programPhase!=='deload'&&row.loadType==='external'&&row.measurementType==='reps'&&row.sets.some(s=>Number(s.weight)>0&&Number(s.reps)>0)).slice(-4);
 if(exerciseLoadType(exerciseId,config)!=='external'||exerciseMeasurementType(exerciseId,config)!=='reps')return null;
 if(hist.length<2)return {level:'info',title:'Building baseline',text:`Keep logging this movement. The coach waits for repeated sessions before calling anything a stall.`,stalled:false,canReset:false};
 const scores=hist.map(h=>({
   e1:Math.max(...h.sets.map(s=>estimated1RM(s.weight,s.reps))),
   reps:h.sets.reduce((a,s)=>a+Number(s.reps||0),0),
   avgRIR:averageLoggedRIR(h.sets),
   weight:Math.max(...h.sets.map(s=>Number(s.weight)||0))
 }));
 const latest=scores.at(-1),prev=scores.at(-2);
 const first=scores[0];
 const gain=(latest.e1-first.e1)/Math.max(1,first.e1);
 const recentGain=(latest.e1-prev.e1)/Math.max(1,prev.e1);
 const highEffort=[...scores].reverse().find(x=>x.avgRIR!=null)?.avgRIR;
 const sameLoadish=Math.abs(latest.weight-first.weight)<=Math.max(.5,Number(config.increment||5));
 const enoughForStall=hist.length>=3&&Date.parse(hist.at(-1).date)-Date.parse(hist[0].date)>=10*86400000;
 const stalled=enoughForStall && sameLoadish && gain<0.012 && latest.reps<=Math.max(...scores.slice(0,-1).map(x=>x.reps))+1;
 const regressing=enoughForStall && recentGain<-0.04 && gain<-0.02;
 const highEffortKnown=highEffort!=null && highEffort<=1;
 const resetPercent=Number(config.resetPercent||7.5);
 const resetWeight=roundLoad(latest.weight*(1-resetPercent/100));
 if(regressing && highEffortKnown){
   return {level:'reset',title:'Repeated hard-session drop',text:`Recent performance is down and your latest logged effort was very high. Consider a ${resetPercent}% session-only reset to ${resetWeight} ${state.profile.unit}, then rebuild.`,stalled:true,canReset:true,resetWeight,resetPercent};
 }
 if(stalled && highEffortKnown){
   return {level:'reset',title:'Stall detected',text:`Performance has been essentially flat across ${hist.length} exposures while effort is high. A small ${resetPercent}% reset is available, or you can keep the current load and try again.`,stalled:true,canReset:true,resetWeight,resetPercent};
 }
 if(stalled){
   return {level:'watch',title:'Holding pattern',text:`Progress has been flat across ${hist.length} exposures, but there isn't enough evidence of excessive effort to force a reset. Hold the plan, improve execution, or override the target if needed.`,stalled:true,canReset:false};
 }
 if(recentGain>0.015){
   return {level:'good',title:'Progressing',text:`Your recent estimated strength trend is moving up. Keep the current progression rules unless the sets feel meaningfully different than the log suggests.`,stalled:false,canReset:false};
 }
 return {level:'info',title:'On track',text:goalRIRText(config.trainingGoal||'general'),stalled:false,canReset:false};
}
function workoutCoachSignal(){
 const w=state.activeWorkout;if(!w||w.programPhase==='deload')return null;
 const signals=w.exercises.filter(e=>!e.skipped).map(e=>coachSignal(e.exerciseId,e.config)).filter(Boolean);
 const reset=signals.filter(x=>x.canReset).length,stalls=signals.filter(x=>x.stalled).length;
 if(reset>=2)return {level:'reset',text:`${reset} exercises are showing repeated high-effort stalls. A lighter session may be worth considering, but it is optional.`};
 if(stalls>=3)return {level:'watch',text:`Several movements are flat right now. That can happen normally. Watch the next session before making large changes.`};
 return null;
}
function applyCoachReset(ei){
 const e=state.activeWorkout.exercises[ei],sig=coachSignal(e.exerciseId,e.config);
 if(!sig.canReset)return;
 e.targetOverride={weight:sig.resetWeight,reps:e.config.minReps,reason:`Coach reset ${sig.resetPercent}%`};
 e.sets.forEach(s=>{if(!s.done&&isProgressionSet(s)){s.weight=sig.resetWeight;s.reps=e.config.minReps;}});
 saveActiveWorkout();renderWorkout();
}
function openTargetOverride(ei){
 const e=state.activeWorkout.exercises[ei],prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),t=liveSetTarget(e,firstWorkingSetIndex(e),prev);
 const measurement=exerciseMeasurementType(e.exerciseId,e.config),load=exerciseLoadType(e.exerciseId,e.config);
 const value=measurement==='duration'?Number(e.targetOverride?.durationSeconds??t.durationSeconds??0):
    measurement==='distance'?distanceFromMeters(e.targetOverride?.distanceMeters??t.distanceMeters??0):Number(e.targetOverride?.reps??t.reps??0);
 const label=measurement==='duration'?'Seconds':measurement==='distance'?'Distance ('+distanceUnitLabel()+')':'Target reps';
 const loadField=load==='bodyweight'?'':'<div><label>'+exerciseLoadLabel(load)+' ('+state.profile.unit+')</label><input id="ovWeight" type="number" step=".25" min="0" value="'+(e.targetOverride?.weight??t.weight)+'"></div>';
 openModal('Override session target',
  '<div class="notice">This changes the target for this workout only. Your saved routine and history remain unchanged.</div>'+
  '<div class="form-grid" style="margin-top:12px">'+loadField+
  '<div><label>'+label+'</label><input id="ovMeasure" type="number" min="1" step="'+(measurement==='distance'?'.1':'1')+'" value="'+compactMetricNumber(value)+'"></div></div>'+
  '<div class="actions"><button class="btn" onclick="saveTargetOverride('+ei+')">Use for this session</button>'+
  (e.targetOverride?'<button class="btn secondary" onclick="clearTargetOverride('+ei+')">Clear override</button>':'')+
  '<button class="btn secondary" onclick="closeModal()">Cancel</button></div>');
}
function saveTargetOverride(ei){
 const e=state.activeWorkout.exercises[ei],measurement=exerciseMeasurementType(e.exerciseId,e.config),load=exerciseLoadType(e.exerciseId,e.config);
 const weight=load==='bodyweight'?0:Math.max(0,Number(document.getElementById('ovWeight')?.value)||0);
 const measure=Math.max(1,Number(document.getElementById('ovMeasure')?.value)||1);
 const target={weight:roundLoad(weight),reason:'Manual override'};
 if(measurement==='duration')target.durationSeconds=measure;
 else if(measurement==='distance')target.distanceMeters=distanceToMeters(measure);
 else target.reps=Math.round(measure);
 e.targetOverride=target;
 e.sets.forEach(s=>{
  if(s.done||!isProgressionSet(s))return;
  s.weight=target.weight;
  if(measurement==='reps')s.reps=target.reps;
  // Duration and distance are *actual measurements*. A target must not overwrite them.
 });
 saveActiveWorkout();closeModal();renderWorkout();
}
function clearTargetOverride(ei){
 const e=state.activeWorkout.exercises[ei];e.targetOverride=null;
 const prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),rec=workoutExerciseRecommendation(e.config,prev,e.exerciseId);
 let wi=0;e.sets.forEach(s=>{if(!isProgressionSet(s))return;if(!s.done){
   s.weight=rec.weights?.[wi]??rec.weight??0;
   if(exerciseMeasurementType(e.exerciseId,e.config)==='reps')s.reps=rec.targetReps?.[wi]??e.config.minReps;
  }wi++;});
 saveActiveWorkout();closeModal();renderWorkout();
}
function applyLightSession(){
 const w=state.activeWorkout;if(!w)return;
 w.exercises.forEach(e=>{
   const prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),base=liveSetTarget(e,firstWorkingSetIndex(e),prev);
   const kind=exerciseLoadType(e.exerciseId,e.config);
   const wt=kind==='bodyweight'?0:kind==='assistance'?
     roundLoad(base.weight+Math.max(.25,Number(e.config.increment)||base.weight*.075)):roundLoad(base.weight*.925);
   e.targetOverride={weight:wt,reps:e.config.minReps,reason:'Light session'};
   e.sets.forEach(s=>{if(!s.done&&isProgressionSet(s)){s.weight=wt;s.reps=e.config.minReps;}});
 });
 saveActiveWorkout();renderWorkout();
}

function buildMetricRecommendation(config,prev,exerciseId,measurement){
 const profile=exerciseMovementProfile(exerciseId,config,config.trainingGoal||'general');
 const count=Math.max(1,Math.trunc(Number(config.sets)||3));
 const key=measurement==='duration'?'durationSeconds':'distanceMeters';
 const done=comparableProgressionSets(prev,exerciseId,config);
 const prior=done.slice(0,count);
 const values=prior.map(set=>exerciseMetricValue(set,measurement));
 const previousWeights=prior.map(set=>Math.max(0,Number(set.weight)||0));
 const weight=previousWeights[0]||0;
 const loadType=exerciseLoadType(exerciseId,config);
 const weights=Array.from({length:count},(_,i)=>loadType==='bodyweight'?0:previousWeights[i]??weight);
 const units=measurement==='duration'?'seconds':distanceUnitLabel();
 const display=n=>measurement==='duration'?compactMetricNumber(n):compactMetricNumber(distanceFromMeters(n));
 const min=Math.max(1,profile.min),max=Math.max(min,profile.max);
 const mode=normalizeTrainingMode(config.routineMode);
 if(!done.length){
  return {status:'baseline',weight:0,weights:Array(count).fill(0),targetValues:Array(count).fill(min),
   headline:measurement==='duration'?'First hold · establish a baseline':'First carry · establish a baseline',
   detail:'Suggested starting target: '+display(min)+' '+units+'. Actual performance stays blank until you log it.'};
 }
 const target=Array.from({length:count},(_,i)=>values[i]??min);
 if(mode==='track'||config.mode==='manual'){
  return {status:mode==='track'?'track':'manual',weight,weights,targetValues:target,
   headline:'Track your '+(measurement==='duration'?'hold time':'distance'),
   detail:'No automatic progression target is active. Log the actual '+units+' achieved.'};
 }
 const allAtMax=prior.length>=count&&prior.every(set=>exerciseMetricValue(set,measurement)>=max);
 const minMet=prior.length>=count&&prior.every(set=>exerciseMetricValue(set,measurement)>=min);
 const ready=allAtMax||(mode==='strength'&&minMet&&loadType==='external');
 if(ready&&loadType==='external'&&weight>0&&previousWeights.every(value=>value===weight)){
  const increment=Math.max(0,Number(config.increment)||0);
  if(increment>0&&increment/weight<=.1){
   return {status:'load',weight:roundLoad(weight+increment),weights:Array(count).fill(roundLoad(weight+increment)),targetValues:Array(count).fill(min),
    headline:'Increase load, reset '+(measurement==='duration'?'hold time':'distance'),
    detail:'You met the programmed goal at the previous load. Increase only if equipment and technique allow it.'};
  }
 }
 if(allAtMax)return {status:'hold',weight,weights,targetValues:Array(count).fill(max),
  headline:measurement==='duration'?'Hold quality or choose a harder variation':'Distance goal reached · hold or adjust load',
  detail:'You reached the target range. Maintain quality or manually customize the movement, duration or resistance.'};
 let next=values.map(v=>Math.min(max,Math.max(min,v+profile.increment)));
 while(next.length<count)next.push(min);
 if(config.mode==='total'&&values.length){
  next=values.map(v=>Math.min(max,Math.max(min,v)));
  while(next.length<count)next.push(min);
  const idx=next.findIndex(v=>v<max);
  if(idx>=0)next[idx]=Math.min(max,next[idx]+profile.increment);
 }
 return {status:'reps',weight,weights,targetValues:next,
  headline:measurement==='duration'?'Build hold time':'Build distance',
  detail:'Suggested next target: '+next.map(display).join(' / ')+' '+units+'. Progress gradually with repeatable technique.'};
}
function buildRecommendation(config,prev,exerciseId=null){
 const measurement=exerciseMeasurementType(exerciseId,config);
 if(measurement!=='reps')return buildMetricRecommendation(config,prev,exerciseId,measurement);
 const loadType=exerciseLoadType(exerciseId,config);
 const done=comparableProgressionSets(prev,exerciseId,config);
 const goal=config.trainingGoal||'general';
 const routineMode=normalizeTrainingMode(config.routineMode);
 const avgRIR=averageLoggedRIR(done);
 if(loadType==='external'&&routineMode!=='track'&&config.mode!=='manual'&&typeof coachAdaptiveRecommendation==='function'){
   const adaptive=coachAdaptiveRecommendation(config,done.length?{...prev,sets:done}:null,exerciseId);
   if(adaptive)return adaptive;
 }
 if(!done.length){
   const mode=normalizeTrainingMode(config.routineMode);
   const headline=loadType==='bodyweight'?'Start with controlled reps':loadType==='assistance'?'Set your starting assistance':mode==='track'?'Log your starting sets':mode==='strength'?'Choose a strength starting load':'Set your starting weight';
   const detail=loadType!=='external'?exerciseLoadExplanation(loadType):mode==='track'?`No automatic progression target is active. Log the weight and reps you actually perform.`:mode==='strength'?`Choose a controlled load you can perform for at least ${config.minReps} clean reps across the programmed sets. Once the minimum is established, Strength Focus can prioritize small load increases.`:`Choose a clean starting load for about ${config.minReps}-${config.maxReps} reps. ${goalRIRText(goal)}`;
   return {status:'baseline',weight:0,weights:Array(config.sets).fill(0),targetReps:Array(config.sets).fill(config.minReps),headline,detail};
 }
 const weights=done.map(s=>loadType==='bodyweight'?0:Math.max(0,finiteNumber(s.weight,0)));
 const reps=done.map(s=>Math.max(0,finiteNumber(s.reps,0)));
 const sameWeight=weights.slice(0,config.sets).every(w=>w===weights[0]);
 const baseWeight=weights[0]||0;
 const total=reps.reduce((a,b)=>a+b,0);
 if(routineMode==='track'){
   return {status:'track',weight:baseWeight,weights:Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight),
     targetReps:Array.from({length:config.sets},(_,i)=>reps[i]??config.minReps),
     headline:'Track your working sets',detail:'No automatic progression target is active. '+exerciseLoadExplanation(loadType)};
 }
 // Unweighted movements progress in repetitions only. A weighted variant is a
 // different exercise and must be selected explicitly, not invented from zero.
 if(loadType==='bodyweight'){
   if(config.mode==='manual')return {status:'manual',weight:0,weights:Array(config.sets).fill(0),targetReps:Array.from({length:config.sets},(_,i)=>reps[i]??config.minReps),headline:'Repeat or adjust bodyweight reps',detail:exerciseLoadExplanation(loadType)};
   const complete=done.length>=config.sets&&done.slice(0,config.sets).every(s=>Number(s.reps)>=config.maxReps);
   const target=complete?Array(config.sets).fill(config.maxReps):config.mode==='total'?distributeTarget(reps,config.minReps,config.maxReps,config.sets):progressEverySetTarget(reps,config.minReps,config.maxReps,config.sets);
   return {status:complete?'hold':'reps',weight:0,weights:Array(config.sets).fill(0),targetReps:target,
     headline:complete?'Rep goal reached · Keep quality or choose a harder variation':'Add a rep to each bodyweight set',
     detail:complete?'You reached the top of the rep range. Repeat the reps cleanly or manually choose a harder or weighted variation; no load is automatically invented.':exerciseLoadExplanation(loadType)};
 }
 // Assistance weight is a counterweight, not the resistance lifted.
 if(loadType==='assistance'){
   if(config.mode==='manual')return {status:'manual',weight:baseWeight,weights:Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight),targetReps:Array.from({length:config.sets},(_,i)=>reps[i]??config.minReps),headline:'Repeat or adjust assistance manually',detail:exerciseLoadExplanation(loadType)};
   const repGoal=routineMode==='strength'?config.minReps:config.maxReps;
   const ready=done.length>=config.sets&&sameWeight&&done.slice(0,config.sets).every(s=>Number(s.reps)>=repGoal);
   const step=Math.max(0,finiteNumber(config.increment,0));
   if(ready&&step>0&&baseWeight>0){
     const next=Math.max(0,roundLoad(baseWeight-step));
     return {status:'load',weight:next,weights:Array(config.sets).fill(next),targetReps:Array(config.sets).fill(config.minReps),
       headline:'Reduce assistance to '+next+' '+state.profile.unit,
       detail:'All programmed working sets met the rep goal at the same assistance. Less assistance increases the challenge. The suggestion never goes below zero.'};
   }
   const target=ready?Array(config.sets).fill(repGoal):config.mode==='total'?distributeTarget(reps,config.minReps,config.maxReps,config.sets):progressEverySetTarget(reps,config.minReps,config.maxReps,config.sets);
   return {status:ready?'hold':'reps',weight:baseWeight,weights:Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight),targetReps:target,
     headline:baseWeight===0?'No assistance left · Build reps or switch to pull-ups':ready?'Maintain assistance or choose a smaller decrement':'Keep assistance and build reps',
     detail:baseWeight===0?'You are already at zero assistance. Improve repetitions and technique or switch to an unassisted movement.':step===0?'Choose a positive assistance reduction step to progress the counterweight.':exerciseLoadExplanation(loadType)};
 }

 if(routineMode==='strength'&&config.mode!=='manual'){
   const enoughSets=done.length>=config.sets;
   const completedMinimum=enoughSets&&done.slice(0,config.sets).every(s=>finiteNumber(s.reps,0)>=config.minReps);
   const inc=Math.max(0,finiteNumber(config.increment,0));
   if(completedMinimum&&inc>0&&weights.slice(0,config.sets).every(w=>w>0&&inc/w<=.10)){
     const nextWeights=Array.from({length:config.sets},(_,i)=>roundLoad((weights[i]??baseWeight)+inc));
     return {status:'load',weight:nextWeights[0]||0,weights:nextWeights,targetReps:Array(config.sets).fill(config.minReps),headline:`Add ${inc} ${state.profile.unit} next time`,detail:`You completed at least ${config.minReps} reps across all programmed working sets. Strength Focus prioritizes a small load increase, then asks you to re-establish the bottom of the rep range.`};
   }
   const holdWeights=Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight);
   return {status:'hold',weight:baseWeight,weights:holdWeights,targetReps:Array(config.sets).fill(config.minReps),headline:`Hold the load and own ${config.minReps}+ reps`,detail:`Strength Focus is load-priority. Reach ${config.minReps} clean reps on every programmed set and use a positive load step no greater than 10% of each working weight.`};
 }
 if(config.mode==='manual'){
   return {status:'manual',weight:baseWeight,weights:Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight),targetReps:Array.from({length:config.sets},(_,i)=>reps[i]??config.minReps),
     headline:'Repeat or adjust manually',detail:`Last session: ${done.map(s=>`${s.weight}×${s.reps}`).join(' · ')}`};
 }
 if(config.mode==='total'){
   const target=distributeTarget(reps,config.minReps,config.maxReps,config.sets);
   const targetWeights=Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight);
   const ceiling=done.length>=config.sets&&reps.slice(0,config.sets).every(r=>r>=config.maxReps);
   return {status:ceiling?'hold':'reps',weight:baseWeight,weights:targetWeights,targetReps:target,
     headline:ceiling?'Rep ceiling reached · hold or adjust targets':sameWeight?`Beat ${total} total reps at ${baseWeight} ${state.profile.unit}`:'Beat total reps at the previous set loads',detail:`Keep each working set's previous load. A one-rep improvement anywhere counts as progress.`};
 }
 // Double progression: add one rep to every programmed set on the next exposure, capped at the top of the rep range. Add load only after every set reaches the top of the range at one stable weight.
 const enoughSets=done.length>=config.sets;
 const allTop=enoughSets && done.slice(0,config.sets).every(s=>finiteNumber(s.reps,0)>=config.maxReps);
 if(sameWeight && allTop){
   const inc=Math.max(0,finiteNumber(config.increment,0));
   if(baseWeight<=0||inc<=0||inc/baseWeight>0.10){
     return {status:'hold',weight:baseWeight,weights:Array(config.sets).fill(baseWeight),
       targetReps:Array(config.sets).fill(config.maxReps),headline:'Repeat this load or choose a smaller increment',
       detail:baseWeight<=0?(exById(exerciseId)?.equipment==='bodyweight'?'You reached the top of the bodyweight rep range. Consider a harder variation or add external resistance manually when appropriate.':'Establish a positive external load before adding weight automatically.'):
         'The configured weight increase is more than 10% of your current load, or no increase is configured. Keep clean reps or select a smaller load step, then progress manually.'};
   }
   const next=roundLoad(baseWeight+inc);
   return {status:'load',weight:next,weights:Array(config.sets).fill(next),targetReps:Array(config.sets).fill(config.minReps),
     headline:`Increase to ${next} ${state.profile.unit}`,detail:`You earned one configured load step after reaching the top of the rep range across all working sets. ${goalRIRText(goal)}`};
 }
 const target=progressEverySetTarget(reps,config.minReps,config.maxReps,config.sets);
 const nextWeights=Array.from({length:config.sets},(_,i)=>weights[i]??baseWeight);
 const headline=sameWeight
   ?`Stay at ${baseWeight} ${state.profile.unit} and add 1 rep to each set`
   :'Add 1 rep to each working set';
 return {status:'reps',weight:baseWeight,weights:nextWeights,targetReps:target,
   headline,
   detail:`Last session: ${done.map(s=>`${s.weight}×${s.reps}`).join(' · ')}. Next target: ${target.map((r,i)=>`${nextWeights[i]??baseWeight}×${r}`).join(' · ')}. Each set progresses by one rep until all ${config.sets} sets reach ${config.maxReps}, then the load increases by your configured increment. RIR remains optional context and never blocks a rep-range progression step. ${goalRIRText(goal)}`};
}
function buildDeloadRecommendation(config,prev,exerciseId){
 const prior=comparableProgressionSets(prev,exerciseId,config),kind=exerciseLoadType(exerciseId,config);
 const count=Math.max(1,Math.trunc(Number(config.sets)||1));
 const weights=Array.from({length:count},(_,i)=>kind==='bodyweight'?0:Math.max(0,Number(prior[i]?.weight??prior[0]?.weight)||0));
 return {status:'deload',weights,weight:weights[0],targetReps:Array(count).fill(Math.max(1,Number(config.minReps)||8)),
  targetValues:Array(count).fill(exerciseMovementProfile(exerciseId,config).min),
  headline:'Deload · Fewer working sets',detail:'Keep the previous working load or reduce it if needed. Use controlled reps and leave effort in reserve. Normal progression resumes after the deload.'};
}
function workoutExerciseRecommendation(config,prev,exerciseId){
 return state.activeWorkout?.programPhase==='deload'?buildDeloadRecommendation(config,prev,exerciseId):buildRecommendation(config,prev,exerciseId);
}
function roundLoad(n){return Math.round(Number(n)*4)/4}

function setReference(prev,workingIndex,exerciseId=null,config=null){
 const measurement=exerciseMeasurementType(exerciseId,config);
 const done=comparableProgressionSets(prev,exerciseId,config);
 const set=done[workingIndex]||done[done.length-1];
 if(!set)return 'No comparable prior set';
 if(measurement!=='reps')return setMeasurementText({exerciseId,config},set)+(exerciseLoadType(exerciseId,config)==='external'&&Number(set.weight)>0?' @ '+set.weight+' '+state.profile.unit:'');
 const loadType=exerciseLoadType(exerciseId,config);
 const weight=loadType==='bodyweight'?'Bodyweight':loadType==='assistance'?set.weight+' '+state.profile.unit+' assist':set.weight+' '+state.profile.unit;
 return weight+' × '+set.reps+(set.rir!==''&&set.rir!=null?' @'+set.rir+' RIR':'');
}
function liveSetTarget(e,si,prev){
 const current=e.sets?.[si],type=setType(current),measurement=exerciseMeasurementType(e.exerciseId,e.config);
 if(measurement!=='reps'){
  const key=measurement==='duration'?'durationSeconds':'distanceMeters';
  const kind=exerciseLoadType(e.exerciseId,e.config);
  const base=type==='working'?workoutExerciseRecommendation(e.config,prev,e.exerciseId):null;
  const wi=workingSetOrdinal(e,si);
  return {weight:roundLoad(Number(e.targetOverride?.weight??base?.weights?.[wi]??base?.weight??current?.weight??0)),
   [key]:Math.max(0,Number(e.targetOverride?.[key]??(normalizeTrainingMode(e.config.routineMode)==='track'?current?.[key]:base?.targetValues?.[wi])??current?.[key]??exerciseMovementProfile(e.exerciseId,e.config).min)||0)};
 }
 if(type!=='working')return {weight:roundLoad(Number(current?.weight)||0),reps:Math.max(1,Number(current?.reps)||e.config.minReps)};
 const wi=workingSetOrdinal(e,si);
 if(e.targetOverride)return {weight:roundLoad(e.targetOverride.weight),reps:Math.max(1,Number(e.targetOverride.reps)||e.config.minReps)};
 const base=workoutExerciseRecommendation(e.config,prev,e.exerciseId);
 if(state.activeWorkout?.programPhase==='deload')return {weight:roundLoad(base.weights[wi]??base.weight),reps:base.targetReps[wi]??e.config.minReps};
 if(normalizeTrainingMode(e.config.routineMode)==='track'||e.config.mode==='manual')return {weight:roundLoad(Number(current?.weight??base.weights?.[wi]??base.weight??0)),reps:Math.max(1,Number(current?.reps??base.targetReps?.[wi]??e.config.minReps))};
 let weight=Number(base.weights?.[wi]??base.weight??current?.weight??0);
 let reps=Number(base.targetReps?.[wi]??e.config.minReps);
 const roleRange=typeof coachAdaptiveSetRepRange==='function'
   ?coachAdaptiveSetRepRange(e.config,wi)
   :{min:e.config.minReps,max:e.config.maxReps};
 const earlier=e.sets.slice(0,si).filter(s=>s.done&&isProgressionSet(s));
 if(earlier.length){
   const last=earlier[earlier.length-1];
   const prevWi=Math.max(0,wi-1);
   const expected=Number(base.targetReps?.[Math.min(prevWi,(base.targetReps?.length||1)-1)]??reps);
   const miss=Number(last.reps)-expected;
   if(miss<=-2) reps=Math.max(Math.max(1,roleRange.min-2),reps-1);
   else if(miss>=2) reps=Math.min(roleRange.max,reps+1);
   if(last.rir!=='' && last.rir!=null && Number(last.rir)===0) reps=Math.max(Math.max(1,roleRange.min-2),reps-1);
 }
 reps=Math.min(roleRange.max,reps);
 return {weight:roundLoad(weight),reps:Math.max(1,reps)};
}
function smartNumberFocus(el){
 requestAnimationFrame(()=>{try{el.select();}catch(e){}});
}
function displaySetWeightValue(value){
 const n=Number(value);
 return n>0?n:'';
}
function targetBadgeText(target,ex,config=null){
 const measurement=exerciseMeasurementType(ex?.id,config);
 if(measurement==='duration')return 'Target '+compactMetricNumber(target?.durationSeconds||0)+' sec';
 if(measurement==='distance')return 'Target '+compactMetricNumber(distanceFromMeters(target?.distanceMeters||0))+' '+distanceUnitLabel()+(Number(target?.weight)>0?' @ '+target.weight+' '+state.profile.unit:'');
 const wt=Number(target?.weight)||0,reps=Math.max(1,Number(target?.reps)||1);
 const kind=exerciseLoadType(ex?.id,config);
 if(kind==='bodyweight')return 'Bodyweight · '+reps+' reps';
 if(kind==='assistance')return 'Target '+wt+' '+state.profile.unit+' assistance × '+reps;
 return wt<=0?'Choose starting weight · '+reps+' reps':'Target '+wt+' × '+reps;
}

function changeSetValue(ei,si,key,delta){
 const edit=workoutSetEditTarget(ei,si),set=edit?edit.draft:state.activeWorkout?.exercises?.[ei]?.sets?.[si];if(!set)return;
 if((key==='durationSeconds'||key==='distanceMeters')&&workoutHoldClock)stopWorkoutHoldTimer(true);
 let v=(key==='durationSeconds'||key==='distanceMeters')&&set.metricRecorded!==true&&!set.done?0:Number(set[key])||0;
 v=Math.max(0,key==='distanceMeters'?Math.round((v+distanceToMeters(delta))*1000)/1000:key==='durationSeconds'?Math.round(v+delta):roundLoad(v+delta));
 set[key]=key==='reps'?Math.round(v):v;
 if(key==='durationSeconds'||key==='distanceMeters')set.metricRecorded=v>0;
 if(key==='weight')set.weightEntered=true;
 if(key!=='rir')set.pr='';
 const card=document.querySelector(`#workoutExercise-${ei} .set-card[data-set-index="${si}"]`);
 const input=card?.querySelector(`input[aria-label="${key}"]`);
 if(input)input.value=key==='weight'?displaySetWeightValue(set[key]):key==='distanceMeters'?compactMetricNumber(distanceFromMeters(set[key])):set[key];
 haptic(8);
 if(edit)return;
 saveActiveWorkout(true,false);
 if(key==='weight')scheduleFirstExerciseWeightAutofill(ei,si,120);
}
function workoutCounts(){return activeWorkoutCounts()}
function workoutElapsedMs(w=state.activeWorkout,nowMs=Date.now()){
 if(!w)return 0;
 const startMs=new Date(w.startDate).getTime();
 if(!Number.isFinite(startMs))return 0;
 let pausedMs=Math.max(0,Number(w.pausedDurationMs)||0);
 if(w.pausedAt){
   const currentPauseStart=new Date(w.pausedAt).getTime();
   if(Number.isFinite(currentPauseStart))pausedMs+=Math.max(0,nowMs-currentPauseStart);
 }
 return Math.max(0,nowMs-startMs-pausedMs);
}
function workoutElapsed(){
 const mins=Math.max(0,Math.floor(workoutElapsedMs()/60000));
 return mins<60?`${mins}m`:`${Math.floor(mins/60)}h ${mins%60}m`;
}
function estimated1RM(weight,reps){
 weight=Number(weight)||0;reps=Number(reps)||0;
 if(weight<=0||reps<=0)return 0;
 return weight*(1+Math.min(reps,15)/30);
}
function loadAwarePR(prior,set,exerciseId,config=null){
 if(!prior?.length)return '';
 const measurement=exerciseMeasurementType(exerciseId,config);
 if(measurement!=='reps'){
  const value=exerciseMetricValue(set,measurement);
  if(value<=0)return '';
  const comparable=prior.filter(x=>exerciseMetricValue(x,measurement)>0&&(Number(x.weight)||0)>=(Number(set.weight)||0));
  const previousBest=Math.max(0,...comparable.map(x=>exerciseMetricValue(x,measurement)));
  if(previousBest&&value>previousBest)return measurement==='duration'?'Hold time PR: '+compactMetricNumber(value)+' sec':'Distance PR: '+compactMetricNumber(distanceFromMeters(value))+' '+distanceUnitLabel();
  return '';
 }
 if(!Number.isFinite(Number(set.reps))||Number(set.reps)<=0)return '';
 const kind=exerciseLoadType(exerciseId,config),w=Math.max(0,Number(set.weight)||0),r=Number(set.reps);
 if(kind==='bodyweight'){
   const best=Math.max(0,...prior.map(p=>Number(p.reps)||0));
   return r>best?'Bodyweight rep PR: '+r+' reps':'';
 }
 if(kind==='assistance'){
   const same=prior.filter(p=>Number(p.weight)===w);
   const bestSame=Math.max(0,...same.map(p=>Number(p.reps)||0));
   // Lower assistance is only a comparable record if at least as many reps
   // were completed as on some previous exposure using more assistance.
   const comparable=prior.filter(p=>Number(p.reps)<=r&&Number(p.weight)>w);
   if(comparable.length){
     const bestPrior=Math.min(...prior.filter(p=>Number(p.reps)<=r).map(p=>Number(p.weight)||0));
     if(w<bestPrior)return 'Less assistance PR: '+w+' '+state.profile.unit+' × '+r;
   }
   return same.length&&r>bestSame?'Rep PR: '+r+' reps at '+w+' '+state.profile.unit+' assistance':'';
 }
 const maxWeight=Math.max(...prior.map(p=>Number(p.weight)||0));
 const sameWeightMax=Math.max(0,...prior.filter(p=>Number(p.weight)===w).map(p=>Number(p.reps)||0));
 const priorE1=Math.max(0,...prior.map(p=>estimated1RM(p.weight,p.reps)));
 const curE1=estimated1RM(w,r);
 if(w>maxWeight)return 'Load PR: '+w+' '+state.profile.unit;
 if(prior.some(p=>Number(p.weight)===w)&&r>sameWeightMax)return 'Rep PR: '+w+' '+state.profile.unit+' × '+r;
 if(curE1>priorE1*1.01)return 'Estimated strength PR';
 return '';
}
function detectPR(exerciseId,set){
 if(!isProgressionSet(set))return '';
 const current=state.activeWorkout?.exercises.find(e=>e.exerciseId===exerciseId&&e.sets.includes(set))||state.activeWorkout?.exercises.find(e=>e.exerciseId===exerciseId);
 const prior=[];
 for(const {exercise:e} of derivedSessionData().entriesByExercise.get(exerciseId)||[]){
   for(const x of comparableProgressionSets(e,exerciseId,current?.config))prior.push(x);
 }
 if(state.activeWorkout){
   state.activeWorkout.exercises.forEach(e=>{
     if(e.exerciseId===exerciseId)comparableProgressionSets(e,exerciseId,current?.config).forEach(x=>{if(x!==set)prior.push(x)});
   });
 }
 return loadAwarePR(prior,set,exerciseId,current?.config);
}
function plateLoadText(weight,ex){
 if(!ex || !['barbell','trap bar'].includes(ex.equipment) || Number(weight)<=0)return '';
 const kg=state.profile.unit==='kg',bar=kg?20:45,plates=kg?[25,20,15,10,5,2.5,1.25]:[45,35,25,10,5,2.5];
 let side=(Number(weight)-bar)/2;
 if(side<0)return '';
 const used=[];
 for(const plate of plates){
   const count=Math.floor((side+1e-9)/plate);
   for(let i=0;i<count;i++){used.push(plate);side-=plate;}
 }
 if(side>0.26)return '';
 return used.length?`Per side: ${used.join(' + ')} ${state.profile.unit}`:`Bar only (${bar} ${state.profile.unit})`;
}
function warmupGuide(weight,ex){
 const compound=['horizontal_press','incline_press','vertical_press','horizontal_pull','squat','hinge','lunge'];
 if(!ex||exerciseLoadType(ex.id)!=='external'||!compound.includes(ex.pattern)||Number(weight)<=0)return [];
 const inc=state.profile.unit==='kg'?2.5:5;
 const round=x=>Math.max(0,Math.round(x/inc)*inc);
 const w=Number(weight);
 return [
   {weight:round(w*.4),reps:8},
   {weight:round(w*.6),reps:5},
   {weight:round(w*.8),reps:3}
 ].filter((x,i,a)=>x.weight>0 && (i===0||x.weight!==a[i-1].weight) && x.weight<w);
}
function openWarmupGuide(ei){
 const e=state.activeWorkout.exercises[ei],ex=exById(e.exerciseId),prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),t=liveSetTarget(e,firstWorkingSetIndex(e),prev),sets=warmupGuide(t.weight,ex);
 openModal(`${esc(ex?.name||'Exercise')} warm-up`,sets.length?`
 <div class="notice">Optional ramp-up sets before your working sets. Adjust or skip them based on how you feel and how heavy the working weight is.</div>
 <div class="card" style="margin-top:12px">${sets.map((s,i)=>`<div class="list-item"><div class="setnum">${i+1}</div><div class="grow"><b>${s.weight} ${state.profile.unit} × ${s.reps}</b><div class="mini">${plateLoadText(s.weight,ex)}</div></div></div>`).join('')}</div>
 <div class="actions"><button class="btn" onclick="addSuggestedWarmups(${ei})">Add these warm-up sets</button><button class="btn secondary" onclick="closeModal()">Just view</button></div>`:`<div class="empty">No warm-up ramp is needed from the current target.</div>`);
}

function setTypeOptions(type){
 return [['working','Working'],['warmup','Warm-up'],['drop','Drop'],['failure','Failure']].map(([v,label])=>`<option value="${v}" ${setType({type})===v?'selected':''}>${label}</option>`).join('');
}
function setDisplayLabel(e,si){
 const set=e.sets[si],type=setType(set);
 const peers=e.sets.slice(0,si+1).filter(s=>setType(s)===type).length;
 if(type==='working'&&set?.role==='top')return `Top Set${set.amrap?' · AMRAP':''}`;
 if(type==='working'&&set?.role==='backoff'){
   const n=e.sets.slice(0,si+1).filter(s=>setType(s)==='working'&&s.role==='backoff').length;
   return `Backoff ${n}${set.amrap?' · AMRAP':''}`;
 }
 return type==='working'?`Set ${peers}${set?.amrap?' · AMRAP':''}`:`${setTypeLabel(type)} ${peers}`;
}
function setProgressionNote(type){
 if(type==='warmup')return 'Warm-up set · saved to history and volume, ignored by progression and PRs.';
 if(type==='drop')return 'Drop set · saved to history and volume, ignored by progression and PRs.';
 if(type==='failure')return 'Failure set · saved to history and volume, ignored by progression and PRs.';
 return '';
}
function setWorkoutSetType(ei,si,type){
 const e=state.activeWorkout?.exercises?.[ei],set=e?.sets?.[si];if(!set)return;
 if(!['working','warmup','drop','failure'].includes(type))type='working';
 if(isProgressionSet(set)&&type!=='working'&&workingSetIndexes(e).length<=1){
   showToast('Keep at least one working set');renderWorkout();return;
 }
 const oldType=setType(set);
 set.type=type;
 if(type==='working'&&typeof coachAdaptiveSetRole==='function')set.role=coachAdaptiveSetRole(e.config,workingSetOrdinal(e,si));
 else if(type!=='working')delete set.role;
 set.pr=type==='working'&&set.done?detectPR(e.exerciseId,set):'';
 if((oldType==='working')!==(type==='working'))markWorkoutStructureDirty();else saveActiveWorkout();
 renderWorkout();
}
function addWorkoutSet(ei,type='working'){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei];if(!e)return;
 type=['working','warmup','drop','failure'].includes(type)?type:'working';
 const existingWorking=workingSetIndexes(e);
 const prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),rec=workoutExerciseRecommendation(e.config,prev,e.exerciseId);
 let weight=0,reps=e.config.minReps;
 const measurement=exerciseMeasurementType(e.exerciseId,e.config),profile=exerciseMovementProfile(e.exerciseId,e.config);
 if(type==='working'){
   const wi=existingWorking.length,lastWorking=existingWorking.length?e.sets[existingWorking.at(-1)]:null;
   weight=Number((rec.weights&&rec.weights[wi])??rec.weight??(lastWorking&&lastWorking.weight)??0);
   reps=Number((rec.targetReps&&rec.targetReps[wi])??(lastWorking&&lastWorking.reps)??e.config.minReps);
 }else{
   const source=existingWorking.length?e.sets[existingWorking.at(-1)]:e.sets.at(-1);
   weight=Number(source&&source.weight)||0;reps=Number(source&&source.reps)||e.config.minReps;
 }
 const metricValue=type==='working'?(rec.targetValues?.[existingWorking.length]??rec.targetValues?.at(-1)??profile.min):profile.min;
 const item={weight:roundLoad(weight),reps:measurement==='reps'?Math.max(1,Math.round(reps)):0,
   durationSeconds:0,distanceMeters:0,metricRecorded:false,
   weightEntered:measurement!=='distance'||exerciseLoadType(e.exerciseId,e.config)!=='external'||weight>0,
   done:false,rir:'',type:type,pr:'',
   role:type==='working'&&typeof coachAdaptiveSetRole==='function'?coachAdaptiveSetRole(e.config,existingWorking.length):undefined};
 let at=e.sets.length;
 if(type==='warmup')at=existingWorking.length?existingWorking[0]:0;
 else if(type==='working'&&existingWorking.length)at=existingWorking.at(-1)+1;
 e.sets.splice(at,0,item);w.focusExerciseIndex=ei;w.focusSetIndex=at;e.expanded=true;
 w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei});
 if(type==='working')markWorkoutStructureDirty();else saveActiveWorkout();
 renderWorkout();haptic(10);showToast(setTypeLabel(type)+' added');
}
function removeWorkoutSet(ei,si){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei],set=e&&e.sets&&e.sets[si];if(!set)return;
 if(e.sets.length<=1){showToast('Keep at least one set in the exercise');return}
 if(isProgressionSet(set)&&workingSetIndexes(e).length<=1){showToast('Keep at least one working set');return}
 const remove=function(){
   const wasWorking=isProgressionSet(set);e.sets.splice(si,1);
   w.focusExerciseIndex=ei;w.focusSetIndex=Math.max(0,Math.min(si,e.sets.length-1));
   if(wasWorking)markWorkoutStructureDirty();else saveActiveWorkout();
   renderWorkout();showToast('Set removed');
 };
 if(set.done)confirmAction('Remove completed set?','This set is already marked complete. Removing it will delete it from this active workout.',remove);else remove();
}
function moveWorkoutSet(ei,si,dir){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei];if(!e)return;
 const ni=si+dir;if(ni<0||ni>=e.sets.length)return;
 [e.sets[si],e.sets[ni]]=[e.sets[ni],e.sets[si]];
 if(w.focusExerciseIndex===ei&&w.focusSetIndex===si)w.focusSetIndex=ni;
 else if(w.focusExerciseIndex===ei&&w.focusSetIndex===ni)w.focusSetIndex=si;
 saveActiveWorkout();renderWorkout();haptic(8);
}
function addSuggestedWarmups(ei){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei],ex=e?exById(e.exerciseId):null;if(!e||!ex)return;
 const existing=e.sets.filter(function(s){return setType(s)==='warmup'});
 if(existing.length){closeModal();showToast('Warm-up sets are already in this exercise');return}
 const prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),t=liveSetTarget(e,firstWorkingSetIndex(e),prev),suggested=warmupGuide(t.weight,ex);
 if(!suggested.length){closeModal();showToast('No warm-up ramp available for this target');return}
 const at=firstWorkingSetIndex(e);
 e.sets.splice.apply(e.sets,[at,0].concat(suggested.map(function(s){return {weight:s.weight,reps:s.reps,done:false,rir:'',type:'warmup',pr:''}})));
 w.focusExerciseIndex=ei;w.focusSetIndex=at;w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei});
 saveActiveWorkout();closeModal();renderWorkout();showToast(suggested.length+' warm-up sets added');
}

function workoutSupersetGroups(){
 const w=state.activeWorkout;if(!w)return [];
 return [...new Set(w.exercises.map(e=>e.supersetId).filter(Boolean))];
}
function supersetMeta(ei){
 const w=state.activeWorkout,e=w?.exercises?.[ei];if(!e?.supersetId)return null;
 const groups=workoutSupersetGroups(),idx=groups.indexOf(e.supersetId);
 const members=w.exercises.map((x,i)=>x.supersetId===e.supersetId&&!x.skipped?i:-1).filter(i=>i>=0);
 if(members.length<2)return null;
 return {id:e.supersetId,label:String.fromCharCode(65+Math.max(0,idx)),members};
}
function supersetNames(groupId){
 const w=state.activeWorkout;if(!w||!groupId)return '';
 return w.exercises.filter(e=>e.supersetId===groupId&&!e.skipped).map(e=>exById(e.exerciseId)?.name||'Exercise').join(' ↔ ');
}
function cleanupActiveSupersets(){
 const w=state.activeWorkout;if(!w)return;
 const groups=[...new Set(w.exercises.map(e=>e.supersetId).filter(Boolean))];
 groups.forEach(g=>{
   const members=w.exercises.filter(e=>e.supersetId===g);
   if(members.length<2)members.forEach(e=>e.supersetId=null);
 });
}
function cleanupRoutineSupersets(r){
 if(!r)return;
 const groups=[...new Set(r.exercises.map(e=>e.supersetGroup).filter(Boolean))];
 groups.forEach(g=>{
   const members=r.exercises.filter(e=>e.supersetGroup===g);
   if(members.length<2)members.forEach(e=>e.supersetGroup=null);
 });
}
function routineSupersetMeta(r,index){
 const re=r?.exercises?.[index];if(!re?.supersetGroup)return null;
 const groups=[...new Set(r.exercises.map(e=>e.supersetGroup).filter(Boolean))],idx=groups.indexOf(re.supersetGroup);
 const members=r.exercises.map((e,i)=>e.supersetGroup===re.supersetGroup?i:-1).filter(i=>i>=0);
 return members.length>=2?{id:re.supersetGroup,label:String.fromCharCode(65+Math.max(0,idx)),members}:null;
}
function openSupersetPicker(ei){
 const w=state.activeWorkout,e=w?.exercises?.[ei];if(!e)return;
 const cur=exById(e.exerciseId),meta=supersetMeta(ei);
 const rows=w.exercises.map((other,oi)=>{
   if(oi===ei)return '';
   const ox=exById(other.exerciseId),same=meta&&other.supersetId===meta.id;
   const canSave=Number.isInteger(e.routineIndex)&&Number.isInteger(other.routineIndex);
   return `<div class="picker-result-card">
    <div class="picker-result-main"><span class="superset-badge">⚡</span><div class="iconbox">${catExerciseThumbnail(ox)}</div><div class="picker-result-copy"><div class="exercise-name">${esc(ox?.name||'Exercise')}</div><div class="mini">${esc(ox?.muscle||'')} · ${esc(patternLabel(ox?.pattern||''))}</div></div></div>
    <div class="picker-result-actions">
      <button class="btn small" ${same?'disabled':''} onclick="linkSuperset(${ei},${oi},false)">${same?'Already linked':'Pair Today'}</button>
      <button class="btn small secondary" ${same||!canSave?'disabled':''} onclick="linkSuperset(${ei},${oi},true)">Pair + Save</button>
    </div>
   </div>`;
 }).join('');
 openModal(`Superset · ${esc(cur?.name||'Exercise')}`,`
  <div class="notice">Linked exercises rotate set-to-set. Swole Cat skips the rest timer between exercises in the same round, then starts your rest after the round is complete. Only working sets participate in the rotation.</div>
  ${meta?`<div class="superset-note"><b>Superset ${meta.label}</b><br>${esc(supersetNames(meta.id))}</div><div class="actions"><button class="btn danger" onclick="unlinkSuperset(${ei},false)">Remove for today</button>${Number.isInteger(e.routineIndex)?`<button class="btn secondary" onclick="unlinkSuperset(${ei},true)">Remove + routine</button>`:''}</div>`:''}
  <div class="picker-section">Pair with</div><div class="picker-result-list">${rows||'<div class="empty">Add another exercise to this workout first.</div>'}</div>
 `);
}
function linkSuperset(ei,oi,permanent){
 const w=state.activeWorkout,a=w?.exercises?.[ei],b=w?.exercises?.[oi];if(!a||!b)return;
 const oldA=a.supersetId,oldB=b.supersetId,group=oldA||oldB||('ss_'+uid());
 const merge=new Set([oldA,oldB].filter(Boolean));
 w.exercises.forEach(e=>{if(merge.has(e.supersetId))e.supersetId=group});
 a.supersetId=group;b.supersetId=group;
 if(permanent){
   const r=state.routines.find(x=>x.id===w.routineId);
   const mapped=w.exercises.filter(e=>e.supersetId===group&&Number.isInteger(e.routineIndex));
   if(r&&mapped.length>=2){
     const oldRoutineGroups=new Set(mapped.map(e=>r.exercises[e.routineIndex]?.supersetGroup).filter(Boolean));
     const persist=[...oldRoutineGroups][0]||group;
     r.exercises.forEach(re=>{if(oldRoutineGroups.has(re.supersetGroup))re.supersetGroup=persist});
     mapped.forEach(e=>{if(r.exercises[e.routineIndex])r.exercises[e.routineIndex].supersetGroup=persist});
     w.exercises.forEach(e=>{if(e.supersetId===group)e.supersetId=persist});
   }
 }
 cleanupActiveSupersets();if(!permanent)markWorkoutStructureDirty();else saveActiveWorkout();closeModal();renderWorkout();haptic([15,25,15]);
 const m=supersetMeta(ei);showToast(m?`Superset ${m.label} linked`:'Superset linked');
}
function unlinkSuperset(ei,permanent){
 const w=state.activeWorkout,e=w?.exercises?.[ei];if(!e?.supersetId)return;
 const old=e.supersetId;
 e.supersetId=null;
 if(permanent&&Number.isInteger(e.routineIndex)){
   const r=state.routines.find(x=>x.id===w.routineId);
   if(r?.exercises?.[e.routineIndex]){
     const rg=r.exercises[e.routineIndex].supersetGroup;
     r.exercises[e.routineIndex].supersetGroup=null;
     cleanupRoutineSupersets(r);
     if(rg){
       w.exercises.forEach(x=>{
         if(Number.isInteger(x.routineIndex)&&r.exercises[x.routineIndex]?.supersetGroup!==rg&&x.supersetId===rg)x.supersetId=null;
       });
     }
   }
 }
 cleanupActiveSupersets();if(!permanent)markWorkoutStructureDirty();else saveActiveWorkout();closeModal();renderWorkout();showToast('Superset updated');
}
function workingSetIndexAtRound(e,round){
 const indexes=workingSetIndexes(e);return indexes[round]??-1;
}
function advanceSupersetAfterSet(ei,si){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei],meta=supersetMeta(ei);
 if(!w||!e||!meta||!isProgressionSet(e.sets[si]))return false;
 const round=workingSetOrdinal(e,si),members=meta.members,pos=members.indexOf(ei);
 const ordered=members.slice(pos+1).concat(members.slice(0,pos));
 for(const oi of ordered){
   const oe=w.exercises[oi],targetSi=workingSetIndexAtRound(oe,round);
   if(targetSi>=0&&!oe.sets[targetSi].done){
     stopRestTimer(); // A round in progress must not retain a previous round's rest.
     w.focusExerciseIndex=oi;w.focusSetIndex=targetSi;
     w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==oi});
     w.exercises.forEach(function(x,i){x.expanded=i===oi});
     saveActiveWorkout();renderWorkoutExerciseTransition(ei,oi);
     showToast('Superset '+meta.label+': '+((exById(oe.exerciseId)&&exById(oe.exerciseId).name)||'next exercise'));
     return true;
   }
 }
 let next=members.find(function(oi){return workingSetIndexes(w.exercises[oi]).some(function(idx){return !w.exercises[oi].sets[idx].done})});
 if(next==null)next=members.find(function(oi){return !exerciseSetProgress(w.exercises[oi]).complete});
 if(next!=null){
   startRestTimer(e.config.restSeconds||120);
   w.focusExerciseIndex=next;w.focusSetIndex=workoutFirstIncompleteSetIndex(w.exercises[next]);
   w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==next});
   w.exercises.forEach(function(x,i){x.expanded=i===next});
   saveActiveWorkout();renderWorkoutExerciseTransition(ei,next);showToast('Superset '+meta.label+' round complete · rest');return true;
 }
 if(workoutHasRemainingProgrammedWork())startRestTimer(e.config.restSeconds||120);else stopRestTimer();
 if(advanceFromCompletedExercise(ei))return true;
 saveActiveWorkout();renderWorkout();return true;
}
function supersetFlowState(w,ei,si){
 const meta=supersetMeta(ei),e=w?.exercises?.[ei];if(!meta||!e)return null;
 const groups=workoutSupersetGroups(),groupNumber=Math.max(1,groups.indexOf(meta.id)+1);
 const working=!!isProgressionSet(e.sets?.[si]),round=Math.max(0,workingSetOrdinal(e,si));
 const rounds=Math.max(1,...meta.members.map(mi=>workingSetIndexes(w.exercises[mi]).length));
 const steps=meta.members.map((mi,pos)=>{
   const member=w.exercises[mi],targetSi=workingSetIndexAtRound(member,round),set=targetSi>=0?member.sets[targetSi]:null;
   return {mi,pos,targetSi,name:exById(member.exerciseId)?.name||'Exercise',done:!!set?.done,active:mi===ei};
 });
 const activePos=Math.max(0,steps.findIndex(step=>step.active));
 let next=null;
 for(let offset=1;offset<steps.length;offset++){
   const candidate=steps[(activePos+offset)%steps.length];
   if(candidate.targetSi>=0&&!candidate.done){next=candidate;break}
 }
 const roundTargets=steps.filter(step=>step.targetSi>=0),roundDone=roundTargets.length>0&&roundTargets.every(step=>step.done);
 return {meta,groupNumber,working,round,rounds,steps,next,roundDone};
}
function selectSupersetFlowStep(ei,si){
 const w=state.activeWorkout,set=w?.exercises?.[ei]?.sets?.[si];if(!w||!set||set.done)return;
 workoutSetEditSession=null;
 const current=normalizeWorkoutFocusState(w);
 setWorkoutFocus(ei,si,{deferCurrent:false,render:false});
 saveActiveWorkout();renderWorkoutExerciseTransition(current,ei);
}
function supersetFlowHtml(w,ei,si){
 const flow=supersetFlowState(w,ei,si);if(!flow)return '';
 const editing=!!workoutSetEditTarget(ei,si);
 const order=flow.steps.map((step,index)=>'<span class="'+(step.active?'active':'')+'">'+String.fromCharCode(65+index)+'</span>').join('<i>→</i>');
 const steps=flow.steps.map((step,index)=>{
   const letter=String.fromCharCode(65+index),stateClass=step.active?'active':step.done?'done':'upcoming';
   const sub=step.active?'NOW':step.done?'DONE':index===0?'FIRST':'NEXT';
   const click=step.targetSi>=0&&!step.done?' onclick="selectSupersetFlowStep('+step.mi+','+step.targetSi+')"':' disabled';
   return '<button class="superset-flow-step '+stateClass+'"'+click+'><span class="superset-flow-letter">'+letter+'</span><span class="superset-flow-copy"><b>'+esc(step.name)+'</b><small>'+sub+'</small></span><span class="superset-flow-state">'+(step.done?'✓':step.active?'●':'›')+'</span></button>';
 }).join('');
 let footer='';
 if(editing)footer='Editing completed set · automatic rotation is paused.';
 else if(!flow.working)footer='Finish this setup set, then the A → B rotation begins on working sets.';
 else if(flow.next)footer='Next: '+flow.next.name;
 else if(!flow.roundDone)footer='Finish this movement to complete round '+(flow.round+1)+'.';
 else footer='Round '+(flow.round+1)+' complete.';
 return '<section class="superset-flow" aria-label="Superset flow">'+
  '<div class="superset-flow-head"><div class="superset-flow-title-wrap"><span class="superset-flow-bolt" aria-hidden="true">⚡</span><div><div class="eyebrow">SUPERSET '+flow.groupNumber+' · ROUND '+Math.min(flow.round+1,flow.rounds)+' OF '+flow.rounds+'</div><div class="superset-flow-order">'+order+'</div></div></div><span class="superset-flow-badge">SUPERSET</span></div>'+
  '<div class="superset-flow-track">'+steps+'</div>'+
  '<div class="superset-flow-footer">'+esc(footer)+'</div></section>';
}

function openRoutineSupersetPicker(routineId,index){
 const r=state.routines.find(x=>x.id===routineId),re=r?.exercises?.[index];if(!re)return;
 const cur=exById(re.exerciseId),meta=routineSupersetMeta(r,index);
 const rows=r.exercises.map((other,oi)=>{
   if(oi===index)return '';
   const ox=exById(other.exerciseId),same=meta&&other.supersetGroup===meta.id;
   return `<div class="list-item"><div class="iconbox">${catExerciseThumbnail(ox)}</div><div class="grow"><div class="exercise-name">${esc(ox?.name||'Exercise')}</div><div class="mini">${esc(ox?.muscle||'')} · ${esc(patternLabel(ox?.pattern||''))}</div></div><button class="btn small" ${same?'disabled':''} onclick="linkRoutineSuperset('${routineId}',${index},${oi})">${same?'Linked':'Pair'}</button></div>`;
 }).join('');
 openModal(`Routine superset · ${esc(cur?.name||'Exercise')}`,`
   <div class="notice">Saved supersets will be restored automatically every time you start this routine.</div>
   ${meta?`<div class="superset-note"><b>Superset ${meta.label}</b><br>${meta.members.map(i=>esc(exById(r.exercises[i].exerciseId)?.name||'Exercise')).join(' ↔ ')}</div><div class="actions"><button class="btn danger" onclick="unlinkRoutineSuperset('${routineId}',${index})">Remove from superset</button></div>`:''}
   <div class="card" style="margin-top:12px">${rows}</div>
   <div class="actions"><button class="btn secondary" onclick="editRoutineDetails('${routineId}')">Back</button></div>
 `);
}
function linkRoutineSuperset(routineId,index,otherIndex){
 const r=state.routines.find(x=>x.id===routineId),a=r?.exercises?.[index],b=r?.exercises?.[otherIndex];if(!a||!b)return;
 const oldA=a.supersetGroup,oldB=b.supersetGroup,group=oldA||oldB||('ss_'+uid()),merge=new Set([oldA,oldB].filter(Boolean));
 r.exercises.forEach(re=>{if(merge.has(re.supersetGroup))re.supersetGroup=group});
 a.supersetGroup=group;b.supersetGroup=group;cleanupRoutineSupersets(r);save();openRoutineSupersetPicker(routineId,index);refreshRoutineEditor(routineId);
}
function unlinkRoutineSuperset(routineId,index){
 const r=state.routines.find(x=>x.id===routineId),re=r?.exercises?.[index];if(!re)return;
 re.supersetGroup=null;cleanupRoutineSupersets(r);save();editRoutineDetails(routineId);
}

function routineExerciseFromWorkout(e){
 const cfg=e.config||{},workingCount=Math.max(1,workingSetIndexes(e).length||Number(cfg.sets)||1);
 let savedStructure=cfg.setStructure?cloneData(cfg.setStructure):null;
 if(savedStructure?.type==='top_backoff'){
   const topCount=Math.max(1,(e.sets||[]).filter(s=>isProgressionSet(s)&&s.role==='top').length||Number(savedStructure.topSets)||1);
   savedStructure.topSets=Math.min(topCount,workingCount);
   savedStructure.backoffSets=Math.max(0,workingCount-savedStructure.topSets);
   if(savedStructure.backoffSets<1)savedStructure=null;
 }
 return {
   exerciseId:e.exerciseId,
   sets:workingCount,
   minReps:Math.max(1,Number(cfg.minReps)||1),
   maxReps:Math.max(Math.max(1,Number(cfg.minReps)||1),Number(cfg.maxReps)||12),
   increment:Math.max(0,Number(cfg.increment)||0),
   mode:cfg.mode==='range'?'double':(cfg.mode||'double'),
   progressionStrategy:cfg.progressionStrategy||'double',
   adaptiveProgression:!!cfg.adaptiveProgression,
   setStructure:savedStructure,
   trainingGoal:cfg.trainingGoal||'general',
   resetPercent:Number(cfg.resetPercent)||7.5,
   loadType:cfg.loadType||'auto',
   measurementType:cfg.measurementType||'auto',
   minDurationSeconds:Math.max(1,Number(cfg.minDurationSeconds)||20),
   maxDurationSeconds:Math.max(1,Number(cfg.maxDurationSeconds)||45),
   minDistanceMeters:Math.max(.25,Number(cfg.minDistanceMeters)||10),
   maxDistanceMeters:Math.max(.25,Number(cfg.maxDistanceMeters)||30),
   restSeconds:Math.max(15,Number(cfg.restSeconds)||120),
   targetRIR:Number.isFinite(Number(cfg.targetRIR))?Number(cfg.targetRIR):null,
   supersetGroup:e.supersetId||null
 };
}
function syncActiveWorkoutStructureToRoutine(options={}){
 const w=state.activeWorkout;if(!w)return false;
 if(w.programPhase==='deload'){
  showToast('Deload set counts are temporary. Edit the saved routine separately.');return false;
 }
 const r=state.routines.find(x=>x.id===w.routineId);if(!r)return false;
 const persist=options.persist!==false;
 const previousRoutine=persist?cloneData(r):null;
 const previousWorkout=persist?cloneData(w):null;
 const previousMeta=persist?cloneData(state.meta):null;
 r.name=w.routineName||r.name;
 r.exercises=w.exercises.map(routineExerciseFromWorkout);
 cleanupRoutineSupersets(r);
 w.exercises.forEach((e,i)=>{
   e.routineIndex=i;
   e.config={...e.config,sets:Math.max(1,workingSetIndexes(e).length||Number(e.config?.sets)||1)};
   e.supersetId=r.exercises[i]?.supersetGroup||null;
 });
 w.structureDirty=false;
 if(persist){
   if(!saveActiveWorkout()){
     state.routines=state.routines.map(item=>item===r?previousRoutine:item);
     state.activeWorkout=previousWorkout;state.meta=previousMeta;
     showToast('Routine not saved. Your workout changes are still available.');
     return false;
   }
   renderRoutines();renderHome();
 }
 return true;
}
function workoutStructureRowsHtml(){
 const w=state.activeWorkout;if(!w)return '';
 return w.exercises.map((e,ei)=>{
   const ex=exById(e.exerciseId),p=exerciseSetProgress(e);
   const done=(e.sets||[]).filter(s=>s.done).length;
   return `<div class="workout-manage-row ${e.skipped?'skipped':''}">
     <div class="workout-order-controls">
       <button aria-label="Move exercise earlier" onclick="moveWorkoutExercise(${ei},-1)" ${ei===0?'disabled':''}>↑</button>
       <button aria-label="Move exercise later" onclick="moveWorkoutExercise(${ei},1)" ${ei===w.exercises.length-1?'disabled':''}>↓</button>
     </div>
     <div>
       <div class="exercise-name">${esc(ex?.name||'Exercise')}</div>
       <div class="mini">${e.skipped?'Skipped for today':`${done} of ${e.sets.length} sets complete`}${e.supersetId?' · superset':''}</div>
     </div>
     <div class="workout-manage-actions">
       <button class="btn small secondary" onclick="toggleSkipWorkoutExercise(${ei})">${e.skipped?'Unskip':'Skip'}</button>
       <button class="btn small danger" onclick="removeWorkoutExercise(${ei})">Remove</button>
     </div>
   </div>`;
 }).join('');
}
function openWorkoutStructureEditor(){
 const w=state.activeWorkout;if(!w)return;
 const r=state.routines.find(x=>x.id===w.routineId);
 openModal('Manage active workout',`
   <div class="notice">Reorder, skip, or remove exercises without ending the workout. Skip is always today-only. Reordering, removals, today-only additions, substitutions, supersets, and working-set count changes can be saved back to the routine only when you explicitly choose to.</div>
   <div id="workoutStructureList" class="workout-manage-list">${workoutStructureRowsHtml()}</div>
   <div class="actions">
     ${r?`<button class="btn secondary" onclick="saveWorkoutStructureNow()">Save current structure to routine</button>`:''}
     <button class="btn" onclick="closeModal()">Done</button>
   </div>
 `);
}
function refreshWorkoutStructureEditor(){
 const host=document.getElementById('workoutStructureList');
 if(host)host.innerHTML=workoutStructureRowsHtml();
}
function moveWorkoutExercise(ei,dir){
 const w=state.activeWorkout;if(!w)return;
 const ni=ei+dir;if(ni<0||ni>=w.exercises.length)return;
 [w.exercises[ei],w.exercises[ni]]=[w.exercises[ni],w.exercises[ei]];
 if(w.focusExerciseIndex===ei)w.focusExerciseIndex=ni;else if(w.focusExerciseIndex===ni)w.focusExerciseIndex=ei;
 w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).map(function(i){return i===ei?ni:i===ni?ei:i});
 markWorkoutStructureDirty();renderWorkout();refreshWorkoutStructureEditor();haptic(8);
}
function toggleSkipWorkoutExercise(ei){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei];if(!e)return;
 e.skipped=!e.skipped;
 w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei});
 if(e.skipped){
   e.expanded=false;
   const next=nextWorkoutExerciseIndex(ei,w);
   w.focusExerciseIndex=next>=0?next:Math.max(0,w.exercises.findIndex(function(x){return !x.skipped}));
   if(w.focusExerciseIndex>=0)w.focusSetIndex=workoutFirstIncompleteSetIndex(w.exercises[w.focusExerciseIndex]);
 }else{
   w.focusExerciseIndex=ei;w.focusSetIndex=workoutFirstIncompleteSetIndex(e);
 }
 w.exercises.forEach(function(x,i){x.expanded=i===w.focusExerciseIndex});
 saveActiveWorkout();renderWorkout();refreshWorkoutStructureEditor();
 showToast(e.skipped?'Exercise skipped for today':'Exercise restored');
}
function removeWorkoutExercise(ei){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei];if(!e)return;
 const ex=exById(e.exerciseId),hasLogged=(e.sets||[]).some(function(s){return s.done});
 const remove=function(){
   w.exercises.splice(ei,1);
   w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei}).map(function(i){return i>ei?i-1:i});
   if(w.focusExerciseIndex===ei)w.focusExerciseIndex=Math.min(ei,w.exercises.length-1);
   else if(w.focusExerciseIndex>ei)w.focusExerciseIndex--;
   cleanupActiveSupersets();normalizeWorkoutFocusState(w);markWorkoutStructureDirty();
   closeModal();renderWorkout();showToast(((ex&&ex.name)||'Exercise')+' removed for today');
 };
 const name=(ex&&ex.name)||'this exercise';
 if(hasLogged)confirmAction('Remove logged exercise?','Remove '+name+" from today's workout? Completed sets for it will also be removed from this active session.",remove);
 else confirmAction('Remove exercise for today?','Remove '+name+" from today's workout? Your saved routine stays unchanged unless you later choose to update it.",remove);
}
function saveWorkoutStructureNow(){
 const w=state.activeWorkout;if(!w)return;
 const r=state.routines.find(x=>x.id===w.routineId);if(!r){showToast('No saved routine to update');return}
 confirmAction('Update saved routine?',`Replace ${r.name}'s exercise order and structure with the current workout layout? Skipped exercises remain in the routine.`,()=>{
   if(syncActiveWorkoutStructureToRoutine()){
     closeModal();renderWorkout();showToast('Routine updated from active workout');
   }
 });
}

function exerciseSetProgress(e){
 const done=e.sets.filter(s=>s.done).length,total=e.sets.length;
 if(e.skipped)return {done,total,pct:100,complete:true,skipped:true};
 return {done,total,pct:total?Math.round(done/total*100):0,complete:total>0&&done===total,skipped:false};
}
let workoutSetEditSession=null;
function workoutSetEditTarget(ei,si){
 const edit=workoutSetEditSession;
 return edit&&edit.ei===Number(ei)&&edit.si===Number(si)?edit:null;
}
function restoreWorkoutAfterSetEdit(edit){
 const w=state.activeWorkout;if(!w||!edit)return;
 const fallback=normalizeWorkoutFocusState(w);
 const returnEi=Number.isInteger(edit.returnEi)&&w.exercises?.[edit.returnEi]&&!w.exercises[edit.returnEi].skipped?edit.returnEi:fallback;
 if(returnEi<0)return;
 const exercise=w.exercises[returnEi];
 let returnSi=Number(edit.returnSi);
 if(!Number.isInteger(returnSi)||returnSi<0||returnSi>=exercise.sets.length||(exercise.sets[returnSi]?.done&&exercise.sets.some(s=>!s.done))){
   returnSi=workoutFirstIncompleteSetIndex(exercise);
 }
 w.focusExerciseIndex=returnEi;
 w.focusSetIndex=Math.max(0,returnSi);
 w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(i=>i!==returnEi);
 w.exercises.forEach((x,i)=>x.expanded=i===returnEi);
}
function beginWorkoutSetEdit(ei,si){
 if(workoutHoldClock)stopWorkoutHoldTimer(true);
 const w=state.activeWorkout,e=w?.exercises?.[ei],set=e?.sets?.[si];if(!w||!e||!set?.done)return false;
 if(workoutSetEditTarget(ei,si))return true;
 const returnEi=normalizeWorkoutFocusState(w),returnSi=Number(w.focusSetIndex)||0;
 workoutSetEditSession={
   ei:Number(ei),si:Number(si),returnEi,returnSi,
   draft:{weight:Number(set.weight)||0,reps:Number(set.reps)||0,
    durationSeconds:Number(set.durationSeconds)||0,distanceMeters:Number(set.distanceMeters)||0,metricRecorded:true,weightEntered:set.weightEntered!==false,
    rir:set.rir===''?'':Number(set.rir),type:setType(set),done:true,pr:set.pr||''}
 };
 w.focusExerciseIndex=Number(ei);w.focusSetIndex=Number(si);
 w.exercises.forEach((x,i)=>x.expanded=i===Number(ei));
 renderWorkout();haptic(8);return true;
}
function cancelWorkoutSetEdit(){
 const edit=workoutSetEditSession;if(!edit)return;
 workoutSetEditSession=null;restoreWorkoutAfterSetEdit(edit);renderWorkout();
}
function commitWorkoutSetEdit(){
 const edit=workoutSetEditSession,w=state.activeWorkout,e=w?.exercises?.[edit?.ei],set=e?.sets?.[edit?.si];
 if(!edit||!w||!e||!set){workoutSetEditSession=null;renderWorkout();return}
 const measurement=exerciseMeasurementType(e.exerciseId,e.config);
 if(actualMetricValue(e,edit.draft)<=0){showToast('Enter a completed '+(measurement==='duration'?'hold time':measurement==='distance'?'distance':'rep count')+' first');return}
 set.weight=Math.max(0,Number(edit.draft.weight)||0);
 set.weightEntered=edit.draft.weightEntered!==false;
 set.reps=Math.max(0,Math.round(Number(edit.draft.reps)||0));
 set.durationSeconds=Math.max(0,Number(edit.draft.durationSeconds)||0);
 set.distanceMeters=Math.max(0,Number(edit.draft.distanceMeters)||0);
 set.metricRecorded=true;
 set.rir=edit.draft.rir===''?'':Math.max(0,Number(edit.draft.rir)||0);
 set.done=true;
 set.pr=isProgressionSet(set)?detectPR(e.exerciseId,set):'';
 workoutSetEditSession=null;
 restoreWorkoutAfterSetEdit(edit);
 saveActiveWorkout();
 renderWorkout();
 haptic(18);showToast('Set updated');
}
function reopenWorkoutSet(ei,si){
 const w=state.activeWorkout,e=w?.exercises?.[ei],set=e?.sets?.[si];if(!w||!e||!set)return;
 workoutSetEditSession=null;
 set.done=false;set.pr='';
 w.focusExerciseIndex=Number(ei);w.focusSetIndex=Number(si);
 w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(i=>i!==Number(ei));
 w.exercises.forEach((x,i)=>x.expanded=i===Number(ei));
 saveActiveWorkout();renderWorkout();showToast('Set marked incomplete');
}
function workoutFirstIncompleteSetIndex(e){
 if(!e?.sets?.length)return -1;
 const next=e.sets.findIndex(s=>!s.done);
 return next>=0?next:Math.max(0,e.sets.length-1);
}
function normalizeWorkoutFocusState(w=state.activeWorkout){
 if(!w?.exercises?.length)return -1;
 if(!Array.isArray(w.deferredExerciseIndexes))w.deferredExerciseIndexes=[];
 w.deferredExerciseIndexes=[...new Set(w.deferredExerciseIndexes.map(Number).filter(i=>Number.isInteger(i)&&i>=0&&i<w.exercises.length&&!w.exercises[i].skipped&&!exerciseSetProgress(w.exercises[i]).complete))];
 let focus=Number(w.focusExerciseIndex);
 const valid=Number.isInteger(focus)&&focus>=0&&focus<w.exercises.length&&!w.exercises[focus].skipped;
 if(!valid){
   focus=w.exercises.findIndex(e=>!e.skipped&&!exerciseSetProgress(e).complete);
   if(focus<0)focus=w.exercises.findIndex(e=>!e.skipped);
   if(focus<0)focus=0;
 }
 const focused=w.exercises[focus];
 let setIndex=Number(w.focusSetIndex);
 const editingSelectedSet=workoutSetEditTarget(focus,setIndex);
 if(!Number.isInteger(setIndex)||setIndex<0||setIndex>=Math.max(1,focused?.sets?.length||0)||(!editingSelectedSet&&focused?.sets?.[setIndex]?.done&&focused?.sets?.some(s=>!s.done))){
   setIndex=workoutFirstIncompleteSetIndex(focused);
 }
 w.focusExerciseIndex=focus;
 w.focusSetIndex=Math.max(0,setIndex);
 w.exercises.forEach((e,i)=>e.expanded=i===focus);
 return focus;
}
function workoutActiveExerciseIndex(w=state.activeWorkout){
 if(!w)return -1;
 return normalizeWorkoutFocusState(w);
}
function workoutFocusedSetIndex(w=state.activeWorkout){
 const ei=normalizeWorkoutFocusState(w);if(ei<0)return -1;
 return Math.max(0,Math.min(w.exercises[ei].sets.length-1,Number(w.focusSetIndex)||0));
}
function workoutExerciseDeferred(ei,w=state.activeWorkout){
 return !!w&&Array.isArray(w.deferredExerciseIndexes)&&w.deferredExerciseIndexes.includes(ei);
}
function workoutActiveSetText(e){
 if(!e)return '';
 const next=e.sets.findIndex(s=>!s.done);
 if(next<0)return 'Exercise complete';
 return `Set ${next+1} of ${e.sets.length}`;
}

function applyWorkoutFocusState(w,ei,si=null,{deferCurrent=true}={}){
 if(!w?.exercises?.[ei]||w.exercises[ei].skipped)return false;
 const current=normalizeWorkoutFocusState(w);
 if(!Array.isArray(w.deferredExerciseIndexes))w.deferredExerciseIndexes=[];
 if(deferCurrent&&current>=0&&current!==ei&&!w.exercises[current].skipped&&!exerciseSetProgress(w.exercises[current]).complete){
   if(!w.deferredExerciseIndexes.includes(current))w.deferredExerciseIndexes.push(current);
 }
 w.deferredExerciseIndexes=w.deferredExerciseIndexes.filter(i=>i!==ei);
 w.focusExerciseIndex=ei;
 w.focusSetIndex=si==null?workoutFirstIncompleteSetIndex(w.exercises[ei]):Math.max(0,Math.min(w.exercises[ei].sets.length-1,Number(si)||0));
 w.exercises.forEach((e,i)=>e.expanded=i===ei);
 return true;
}
function setWorkoutFocus(ei,si=null,{deferCurrent=true,render=true}={}){
 const w=state.activeWorkout;
 if(!applyWorkoutFocusState(w,ei,si,{deferCurrent}))return false;
 saveActiveWorkout(true);
 if(render)renderWorkout();
 return true;
}
function syncWorkoutStickyOffsets(){
 const header=document.querySelector('header');
 const headerHeight=Math.max(0,Math.round(header?.getBoundingClientRect().height||0));
 document.documentElement.style.setProperty('--workout-sticky-top',headerHeight+'px');
}
function compactTargetText(e,ex,prev){
 const t=liveSetTarget(e,firstWorkingSetIndex(e),prev);
 if(exerciseMeasurementType(e.exerciseId,e.config)!=='reps')return targetBadgeText(t,ex,e.config);
 if(e.targetOverride)return exerciseLoadType(e.exerciseId,e.config)==='bodyweight'?`Target ${e.targetOverride.reps} bodyweight reps`:`Target ${e.targetOverride.weight} ${state.profile.unit} × ${e.targetOverride.reps}`;
 const type=exerciseLoadType(e.exerciseId,e.config);
 if(type==='bodyweight')return `${t.reps} reps · bodyweight`;
 if(type==='assistance')return `${t.weight} ${state.profile.unit} assistance × ${t.reps}`;
 if((Number(t.weight)||0)<=0)return `Choose starting weight · ${t.reps} reps`;
 return `${t.weight} ${state.profile.unit} × ${t.reps} target`;
}

let workoutIncomingExerciseCue=null,workoutSetAdvanceCue=null,workoutStructureNoticeTimer=null;
function workoutReducedMotion(){
 try{return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches}catch(e){return false}
}
function dismissWorkoutStructureNotice(){
 clearTimeout(workoutStructureNoticeTimer);workoutStructureNoticeTimer=null;
 const el=document.getElementById('workoutStructureNotice');if(!el)return;
 el.classList.remove('show');
 setTimeout(()=>el.remove(),180);
}
function showWorkoutStructureNotice(){
 if(!state.activeWorkout)return;
 document.getElementById('workoutStructureNotice')?.remove();
 clearTimeout(workoutStructureNoticeTimer);
 const el=document.createElement('div');
 el.id='workoutStructureNotice';
 el.className='workout-structure-toast';
 el.setAttribute('role','status');
 el.setAttribute('aria-live','polite');
 el.setAttribute('tabindex','0');
 el.innerHTML='<div class="workout-structure-toast-copy"><b>Workout modified</b><span>Your saved routine stays unchanged unless you update it when finishing.</span></div><span class="workout-structure-toast-close" aria-hidden="true">×</span><span class="workout-structure-toast-progress" aria-hidden="true"></span>';
 el.addEventListener('click',dismissWorkoutStructureNotice);
 el.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();dismissWorkoutStructureNotice()}});
 document.body.appendChild(el);
 requestAnimationFrame(()=>el.classList.add('show'));
 workoutStructureNoticeTimer=setTimeout(dismissWorkoutStructureNotice,5000);
}
SwoleCatRuntime.events.addEventListener('workout:structure-changed',()=>setTimeout(showWorkoutStructureNotice,0));

function queueWorkoutSetAdvanceCue(ei,si){
 if(workoutReducedMotion())return;
 workoutSetAdvanceCue={ei,si};
}
function applyWorkoutMotionCues(){
 const exerciseCue=workoutIncomingExerciseCue;
 if(exerciseCue){
   workoutIncomingExerciseCue=null;
   const stage=document.querySelector('#workout .focus-exercise-stage[data-exercise-index="'+exerciseCue.ei+'"]');
   if(stage){
     const cls='workout-exercise-enter-'+exerciseCue.direction;
     stage.classList.add(cls);
     setTimeout(()=>stage.classList.remove(cls),320);
   }
 }
 const setCue=workoutSetAdvanceCue;
 if(setCue){
   workoutSetAdvanceCue=null;
   const pill=document.querySelector('#workout .focus-set-pill.current');
   const card=document.querySelector('#workout .focus-set-card[data-set-index="'+setCue.si+'"]');
   if(pill)pill.classList.add('set-advance-pulse');
   if(card)card.classList.add('set-advance-settle');
   setTimeout(()=>{pill?.classList.remove('set-advance-pulse');card?.classList.remove('set-advance-settle')},520);
 }
}
let workoutViewportFocusQueued=false;
function queueWorkoutViewportFocus(){workoutViewportFocusQueued=true;}
function focusWorkoutViewportAfterAdvance(){
 if(!state.activeWorkout||document.activeElement?.matches?.('#workout .focus-set-card input.direct-number'))return;
 const shell=document.querySelector('#workout .focus-exercise-nav-shell');
 const action=document.querySelector('#workout .focus-workout-complete button, #workout .focus-set-card .complete-set');
 if(!shell||!action)return;
 const viewport=window.visualViewport,header=document.querySelector('header'),dock=document.querySelector('nav');
 const visibleTop=Math.max(0,Number(viewport?.offsetTop)||0,Number(header?.getBoundingClientRect().bottom)||0)+8;
 const dockTop=Number(dock?.getBoundingClientRect().top);
 const restTray=document.querySelector('#restTimer.resttimer.show');
 const restVisible=restTray&&!document.documentElement.classList.contains('workout-keyboard-active')&&
  !document.documentElement.classList.contains('keyboard-open');
 // Passive rest is recessed into the nav housing. It must never push the
 // Complete Set button upward. Only an intentionally expanded tray reserves room.
 // The user deliberately opens rest controls as an overlay, not a new
 // layout obstruction. Completing sets must never chase the lifted rail.
 const trayHeight=0;
 const visibleBottom=Math.min((Number(viewport?.offsetTop)||0)+(Number(viewport?.height)||window.innerHeight),
   dockTop>0?dockTop-trayHeight:Infinity)-12;
 // Keep the sticky exercise header, target, fields, and primary action together.
 // Do not jump on ordinary input changes or take away manual overview scrolling.
 const delta=Math.max(0,shell.getBoundingClientRect().top-visibleTop,action.getBoundingClientRect().bottom-visibleBottom);
 if(delta>5)window.scrollTo({top:Math.max(0,window.scrollY+Math.ceil(delta)),behavior:workoutReducedMotion()?'auto':'smooth'});
}
function renderWorkoutExerciseTransition(fromEi,toEi){
 if(workoutCounts().done>0)queueWorkoutViewportFocus();
 if(fromEi===toEi||workoutReducedMotion()){renderWorkout();return}
 const direction=toEi>fromEi?'forward':'back';
 if(typeof document.startViewTransition==='function'){
   const root=document.documentElement;
   root.dataset.workoutTransition=direction;
   let transition=null;
   try{transition=document.startViewTransition(()=>renderWorkout())}catch(e){delete root.dataset.workoutTransition;renderWorkout();return}
   Promise.resolve(transition?.finished).catch(()=>{}).finally(()=>{
     if(root.dataset.workoutTransition===direction)delete root.dataset.workoutTransition;
   });
   return;
 }
 workoutIncomingExerciseCue={ei:toEi,direction};
 renderWorkout();
}
function advanceFromCompletedExercise(ei){
 const w=state.activeWorkout;if(!w)return false;
 const e=w.exercises[ei],p=exerciseSetProgress(e);
 if(!p.complete)return false;
 e.expanded=false;
 w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei});
 const next=nextWorkoutExerciseIndex(ei,w);
 if(next>=0){
   w.focusExerciseIndex=next;w.focusSetIndex=workoutFirstIncompleteSetIndex(w.exercises[next]);
   w.deferredExerciseIndexes=w.deferredExerciseIndexes.filter(function(i){return i!==next});
   w.exercises.forEach(function(x,i){x.expanded=i===next});
   saveActiveWorkout();renderWorkoutExerciseTransition(ei,next);
 }else{
   stopRestTimer();w.focusExerciseIndex=ei;w.focusSetIndex=Math.max(0,e.sets.length-1);
   saveActiveWorkout();renderWorkout();showToast('All programmed sets complete');
 }
 return true;
}


function workoutExerciseFocusStatus(w,e,ei){
 const p=exerciseSetProgress(e),done=e.sets.filter(function(s){return s.done}).length;
 if(e.skipped)return {label:'Skipped',cls:'skipped'};
 if(p.complete)return {label:'Complete',cls:'complete'};
 if(ei===w.focusExerciseIndex)return {label:'Now',cls:'current'};
 if(workoutExerciseDeferred(ei,w))return {label:done?('Pending · '+done+'/'+e.sets.length):'Pending',cls:'pending'};
 if(done)return {label:done+'/'+e.sets.length+' done',cls:'pending'};
 return {label:'Up next',cls:'up-next'};
}
function nextWorkoutExerciseIndex(from,w){
 w=w||state.activeWorkout;if(!w||!w.exercises||!w.exercises.length)return -1;
 for(let step=1;step<=w.exercises.length;step++){
   const i=(from+step)%w.exercises.length,e=w.exercises[i];
   if(!e.skipped&&!exerciseSetProgress(e).complete)return i;
 }
 return -1;
}
function workoutExerciseNavigatorHtml(w,ei,workoutCoach=null,counts=null){
 const e=w.exercises[ei],ex=exById(e.exerciseId),p=exerciseSetProgress(e);
 counts=counts||workoutCounts();
 const percent=counts.total?Math.round(counts.done/counts.total*100):0;
 const rows=w.exercises.map(function(row,i){
   const rx=exById(row.exerciseId),status=workoutExerciseFocusStatus(w,row,i),rp=exerciseSetProgress(row);
   return '<button class="focus-nav-row '+status.cls+' '+(i===ei?'selected':'')+'" onclick="event.preventDefault();event.stopPropagation();selectWorkoutExercise('+i+')" '+(row.skipped?'disabled':'')+'>'+
    '<span class="focus-nav-index">'+(row.skipped?'–':rp.complete?'✓':i+1)+'</span>'+
    '<span class="focus-nav-copy"><b>'+esc(rx&&rx.name||'Exercise')+'</b><small>'+esc(status.label)+' · '+row.sets.filter(function(s){return s.done}).length+'/'+row.sets.length+' sets</small></span>'+
    '<span class="focus-nav-go">'+(i===ei?'●':'›')+'</span></button>';
 }).join('');
 const addRow='<button class="focus-nav-add" onclick="event.preventDefault();event.stopPropagation();openAddWorkoutExercise()" aria-label="Add exercise to this workout">'+
   '<span class="focus-nav-add-icon">＋</span><span class="focus-nav-copy"><b>Add exercise</b><small>Add another movement to today\'s workout</small></span><span class="focus-nav-go">›</span></button>';
 return '<div class="focus-exercise-nav-shell">'+
   '<details class="focus-exercise-nav"><summary>'+
   '<div class="focus-exercise-kicker-row"><div class="focus-exercise-position">EXERCISE '+(ei+1)+' OF '+w.exercises.length+'</div>'+
   '<div class="focus-session-mini-tools"><span class="focus-session-mini-count">'+counts.done+'/'+counts.total+' sets</span>'+
   (workoutCoach?'<button type="button" class="focus-session-note-link" onclick="event.preventDefault();event.stopPropagation();openFocusedSessionCoachNote()" aria-label="Read Coach session note">Session note</button>':'')+'</div></div>'+
   '<div class="focus-exercise-title-line"><span class="focus-exercise-name">'+esc(ex&&ex.name||'Exercise')+'</span>'+
   '<button type="button" class="focus-howto-inline" onclick="event.preventDefault();event.stopPropagation();openFocusedExerciseHowTo('+ei+')" aria-label="How to do '+esc(ex&&ex.name||'this exercise')+'" title="How to"><span aria-hidden="true">i</span></button></div>'+
   '<div class="focus-exercise-bottom-row"><div class="focus-exercise-meta">'+esc(p.complete?'Complete':workoutActiveSetText(e))+' · '+esc(ex&&ex.muscle||'')+' · '+workingSetIndexes(e).length+' working sets</div>'+
   '<span class="focus-nav-switch" aria-hidden="true">Switch exercise</span></div>'+
   '<div class="focus-exercise-overall-progress" role="progressbar" aria-label="Overall workout progress" aria-valuemin="0" aria-valuemax="'+counts.total+'" aria-valuenow="'+counts.done+'"><span style="width:'+percent+'%"></span></div>'+
   '</summary><div class="focus-nav-list">'+rows+addRow+'</div></details>'+
   '</div>';
}
function openFocusedSessionCoachNote(){
 const note=workoutCoachSignal();
 if(!state.activeWorkout||!note)return;
 openModal('Coach session note',
  '<div class="coachbox '+esc(note.level)+'"><div class="coach-text">'+esc(note.text)+'</div>'+
  (note.level==='reset'?'<div class="actions"><button class="btn small secondary" onclick="closeModal();applyLightSession()">Use a 7.5% lighter session</button></div>':'')+
  '</div><div class="actions" style="margin-top:16px"><button class="btn" onclick="closeModal()">Back to workout</button></div>');
}
function openFocusedExerciseHowTo(ei){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei],ex=e?exById(e.exerciseId):null;if(!w||!e||!ex)return;
 const focusExercise=Number(w.focusExerciseIndex),focusSet=Number(w.focusSetIndex);
 openModal(esc(ex.name)+' · How to',
  '<div class="focus-howto-scroll">'+
   '<div class="focus-howto-lead"><div class="eyebrow">FORM HELP // IN WORKOUT</div><div class="mini">Quickly check setup and execution, then close this sheet to return to the exact set you were logging.</div></div>'+
   '<div id="exerciseFormGuide"><div class="empty"><strong>Loading public form guide…</strong>Checking the source exercise library.</div></div>'+
  '</div>'+
  '<div class="focus-howto-footer"><button class="btn" onclick="closeModal()">Back to workout</button></div>',
  'modal-mode-focus-howto');
 const live=state.activeWorkout;
 if(live){live.focusExerciseIndex=focusExercise;live.focusSetIndex=focusSet}
 loadExerciseFormGuide(e.exerciseId);
}

function selectWorkoutExercise(ei){
 const w=state.activeWorkout;if(!w||!w.exercises||!w.exercises[ei]||w.exercises[ei].skipped)return;
 workoutSetEditSession=null;
 const current=normalizeWorkoutFocusState(w);
 const currentName=exById(w.exercises[current]&&w.exercises[current].exerciseId);
 const wasIncomplete=current!==ei&&current>=0&&!exerciseSetProgress(w.exercises[current]).complete&&!w.exercises[current].skipped;
 if(!setWorkoutFocus(ei,null,{deferCurrent:true,render:false}))return;
 saveActiveWorkout();renderWorkoutExerciseTransition(current,ei);
 if(wasIncomplete)showToast(((currentName&&currentName.name)||'Exercise')+' saved as pending');
}
function selectWorkoutSet(ei,si){
 const w=state.activeWorkout,set=w?.exercises?.[ei]?.sets?.[si];if(!w||!set)return;
 if(set.done){beginWorkoutSetEdit(ei,si);return}
 workoutSetEditSession=null;
 setWorkoutFocus(ei,si,{deferCurrent:false,render:false});
 saveActiveWorkout();renderWorkout();
}
function deferFocusedExercise(){
 const w=state.activeWorkout,ei=normalizeWorkoutFocusState(w);if(ei<0)return;
 const next=nextWorkoutExerciseIndex(ei,w);
 if(next<0){showToast('No other unfinished exercise');return}
 const ex=exById(w.exercises[ei].exerciseId),name=ex&&ex.name||'Exercise';
 setWorkoutFocus(next,null,{deferCurrent:true,render:false});
 saveActiveWorkout();renderWorkoutExerciseTransition(ei,next);showToast(name+' saved as pending');
}
function focusedSetRailHtml(e,ei,si){
 const setPills=e.sets.map(function(set,i){
   const editing=!!workoutSetEditTarget(ei,i),cls=editing?'done editing':set.done?'done':i===si?'current':'future';
   const aria=set.done?('Edit completed '+setDisplayLabel(e,i)):('Open '+setDisplayLabel(e,i));
   return '<button class="focus-set-pill '+cls+'" onclick="selectWorkoutSet('+ei+','+i+')" aria-label="'+esc(aria)+'" title="'+esc(set.done?'Tap to edit completed set':setDisplayLabel(e,i))+'">'+(set.done?'✓ ':'')+(i+1)+(editing?'<span class="focus-set-edit-mark" aria-hidden="true">✎</span>':'')+'</button>';
 }).join('');
 return '<div class="focus-set-rail" aria-label="Workout sets">'+setPills+
  '<button class="focus-set-add" onclick="addWorkoutSet('+ei+',\'working\')" aria-label="Add working set"><span aria-hidden="true">＋</span> Set</button></div>';
}
function openFocusedSetOptions(ei,si){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei],set=e&&e.sets&&e.sets[si];if(!e||!set)return;
 const type=setType(set);
 openModal(esc(setDisplayLabel(e,si))+' options',
  '<div class="notice">These are advanced set controls. Your live workout stays focused on logging weight, reps, and RIR.</div>'+
  '<div class="field" style="margin-top:12px"><label>Set type</label><select class="set-type-select" onchange="setWorkoutSetType('+ei+','+si+',this.value);closeModal();renderWorkout()">'+setTypeOptions(type)+'</select></div>'+
  '<div class="actions"><button class="btn secondary" onclick="moveWorkoutSet('+ei+','+si+',-1);closeModal()">Move earlier</button>'+
  '<button class="btn secondary" onclick="moveWorkoutSet('+ei+','+si+',1);closeModal()">Move later</button>'+
  '<button class="btn danger" onclick="removeWorkoutSet('+ei+','+si+');closeModal()">Remove set</button>'+
  (set.done?'<button class="btn secondary" onclick="reopenWorkoutSet('+ei+','+si+');closeModal()">Mark incomplete</button>':'')+
  '<button class="btn secondary" onclick="closeModal()">Done</button></div>');
}
function openFocusedExerciseMore(ei){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei],ex=e?exById(e.exerciseId):null;if(!e)return;
 const prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),target=liveSetTarget(e,firstWorkingSetIndex(e),prev),warmups=warmupGuide(target.weight,ex),superset=supersetMeta(ei),hasRemaining=workoutHasRemainingProgrammedWork(w);
 openModal(esc(ex&&ex.name||'Exercise')+' · More',
  '<div class="notice">Keep the live screen focused on logging. Everything here stays available when you need to change the exercise or the session.</div>'+
  '<div class="workout-more-section"><div class="eyebrow">EXERCISE</div><div class="actions">'+
  (warmups.length?'<button class="btn secondary" onclick="closeModal();openWarmupGuide('+ei+')">Warm-up guide</button>':'')+
  '<button class="btn secondary" onclick="closeModal();openTargetOverride('+ei+')">Override target</button>'+
  '<button class="btn secondary" onclick="closeModal();openSupersetPicker('+ei+')">⚡ '+(superset?('Superset '+superset.label):'Superset')+'</button>'+
  '<button class="btn secondary" onclick="addWorkoutSet('+ei+',\'working\');closeModal()">+ Working set</button>'+
  '<button class="btn danger" onclick="closeModal();toggleSkipWorkoutExercise('+ei+')">Skip exercise today</button></div></div>'+
  '<div class="field" style="margin-top:12px"><label>Exercise notes</label><textarea oninput="updateNotes('+ei+',this.value)" placeholder="Seat setting, grip, tempo, machine used...">'+esc(e.notes||'')+'</textarea></div>'+
  '<div class="workout-more-section"><div class="eyebrow">WORKOUT</div><div class="actions">'+
  '<button class="btn secondary" onclick="closeModal();openWorkoutStructureEditor()">Manage workout</button>'+
  (hasRemaining?'<button class="btn secondary" onclick="closeModal();finishWorkout()">Finish workout early</button>':'<button class="btn green" onclick="closeModal();finishWorkout()">Finish workout</button>')+
  '<button class="btn danger" onclick="closeModal();cancelWorkout()">Cancel workout</button></div></div>');
}
function focusedCoachTargetHtml(e,ei,ex,prev){
 const rec=workoutExerciseRecommendation(e.config,prev,e.exerciseId),coach=state.activeWorkout?.programPhase!=='deload'&&exerciseMeasurementType(e.exerciseId,e.config)==='reps'&&exerciseLoadType(e.exerciseId,e.config)==='external'?coachSignal(e.exerciseId,e.config):null;
 const firstWorking=firstWorkingSetIndex(e),firstTarget=liveSetTarget(e,firstWorking,prev),plateText=plateLoadText(firstTarget.weight,ex),compactTarget=compactTargetText(e,ex,prev);
 const measurement=exerciseMeasurementType(e.exerciseId,e.config);
 const title=e.targetOverride?targetBadgeText(firstTarget,ex,e.config):rec.headline;
 const detail=e.targetOverride?('Session-only '+(e.targetOverride.reason||'override')+'. Routine progression is unchanged.'):rec.detail;
 const previousLabel=measurement!=='reps'?(prev&&progressionSets(prev).length?'Last workout: '+setReference(prev,0,e.exerciseId,e.config):'First recorded '+(measurement==='duration'?'hold':'carry')):'';
 return '<details class="workout-guidance focus-guidance" '+(e.targetOverride?'open':'')+'><summary>'+
  '<div class="workout-guidance-copy"><div class="eyebrow">'+(measurement==='reps'?'COACH TARGET':'TODAY\'S TARGET')+'</div><div class="workout-guidance-title">'+esc(measurement==='reps'?title:compactTarget)+'</div>'+
  '<div class="workout-guidance-meta">'+esc(measurement==='reps'?((coach&&coach.title)||compactTarget)+' · '+(e.config.restSeconds||120)+'s rest':previousLabel+' · '+(e.config.restSeconds||120)+'s suggested rest')+'</div></div><span class="workout-guidance-more">Why</span></summary>'+
  '<div class="workout-guidance-detail"><div class="mini">'+esc(detail)+'</div>'+
  (coach?'<div class="mini guidance-coach-copy"><b>'+esc(coach.title)+':</b> '+esc(coach.text)+'</div>':'')+
  (plateText?'<div class="plates">🏋 '+esc(plateText)+'</div>':'')+
  (coach&&coach.canReset&&!e.targetOverride?'<div class="actions compact-guidance-action"><button class="btn small secondary" onclick="applyCoachReset('+ei+')">Apply '+coach.resetPercent+'% reset for today</button></div>':'')+
  '</div></details>';
}
// The hold stopwatch records an actual duration, never a prescribed target.
// It is transient, pauses if the app becomes hidden, and never auto-completes a set.
let workoutHoldClock=null;
function workoutHoldTimerMatches(ei,si){
 const clock=workoutHoldClock,w=state.activeWorkout,e=w?.exercises?.[ei];
 return !!clock&&clock.workout===w&&clock.exercise===e&&clock.exerciseId===e?.exerciseId&&clock.set===e?.sets?.[si];
}
function holdTimerDisplay(ei,si){
 const elapsed=workoutHoldTimerMatches(ei,si)?Math.max(0,(Date.now()-workoutHoldClock.startedAt)/1000+workoutHoldClock.elapsed):0;
 const seconds=Math.floor(elapsed);return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
function paintWorkoutHoldTimer(){
 const el=document.getElementById('workoutHoldTimerReadout');
 if(el&&workoutHoldClock)el.textContent=holdTimerDisplay(workoutHoldClock.ei,workoutHoldClock.si);
}
function stopWorkoutHoldTimer(record=true){
 const clock=workoutHoldClock;if(!clock)return false;
 clearInterval(clock.interval);workoutHoldClock=null;
 const w=state.activeWorkout,e=clock.exercise,set=clock.set;
 // Only the original movement/set can receive this measured time, even after reordering.
 if(record&&w===clock.workout&&w.exercises.includes(e)&&e.exerciseId===clock.exerciseId&&e.sets.includes(set)&&!set.done){
  const actual=Math.max(0,Math.round((clock.elapsed+(Date.now()-clock.startedAt)/1000)*10)/10);
  if(actual>0){set.durationSeconds=actual;set.metricRecorded=true;set.pr='';saveActiveWorkout()}
 }
 paintWorkoutHoldTimer();return true;
}
function toggleWorkoutHoldTimer(ei,si){
 const e=state.activeWorkout?.exercises?.[ei],set=e?.sets?.[si];
 if(!e||!set||set.done||exerciseMeasurementType(e.exerciseId,e.config)!=='duration')return;
 if(workoutHoldTimerMatches(ei,si)){
  stopWorkoutHoldTimer(true);renderWorkout();return;
 }
 if(workoutHoldClock)stopWorkoutHoldTimer(true);
 workoutHoldClock={ei,si,workout:state.activeWorkout,exercise:e,exerciseId:e.exerciseId,set,startedAt:Date.now(),elapsed:0,interval:setInterval(paintWorkoutHoldTimer,200)};
 renderWorkout();
}
function repeatPreviousWorkoutSet(ei,si){
 const e=state.activeWorkout?.exercises?.[ei],set=e?.sets?.[si];
 const old=workoutMetricPreviousSet(e,si);if(!set||set.done||!old)return;
 if(workoutHoldClock)stopWorkoutHoldTimer(true);
 const measurement=exerciseMeasurementType(e.exerciseId,e.config);
 set.weight=Number(old.weight)||0;set.weightEntered=old.weightEntered!==false;
 if(measurement==='duration')set.durationSeconds=Number(old.durationSeconds)||0;
 else if(measurement==='distance')set.distanceMeters=Number(old.distanceMeters)||0;
 else {set.reps=Number(old.reps)||0;set.rir=old.rir??''}
 if(measurement!=='reps')set.metricRecorded=true;
 set.pr='';saveActiveWorkout();renderWorkout();showToast('Previous set values copied. Complete when ready.');
}
function guardWorkoutHoldClockVisibility(){
 if(document.visibilityState==='hidden')stopWorkoutHoldTimer(true);
}
document.addEventListener('visibilitychange',guardWorkoutHoldClockVisibility);

function focusedSetCardHtml(e,ei,si,ex,prev){
 const base=e.sets[si],edit=workoutSetEditTarget(ei,si),set=edit?edit.draft:base;
 const type=setType(set),wi=workingSetOrdinal(e,si),target=liveSetTarget(e,si,prev);
 const measurement=exerciseMeasurementType(e.exerciseId,e.config),loadType=exerciseLoadType(e.exerciseId,e.config);
 const lastSet=workoutMetricPreviousSet(e,si);
 const reference=type==='working'?setReference(prev,wi,e.exerciseId,e.config):'Not used for progression';
 const recentLabel=lastSet?'Last set today: '+setMeasurementText(e,lastSet)+(loadType!=='bodyweight'&&Number(lastSet.weight)>0?' @ '+lastSet.weight+' '+state.profile.unit:''):'';
 const plateText=measurement==='reps'?plateLoadText(set.weight||target.weight,ex):'';
 const increment=Math.max(.25,Number(e.config.increment||state.settings.defaultIncrement||5));
 const options=[0,1,2,3,4,5].map(v=>'<option value="'+v+'" '+(String(set.rir)===String(v)?'selected':'')+'>'+v+'</option>').join('');
 const recorded=measurement==='reps'||set.done||set.metricRecorded===true;
 function numericField(label,key,value,step,mode='decimal'){
  let displayed=key==='weight'?displaySetWeightValue(value):key==='distanceMeters'?compactMetricNumber(distanceFromMeters(value)):value;
  if((key==='durationSeconds'||key==='distanceMeters')&&!recorded)displayed='';
  const quoted='&quot;'+key+'&quot;';
  return '<div class="live-input-wrap numeric-entry"><label>'+esc(label)+'</label><div class="numeric-stepper">'+
   '<button class="numeric-step-btn" aria-label="decrease '+esc(label)+'" onclick="changeSetValue('+ei+','+si+','+quoted+','+(-step)+')">−</button>'+
   '<input class="direct-number" type="number" inputmode="'+mode+'" enterkeyhint="done" step="'+(key==='reps'?1:key==='weight'?.25:.1)+'" min="0" value="'+displayed+'" placeholder="'+esc(label)+'" onfocus="workoutNumberFocus(this)" onclick="workoutNumberFocus(this)" oninput="updateSet('+ei+','+si+','+quoted+',this.value)" '+(key==='weight'&&!edit?'onblur="commitFirstExerciseWeightAutofill('+ei+','+si+')"':'')+' aria-label="'+key+'">'+
   '<button class="numeric-step-btn" aria-label="increase '+esc(label)+'" onclick="changeSetValue('+ei+','+si+','+quoted+','+step+')">+</button></div></div>';
 }
 let loadField='';
 if(loadType!=='bodyweight'){
  const label=measurement==='distance'?carryLoadLabel(ex)+' ('+state.profile.unit+')':(loadType==='assistance'?'Assistance':ex?.equipment==='bodyweight'?'Added weight':'Weight')+' ('+state.profile.unit+')';
  loadField=numericField(label,'weight',set.weight,increment);
 }
 const measureLabel=measurement==='duration'?'Actual hold (seconds)':measurement==='distance'?'Actual distance ('+distanceUnitLabel()+')':'Reps';
 const measureField=measurement==='duration'
  ?numericField(measureLabel,'durationSeconds',set.durationSeconds||0,5)
  :measurement==='distance'
  ?numericField(measureLabel,'distanceMeters',set.distanceMeters||0,distanceUnitLabel()==='ft'?5:2.5)
  :numericField(measureLabel,'reps',set.reps,1,'numeric');
 const metricHint=measurement==='reps'?'':'<div class="metric-logging-hint">Suggested target is shown above. Enter what you actually '+(measurement==='duration'?'held':'traveled')+'.</div>';
 const timer=measurement==='duration'&&!edit?'<div class="hold-timer-panel">'+
   '<div class="hold-timer-display"><span class="hold-timer-caption">Hold stopwatch</span><strong id="workoutHoldTimerReadout">'+esc(holdTimerDisplay(ei,si))+'</strong></div>'+
   '<button class="btn hold-timer-action" id="workoutHoldTimerButton" onclick="toggleWorkoutHoldTimer('+ei+','+si+')">'+(workoutHoldTimerMatches(ei,si)?'Stop · Save time':'Start hold')+'</button>'+
   '</div>':'';
 const repeat=lastSet&&!edit&&!base.done?'<button class="repeat-previous-set" onclick="repeatPreviousWorkoutSet('+ei+','+si+')">↻ Repeat previous set values</button>':'';
 const measureMode=measurement==='reps'?(loadType==='bodyweight'?' is-bodyweight':''):' is-metric'+(loadField?' is-loaded':' is-unloaded');
 return '<div class="focus-set-card set-card type-'+type+' '+(base.done?'completed ':'')+(edit?'editing':'')+'" data-set-index="'+si+'">'+
  '<div class="focus-set-head"><div><div class="exercise-kicker">'+esc(setDisplayLabel(e,si))+' · '+(si+1)+' OF '+e.sets.length+'</div>'+
  '<div class="focus-set-reference">'+(type==='working'?(reference==='No comparable prior set'?'First recorded session for this exercise':'Last workout: '+esc(reference)):'Not used for progression')+'</div>'+
  (recentLabel?'<div class="focus-set-today">'+esc(recentLabel)+'</div>':'')+'</div>'+
  (edit?'<button class="focus-set-edit-cancel" onclick="cancelWorkoutSetEdit()">Cancel</button>':'<button class="focus-set-options" onclick="openFocusedSetOptions('+ei+','+si+')" aria-label="Set options">•••</button>')+'</div>'+
  (edit?'<div class="focus-set-edit-banner"><b>Editing completed set</b><span>Adjust your actual logged values, then update this set.</span></div>':'')+
  (type==='working'?'<div class="focus-set-target"><span class="set-target">'+esc(targetBadgeText(target,ex,e.config))+'</span>'+(loadType==='bodyweight'?'<span class="metric-bodyweight-chip">Bodyweight</span>':'')+'</div>':'<div class="set-nonprogress-note">'+esc(setProgressionNote(type))+'</div>')+
  metricHint+
  '<div class="live-entry'+measureMode+'">'+loadField+measureField+
  (measurement==='reps'?'<div class="live-input-wrap rir-small"><div class="input-label-row"><label>RIR</label></div><select onchange="updateSet('+ei+','+si+',&quot;rir&quot;,this.value)"><option value="">—</option>'+options+'</select></div>':'')+'</div>'+
  timer+repeat+
  (plateText?'<div class="plates">'+esc(plateText)+'</div>':'')+
  (edit?'<button class="complete-set update-set" onclick="commitWorkoutSetEdit()">Update Set</button>':'<button class="complete-set '+(base.done?'done':'')+'" onclick="'+(base.done?('beginWorkoutSetEdit('+ei+','+si+')'):('toggleSet('+ei+','+si+')'))+'">'+(base.done?'Edit Set':'Complete Set')+'</button>')+
  (!edit&&base.pr?'<div class="pr-banner"><span class="inline-pr-mark">PR</span> '+esc(base.pr)+'</div>':'')+'</div>';
}
function focusedExerciseCanvasHtml(w,ei,workoutCoach=null,counts=null){
 const e=w.exercises[ei],ex=exById(e.exerciseId),prev=previousExercise(e.exerciseId,state.activeWorkout?.programId||null,e.config),si=workoutFocusedSetIndex(w),prog=exerciseSetProgress(e),superset=supersetMeta(ei);
 const next=nextWorkoutExerciseIndex(ei,w),allDone=!workoutHasRemainingProgrammedWork(w);
 return '<div class="focus-exercise-stage" data-exercise-index="'+ei+'">'+workoutExerciseNavigatorHtml(w,ei,workoutCoach,counts)+
  '<div id="workoutExercise-'+ei+'" class="focus-exercise-canvas tone-'+(ei%4)+' '+(prog.complete?'complete-block':'')+'">'+
  '<div class="focus-exercise-actions"><button class="btn secondary" onclick="openWorkoutSubstitute('+ei+')">⇄ Substitute</button>'+
  '<button class="btn secondary focus-more-btn" onclick="openFocusedExerciseMore('+ei+')">More ···</button></div>'+
  focusedCoachTargetHtml(e,ei,ex,prev)+
  (superset?supersetFlowHtml(w,ei,si):'')+
  focusedSetRailHtml(e,ei,si)+focusedSetCardHtml(e,ei,si,ex,prev)+
  (allDone?'<div class="focus-workout-complete"><div><div class="eyebrow">SESSION READY</div><b>All programmed sets complete.</b></div><button class="btn green" onclick="finishWorkout()">Finish Workout</button></div>':
   (prog.complete&&next>=0?'<div class="focus-exercise-footer"><button class="btn secondary" onclick="deferFocusedExercise()">Go to unfinished exercise</button></div>':''))+
  '</div></div>';
}

let workoutKeyboardAnchorBound=false,workoutKeyboardAnchorTimer=null;
let workoutKeyboardDockBound=false;
function bindWorkoutKeyboardDock(){
 if(workoutKeyboardDockBound)return;
 workoutKeyboardDockBound=true;
 document.addEventListener('focusin',function(event){
  if(event.target?.matches?.('#workout .focus-set-card input.direct-number'))
   document.documentElement.classList.add('workout-keyboard-active');
 });
 document.addEventListener('focusout',function(event){
  if(!event.target?.matches?.('#workout .focus-set-card input.direct-number'))return;
  setTimeout(function(){
   if(!document.activeElement?.matches?.('#workout .focus-set-card input.direct-number'))
    document.documentElement.classList.remove('workout-keyboard-active');
  },80);
 });
}
function anchorFocusedWorkoutSet(behavior='auto'){
 const card=document.querySelector('.focus-set-card');if(!card)return;
 const header=Math.max(0,Math.round((document.querySelector('header')&&document.querySelector('header').getBoundingClientRect().height)||0));
 const nav=Math.max(0,Math.round((document.querySelector('.focus-exercise-nav')&&document.querySelector('.focus-exercise-nav').getBoundingClientRect().height)||0));
 const top=Math.max(0,window.scrollY+card.getBoundingClientRect().top-header-nav-10);
 window.scrollTo({top:top,behavior:behavior});
}
function bindWorkoutKeyboardAnchor(){
 bindWorkoutKeyboardDock();
 if(workoutKeyboardAnchorBound||!window.visualViewport)return;
 workoutKeyboardAnchorBound=true;
 window.visualViewport.addEventListener('resize',function(){
   if(workoutKeyboardAnchorTimer!==null){clearTimeout(workoutKeyboardAnchorTimer);workoutKeyboardAnchorTimer=null;}
   const active=document.activeElement,workout=state.activeWorkout;
   if(!active||!active.closest||!active.closest('.focus-set-card')||activeViewId()!=='workout')return;
   workoutKeyboardAnchorTimer=setTimeout(function(){
     workoutKeyboardAnchorTimer=null;
     if(active.isConnected&&document.activeElement===active&&state.activeWorkout===workout&&activeViewId()==='workout')anchorFocusedWorkoutSet('auto');
   },70);
 });
}
function workoutNumberFocus(el){
 document.documentElement.classList.add('workout-keyboard-active');
 smartNumberFocus(el);
 setTimeout(function(){
   if(!el.isConnected||document.activeElement!==el||activeViewId()!=='workout')return;
   anchorFocusedWorkoutSet('smooth');
 },220);
}


function renderWorkout(){
 document.documentElement.classList.remove('workout-keyboard-active');
 const w=state.activeWorkout;
 if(workoutHoldClock){
  const same=w&&workoutHoldTimerMatches(Number(w.focusExerciseIndex),Number(w.focusSetIndex))&&Number(w.focusExerciseIndex)===workoutHoldClock.ei&&Number(w.focusSetIndex)===workoutHoldClock.si;
  if(!same)stopWorkoutHoldTimer(true);
 }
 if(!w){document.getElementById('workoutArea').innerHTML='<div class="empty">No active workout.</div>';return;}
 const focus=normalizeWorkoutFocusState(w);
 const counts=workoutCounts(),pct=counts.total?Math.round(counts.done/counts.total*100):0,workoutCoach=workoutCoachSignal();
 let html='<div class="focus-session-strip">'+
  '<div class="focus-session-primary"><span class="focus-session-label"><span class="active-pulse"></span>'+(w.programPhase==='deload'?'DELOAD':'ACTIVE')+'</span><b class="focus-session-name" title="'+escAttr(w.routineName)+'">'+esc(w.routineName)+'</b></div>'+
  '<div class="focus-session-stats"><span>'+counts.done+'/'+counts.total+' sets</span><span>'+pct+'%</span><span>'+workoutElapsed()+'</span></div></div>'+
  '<div class="focus-session-progress"><div style="width:'+pct+'%"></div></div>';
 if(w.programPhase==='deload')html+='<div class="workout-deload-note"><b>☾ Deload week · intentionally lighter training</b><span>Fewer working sets and controlled reps. Your normal progression targets are preserved for the next training week. You can adjust today\'s sets.</span></div>';
 if(workoutCoach)html+='<details class="focus-session-coach"><summary>Coach session note</summary><div class="coachbox '+workoutCoach.level+'"><div class="coach-text">'+esc(workoutCoach.text)+'</div>'+
  (workoutCoach.level==='reset'?'<div class="actions"><button class="btn small secondary" onclick="applyLightSession()">Use a 7.5% lighter session</button></div>':'')+'</div></details>';
 html+=focus>=0?focusedExerciseCanvasHtml(w,focus,workoutCoach,counts):'<div class="empty">No available exercise.</div>';
 document.getElementById('workoutArea').innerHTML=html;
 bindWorkoutKeyboardAnchor();
 applyWorkoutMotionCues();
 requestAnimationFrame(syncWorkoutStickyOffsets);
 if(workoutViewportFocusQueued){
  workoutViewportFocusQueued=false;
  requestAnimationFrame(()=>requestAnimationFrame(focusWorkoutViewportAfterAdvance));
 }
}

const firstExerciseWeightSeedTimers=new Map();
function exerciseHasLoggedWeightHistory(exerciseId){
 return derivedSessionData().loggedExerciseIds.has(exerciseId);
}
function paintWorkoutSetWeight(ei,si){
 const set=state.activeWorkout?.exercises?.[ei]?.sets?.[si];if(!set)return;
 const card=document.querySelector(`#workoutExercise-${ei} .set-card[data-set-index="${si}"]`);
 const input=card?.querySelector('input[aria-label="weight"]');
 if(input&&document.activeElement!==input)input.value=displaySetWeightValue(set.weight);
}
function applyFirstExerciseWeightAutofill(ei,sourceSi){
 const e=state.activeWorkout?.exercises?.[ei],source=e?.sets?.[sourceSi];
 if(e&&exerciseLoadType(e.exerciseId,e.config)==='bodyweight')return false;
 if(!e||!source||e.firstWeightAutofillDone)return false;
 if(exerciseHasLoggedWeightHistory(e.exerciseId))return false;
 if(!isProgressionSet(source))return false;
 const weight=Number(source.weight)||0;
 if(!(weight>0))return false;
 const targets=[];
 e.sets.forEach((set,si)=>{
   if(si===sourceSi||!isProgressionSet(set)||set.done)return;
   if(!(Number(set.weight)>0)){
     set.weight=weight;
     set.pr='';
     targets.push(si);
   }
 });
 e.firstWeightAutofillDone=true;
 if(targets.length){
   targets.forEach(si=>paintWorkoutSetWeight(ei,si));
   saveActiveWorkoutWithoutExtendingPendingSave();
 }
 return targets.length>0;
}
function scheduleFirstExerciseWeightAutofill(ei,si,delay=250){
 const e=state.activeWorkout?.exercises?.[ei],set=e?.sets?.[si];
 if(!e||!set||e.firstWeightAutofillDone||exerciseHasLoggedWeightHistory(e.exerciseId)||!isProgressionSet(set))return;
 const workout=state.activeWorkout,key=String(ei);
 clearTimeout(firstExerciseWeightSeedTimers.get(key));
 firstExerciseWeightSeedTimers.set(key,setTimeout(()=>{
   firstExerciseWeightSeedTimers.delete(key);
   // A delayed input event must never seed a replacement exercise or workout.
   if(state.activeWorkout!==workout||workout.exercises[ei]!==e||e.sets[si]!==set)return;
   const card=document.querySelector(`#workoutExercise-${ei} .set-card[data-set-index="${si}"]`);
   const input=card?.querySelector('input[aria-label="weight"]');
   if(input&&document.activeElement===input)return;
   applyFirstExerciseWeightAutofill(ei,si);
 },delay));
}
function commitFirstExerciseWeightAutofill(ei,si){
 const key=String(ei);
 clearTimeout(firstExerciseWeightSeedTimers.get(key));
 firstExerciseWeightSeedTimers.delete(key);
 return applyFirstExerciseWeightAutofill(ei,si);
}
function updateSet(ei,si,k,v){
 const edit=workoutSetEditTarget(ei,si),s=edit?edit.draft:state.activeWorkout?.exercises?.[ei]?.sets?.[si];
 if(!s)return;
 if(k==='durationSeconds'&&workoutHoldClock)stopWorkoutHoldTimer(false);
 if(k==='rir')s[k]=(v===''?'':Math.max(0,+v||0));
 else if(k==='distanceMeters')s[k]=v===''?0:Math.max(0,distanceToMeters(Number(v)||0));
 else s[k]=(v===''?0:Math.max(0,+v||0));
 if(k==='durationSeconds'||k==='distanceMeters')s.metricRecorded=v!==''&&Number(v)>0;
 if(k==='weight')s.weightEntered=v!=='';
 if(k!=='rir')s.pr='';
 if(edit)return;
 saveActiveWorkout(true,false);
 if(k==='weight')scheduleFirstExerciseWeightAutofill(ei,si);
}
function toggleSet(ei,si){
 const w=state.activeWorkout,e=w?.exercises?.[ei],set=e?.sets?.[si];
 if(!set)return;
 const measurement=exerciseMeasurementType(e.exerciseId,e.config);
 if(!set.done&&measurement==='duration'&&workoutHoldTimerMatches(ei,si))stopWorkoutHoldTimer(true);
 if(!set.done&&actualMetricValue(e,set)<=0){
  showToast(measurement==='duration'?'Measure or enter your actual hold time first':measurement==='distance'?'Enter the distance you actually traveled':'Enter completed repetitions first');
  return;
 }
 if(!set.done&&measurement==='distance'&&exerciseLoadType(e.exerciseId,e.config)==='external'&&!set.weightEntered&&!(Number(set.weight)>0)){
  showToast('Enter the weight carried, including 0 if intentionally unloaded');return;
 }
 set.done=!set.done;w.focusExerciseIndex=ei;
 if(set.done){
  queueWorkoutViewportFocus();
   set.pr=isProgressionSet(set)?detectPR(e.exerciseId,set):'';
   haptic(set.pr?[35,40,70]:25);
   if(isProgressionSet(set)&&advanceSupersetAfterSet(ei,si))return;
   if(workoutHasRemainingProgrammedWork())startRestTimer(e.config.restSeconds||120);else stopRestTimer();
   if(advanceFromCompletedExercise(ei))return;
   w.focusSetIndex=workoutFirstIncompleteSetIndex(e);
   queueWorkoutSetAdvanceCue(ei,w.focusSetIndex);
 }else{
   set.pr='';w.focusSetIndex=si;
   w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei});
   w.exercises.forEach(function(x,i){x.expanded=i===ei});
 }
 saveActiveWorkout();renderWorkout();
}
function updateNotes(ei,v){state.activeWorkout.exercises[ei].notes=v;saveActiveWorkout(true,false);}
let restInterval=null,restLeft=0,restDeadlineMs=null;
function workoutHasRemainingProgrammedWork(w=state.activeWorkout){
 return !!w?.exercises?.some(e=>!e.skipped&&(e.sets||[]).some(s=>!s.done));
}
let restNotchClearanceFrame=0;
function syncRestDockHousing(){
 const nav=document.querySelector('nav'),box=document.getElementById('restTimer');
 const svg=document.getElementById('restNavHousing');
 const fill=document.getElementById('restNavHousingFill');
 const contour=document.getElementById('restNavHousingContour');
 if(!nav||!box||!svg||!fill||!contour||!nav.classList.contains('rest-notch-integrated'))return;
 const width=nav.getBoundingClientRect().width;
 if(!Number.isFinite(width)||width<120)return;
 // One contour owns the entire nav rail and the raised countdown crest.
 // Reuse existing notch geometry, rather than moving or resizing the timer.
 const notchWidth=box.offsetWidth||parseFloat(window.getComputedStyle(box).width)||154;
 const notchHeight=box.offsetHeight||parseFloat(window.getComputedStyle(box).height)||35;
 const recess=parseFloat(box.style.getPropertyValue('--rest-notch-recess'))||17;
 const rise=Math.max(3,Math.min(150,Math.round(notchHeight-recess)));
 const center=width/2,left=center-notchWidth/2,right=center+notchWidth/2;
 const a=Math.max(4,left-20),b=Math.min(width-4,right+20);
 const fmt=n=>Math.round(n*10)/10;
 const edge='M 0 '+rise+' L '+fmt(a)+' '+rise+
  ' C '+fmt(left-8)+' '+rise+' '+fmt(left-10)+' 1 '+fmt(left+4)+' 1'+
  ' L '+fmt(right-4)+' 1'+
  ' C '+fmt(right+10)+' 1 '+fmt(right+8)+' '+rise+' '+fmt(b)+' '+rise+
  ' L '+fmt(width)+' '+rise;
 const bottom=rise+7;
 const shape=edge+' L '+fmt(width)+' '+bottom+' L 0 '+bottom+' Z';
 svg.setAttribute('viewBox','0 0 '+fmt(width)+' '+bottom);
 svg.style.setProperty('--rest-housing-rise',rise+'px');
 fill.setAttribute('d',shape);
 contour.setAttribute('d',edge);
}
function syncRestNotchSeam(){
 const box=document.getElementById('restTimer'),nav=document.querySelector('nav'),root=document.documentElement;
 if(!nav)return;
 const visible=!!box?.classList.contains('show')&&!root.classList.contains('workout-keyboard-active')&&
  !root.classList.contains('keyboard-open');
 // One complete full-width rail lifts rigidly; the notch geometry never
 // changes when the controls open. The five nav buttons remain stationary.
 nav.classList.toggle('rest-notch-integrated',visible);
 nav.classList.toggle('rest-rail-raised',visible&&box.classList.contains('expanded'));
 if(visible)syncRestDockHousing();
}
function syncRestNotchClearance(){
 const box=document.getElementById('restTimer'),nav=document.querySelector('nav');
 if(!box||!nav)return;
 if(!box.classList.contains('show')){
  box.classList.remove('rest-notch-obstructed');
  syncRestNotchSeam();return;
 }
 const navRect=nav.getBoundingClientRect();
 const centerGlyph=nav.querySelector('[data-go="exercises"] .nav-glyph');
 const glyphTop=Number(centerGlyph?.getBoundingClientRect().top);
 const maxRecess=Number.isFinite(glyphTop)?Math.max(0,glyphTop-navRect.top-5):17;
 // The rest countdown stays pinned while the user reviews their workout.
 // No action-position-based hiding, sliding, or scrolling on scroll events.
 const recess=Math.min(17,maxRecess);
 box.classList.remove('rest-notch-obstructed');
 box.style.setProperty('--rest-notch-recess',Math.round(recess)+'px');
 syncRestNotchSeam();
}
function queueRestNotchClearance(){
 if(restNotchClearanceFrame)return;
 restNotchClearanceFrame=requestAnimationFrame(()=>{
  restNotchClearanceFrame=0;
  syncRestTimerDock();
  syncRestNotchClearance();
 });
}
function syncRestTimerDock(){
 const nav=document.querySelector('nav');if(!nav)return;
 const root=document.documentElement,rect=nav.getBoundingClientRect();
 root.style.setProperty('--rest-nav-height',Math.max(58,Math.round(rect.height||0))+'px');
 root.style.setProperty('--rest-nav-offset',Math.max(0,Math.round(window.innerHeight-rect.top))+'px');
 root.style.setProperty('--rest-nav-center',Math.round(rect.left+rect.width/2)+'px');
 root.style.setProperty('--rest-nav-width',Math.round(rect.width)+'px');
}
window.addEventListener('resize',queueRestNotchClearance,{passive:true});
window.visualViewport?.addEventListener('resize',queueRestNotchClearance,{passive:true});
window.addEventListener('scroll',queueRestNotchClearance,{passive:true});
function paintRestTimer(){
 const box=document.getElementById('restTimer'),txt=document.getElementById('restTimerText');
 const m=Math.floor(restLeft/60),s=String(Math.max(0,restLeft%60)).padStart(2,'0'),time=`${m}:${s}`;
 if(box&&txt)txt.textContent=time;
 const homeTxt=document.getElementById('homeActiveRestText');
 if(homeTxt)homeTxt.textContent=time;
}
function syncRestTrayControls(){
 const box=document.getElementById('restTimer');if(!box)return;
 const expanded=box.classList.contains('show')&&box.classList.contains('expanded');
 const main=box.querySelector('.rest-main'),actions=box.querySelector('.rest-actions');
 main?.setAttribute('aria-expanded',String(expanded));
 main?.setAttribute('aria-label',expanded?'Hide rest timer controls':'Show rest timer controls');
 actions?.setAttribute('aria-hidden',String(!expanded));
 actions?.querySelectorAll('button').forEach(button=>{button.tabIndex=expanded?0:-1});
 syncRestNotchSeam();
}
function toggleRestTimerExpanded(){
 const box=document.getElementById('restTimer');if(!box?.classList.contains('show'))return;
 box.classList.toggle('expanded');
 // The entire nav contour and the countdown translate together. Buttons
 // appear beneath the lifted crest. Overlaying workout content while expanded
 // is intentional: never shift the user's carefully positioned workout.
 syncRestTrayControls();
 if(!box.classList.contains('expanded'))queueRestNotchClearance();
}
function startRestTimer(seconds){
 stopRestTimer();
 if(!workoutHasRemainingProgrammedWork())return;
 const requested=Number(seconds);
 restLeft=Math.max(0,Math.ceil(Number.isFinite(requested)&&requested!==0?requested:120));
 if(!restLeft)return;
 restDeadlineMs=Date.now()+restLeft*1000;
 syncRestTimerDock();
 const box=document.getElementById('restTimer');
 box?.classList.remove('expanded','rest-notch-obstructed');
 box?.classList.add('show');syncRestTrayControls();paintRestTimer();
 queueRestNotchClearance();
 restInterval=setInterval(refreshRestCountdown,1000);
}
function refreshRestCountdown(){
 if(restDeadlineMs===null)return;
 restLeft=Math.max(0,Math.ceil((restDeadlineMs-Date.now())/1000));
 paintRestTimer();
 if(restLeft===0){stopRestTimer();haptic([120,80,120]);}
}
function adjustRestTimer(delta){
 if(restDeadlineMs===null||!Number.isFinite(Number(delta)))return;
 if(restDeadlineMs<=Date.now()){refreshRestCountdown();return;}
 restDeadlineMs+=Number(delta)*1000;
 restLeft=Math.max(0,Math.ceil((restDeadlineMs-Date.now())/1000));
 paintRestTimer();if(restLeft===0)stopRestTimer();
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshRestCountdown();});
window.addEventListener('pageshow',refreshRestCountdown);
function stopRestTimer(){
 if(restInterval)clearInterval(restInterval);restInterval=null;restLeft=0;restDeadlineMs=null;
 const box=document.getElementById('restTimer');box?.classList.remove('show','expanded','rest-notch-obstructed');
 syncRestTrayControls();
}
function cancelWorkout(){
 const w=state.activeWorkout;if(!w)return;
 confirmAction('Cancel active workout?','This deletes the autosaved active workout draft. Completed workout history is not affected.',()=>{
   if(state.activeWorkout!==w)return;
   const previousMeta=cloneData(state.meta);
   state.activeWorkout=null;
   if(!save()){
     state.activeWorkout=w;state.meta=previousMeta;
     updateActiveWorkoutChrome();renderWorkout();
     openModal('Workout not cancelled','<div class="notice">Local storage could not save this cancellation. Your workout is still active.</div><div class="actions"><button class="btn danger" onclick="cancelWorkout()">Retry cancellation</button><button class="btn secondary" onclick="closeModal()">Keep working out</button></div>');
     return;
   }
   stopRestTimer();stopWorkoutHoldTimer(false);workoutSetEditSession=null;
   updateActiveWorkoutChrome();releaseWakeLock();go('home',{resetHistory:true});showToast('Active workout cancelled');
 });
}

function unfinishedWorkoutExercises(w){
 w=w||state.activeWorkout;if(!w)return [];
 return w.exercises.map(function(e,ei){
   const undone=(e.sets||[]).filter(function(s){return !s.done}).length;
   const done=(e.sets||[]).length-undone;
   return {e:e,ei:ei,done:done,total:(e.sets||[]).length,undone:undone};
 }).filter(function(row){return !row.e.skipped&&row.undone>0});
}
function focusUnfinishedWorkoutExercise(ei){
 const w=state.activeWorkout,from=normalizeWorkoutFocusState(w);
 closeModal();setWorkoutFocus(ei,null,{deferCurrent:false,render:false});saveActiveWorkout();renderWorkoutExerciseTransition(from,ei);
 const ex=exById(state.activeWorkout.exercises[ei].exerciseId);showToast('Back to '+((ex&&ex.name)||'unfinished exercise'));
}
function skipUnfinishedWorkoutExercise(ei){
 const w=state.activeWorkout,e=w&&w.exercises&&w.exercises[ei];if(!e)return;
 e.skipped=true;w.deferredExerciseIndexes=(w.deferredExerciseIndexes||[]).filter(function(i){return i!==ei});
 normalizeWorkoutFocusState(w);saveActiveWorkout();renderWorkout();
 const remaining=unfinishedWorkoutExercises(w);
 if(remaining.length)openUnfinishedWorkoutReview();else{closeModal();showToast('Unfinished work marked skipped')}
}
function openUnfinishedWorkoutReview(){
 const w=state.activeWorkout,rows=unfinishedWorkoutExercises(w);if(!w)return;
 if(!rows.length){closeModal();finishWorkout(true);return}
 const body=rows.map(function(row){
   const ex=exById(row.e.exerciseId),pending=workoutExerciseDeferred(row.ei,w);
   return '<div class="unfinished-work-row"><div class="unfinished-work-copy"><b>'+esc(ex&&ex.name||'Exercise')+'</b><span>'+row.done+' of '+row.total+' sets complete'+(pending?' · Pending':'')+'</span></div>'+
    '<div class="unfinished-work-actions"><button class="btn small" onclick="focusUnfinishedWorkoutExercise('+row.ei+')">Do It Now</button>'+
    '<button class="btn small secondary" onclick="skipUnfinishedWorkoutExercise('+row.ei+')">Skip Exercise</button></div></div>';
 }).join('');
 openModal('Unfinished workout',
  '<div class="notice"><b>'+rows.length+' exercise'+(rows.length===1?' is':'s are')+' unfinished.</b><br>Swole Cat remembered the work you moved past. Finish it now, explicitly skip it, or save the workout anyway.</div>'+
  '<div class="unfinished-work-list">'+body+'</div>'+
  '<div class="actions"><button class="btn secondary" onclick="finishWorkout(true)">Finish Anyway</button><button class="btn secondary" onclick="closeModal()">Keep Working Out</button></div>');
}

function finishWorkout(allowIncomplete=false){
 const w=state.activeWorkout;if(!w)return;
 const completed=w.exercises.some(function(e){return e.sets.some(function(s){return s.done})});
 if(!completed&&!allowIncomplete){
   openModal('No completed sets',
    '<div class="notice"><b>No sets are marked complete yet.</b><br>If you finish now, Swole Cat will save this workout with no completed sets.</div>'+
    '<div class="actions"><button class="btn danger" onclick="finishWorkout(true)">Finish Anyway</button><button class="btn secondary" onclick="closeModal()">Keep Working Out</button></div>');
   return;
 }
 const unfinished=unfinishedWorkoutExercises(w);
 if(unfinished.length&&!allowIncomplete){openUnfinishedWorkoutReview();return}
 closeModal();
 const routine=state.routines.find(function(x){return x.id===w.routineId});
 if(w.structureDirty&&routine&&w.programPhase!=='deload'){
   openModal('Update your routine?',
    '<div class="notice">You changed today’s workout structure. Choose whether those structural changes stay only in this session or become the new saved version of <b>'+esc(routine.name)+'</b>.<br><br><b>Skip status is always today-only.</b> Updating the routine saves the current exercise order, today-only additions or removals, substitutions, supersets, and number of working sets.</div>'+
    '<div class="actions"><button class="btn green" onclick="finalizeWorkout(true)">Finish + Update Routine</button>'+
    '<button class="btn secondary" onclick="finalizeWorkout(false)">Finish · Today Only</button>'+
    '<button class="btn secondary" onclick="closeModal()">Keep Working Out</button></div>');
   return;
 }
 finalizeWorkout(false);
}
function finalizeWorkout(updateRoutine=false){
 const w=state.activeWorkout;if(!w)return;
 stopWorkoutHoldTimer(true);
 stopRestTimer();
 // Completion must commit the session, routine update and program advance together.
 const previousWorkout=updateRoutine?cloneData(w):w;
 const previousRoutines=state.routines.map(r=>updateRoutine&&r.id===w.routineId?cloneData(r):r);
 const previousSessions=state.sessions;
 const previousProgram=w.programId?programById(w.programId):null;
 const previousNextIndex=previousProgram?.nextIndex;
 const previousMeta=cloneData(state.meta);
 if(updateRoutine&&!syncActiveWorkoutStructureToRoutine({persist:false}))updateRoutine=false;
 closeModal();
 const end=new Date(),duration=Math.max(0,Math.round(workoutElapsedMs(w,end.getTime())/60000));
 const session={id:w.id,routineId:w.routineId,routineName:w.routineName,trainingMode:normalizeTrainingMode(w.trainingMode),
  programId:w.programId||null,programPhase:w.programPhase==='deload'?'deload':'normal',
  programWeekKey:w.programWeekKey||null,programWeekIndex:w.programWeekIndex||null,
  status:'finished',date:end.toISOString(),startDate:w.startDate,durationMinutes:duration,exercises:w.exercises};
 if(connectedLocalProofHooks)connectedLocalProofHooks.stageFinish(w,session);
 const progressHighlights=sessionProgressHighlights(session,state.sessions);
 state.sessions=[...state.sessions,session];
 advanceProgramAfterWorkout(session);
 state.activeWorkout=null;
 if(!save()){
   state.sessions=previousSessions;
   state.routines=previousRoutines;
   if(previousProgram)previousProgram.nextIndex=previousNextIndex;
   state.activeWorkout=previousWorkout;
   state.meta=previousMeta;
   updateActiveWorkoutChrome();renderWorkout();
   openModal('Workout not saved',
    '<div class="notice"><b>Local storage could not save this workout.</b><br>Your workout is still open. Free device storage or resolve the storage issue before retrying. Do not close or reset the app while unsaved data remains.</div>'+
    '<div class="actions"><button class="btn green" onclick="finalizeWorkout('+String(updateRoutine)+')">Retry finish</button><button class="btn secondary" onclick="closeModal()">Keep working out</button></div>');
   return;
 }
 workoutSetEditSession=null;
 updateActiveWorkoutChrome();releaseWakeLock();haptic([40,45,100]);renderHome();go('home',{resetHistory:true});
 openModal('Workout complete',workoutRecapHtml(session,{updateRoutine,progressHighlights}));
}
