// Non-destructive, synthetic Swole Cat CPU/DOM scaling audit.
// This is a Node/jsdom baseline, NOT an Android FPS, frame-time or memory trace.
// No production accounts, personal data, Supabase, real app storage or APK edits.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {JSDOM} from 'jsdom';
import {coachSelectionReferenceSource,coachDurationReferenceSource} from './fixtures/coach-selection-reference.mjs';

const source='/tmp/swole-cat-test.html';
assert(fs.existsSync(source),'Generate bundled DOM fixture before benchmarking');
const html=fs.readFileSync(source,'utf8');
const dom=new JSDOM(html,{
  runScripts:'dangerously',
  url:'https://swole-cat.test/',
  pretendToBeVisual:true,
  beforeParse(w){
    w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
    w.fetch=()=>Promise.reject(new Error('Network intentionally disabled for performance benchmark'));
    w.alert=()=>{};w.confirm=()=>true;w.scrollTo=()=>{};
  }
});
try {
  await new Promise(resolve=>setTimeout(resolve,180));
  const w=dom.window,doc=w.document;
  if(w.HTMLElement)w.HTMLElement.prototype.scrollIntoView=()=>{};
  assert.equal(typeof w.renderHistory,'function');
  assert.equal(typeof w.derivedSessionData,'function');
  assert.equal(typeof w.renderWorkout,'function');
  assert.equal(typeof w.renderAnalytics,'function');

  const fixture=w.installRegressionFixturePlan();
  const pid=fixture.program.id;
  w.startProgramWorkout(pid);
  const workout=JSON.parse(w.eval('JSON.stringify(state.activeWorkout)'));
  assert(workout?.exercises?.length>=5,'Benchmark uses a real existing workout template');

  const baseDate=Date.now();
  function makeHistory(count){
    return Array.from({length:count},(_,index)=>{
      const date=new Date(baseDate-index*86400000/3).toISOString();
      return {
        id:'synthetic_perf_session_'+index,
        routineId:fixture.routines[index%fixture.routines.length].id,
        routineName:'Synthetic Test Session '+(index%3+1),
        programId:pid,
        date,startDate:date,
        durationMinutes:48+index%13,
        trainingMode:'guided',
        programPhase:'normal',
        exercises:workout.exercises.slice(0,5).map(e=>({
          exerciseId:e.exerciseId,skipped:false,
          config:{...(e.config||{})},
          sets:(e.sets||[]).slice(0,3).map((set,i)=>({
            ...set,type:'working',done:true,weight:80+(index%15)*5+i*2.5,reps:8+i,rir:2,pr:''
          }))
        }))
      };
    });
  }
  const sample=(fn,repetitions=3)=>{
    const times=[];
    for(let i=0;i<repetitions;i++){
      const start=performance.now();fn();times.push(Number((performance.now()-start).toFixed(3)));
    }
    const sorted=times.slice().sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
    const median=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
    return {runs:repetitions,medianMs:Number(median.toFixed(3)),p95Ms:sorted[Math.ceil(.95*sorted.length)-1],maxMs:sorted.at(-1),samplesMs:times};
  };
  const metrics=[];
  function measure(sessions,operation,fn,runs){
    const timing=sample(fn,runs);
    metrics.push({sessions,operation,...timing});
    console.log('BASELINE '+String(sessions).padStart(4)+' sessions  '+operation.padEnd(23)+' median '+timing.medianMs.toFixed(1)+' ms  p95 '+timing.p95Ms.toFixed(1)+' ms  max '+timing.maxMs.toFixed(1)+' ms');
  }
  function install(count){
    const data=makeHistory(count);
    w.eval('state.sessions='+JSON.stringify(data));
    assert.equal(w.eval('state.sessions.length'),count);
    return data;
  }

  // Explicit hot and cold state-index measurements; no user content.
  for(const count of [30,150,300]){
    install(count);
    measure(count,'history_index_cold',()=>{
      w.eval('state.sessions=state.sessions.slice()');
      const idx=w.derivedSessionData();
      assert.equal(idx.sessionsDesc.length,count);
    },3);
    measure(count,'history_index_warm',()=>{
      assert.equal(w.derivedSessionData().sessionsDesc.length,count);
    },4);
    // First-paint cost, then cumulative append cost; physical scrolling still needs Android.
    measure(count,'history_render',()=>{
      w.eval('historyRenderedCount=0;historyRenderedHost=null');
      w.renderHistory();
      assert.equal(doc.getElementById('historyList').querySelectorAll('.history-entry').length,Math.min(count,24),
        'first History render should be bounded to preserve navigation responsiveness');
    },3);
    if(count===300){
      w.renderHistory();
      const historyFirst=doc.getElementById('historyList').firstElementChild;
      measure(count,'history_unchanged_refresh',()=>{w.renderHistory();assert.equal(doc.getElementById('historyList').firstElementChild,historyFirst)},20);
      w.eval('historyRenderedCount=0');w.renderHistory();
      measure(count,'history_append_to_all',()=>{
        while(w.historyRenderNextBatch()){}
        assert.equal(doc.getElementById('historyList').querySelectorAll('.history-entry').length,count);
      },1);
    }
    if(count===30||count===300){
      // Split the existing History implementation into CPU markup construction
      // and DOM parsing. The monkeypatch exists only inside this disposable jsdom.
      const list=doc.getElementById('historyList');
      let markup='';
      Object.defineProperty(list,'innerHTML',{configurable:true,
        get(){return markup},set(value){markup=String(value)}});
      try{
        measure(count,'history_markup_only',()=>{
          w.eval('historyRenderedCount=0;historyRenderedHost=null');
          w.renderHistory();
          assert(markup.includes('history-entry'),'existing History markup is generated');
        },3);
      }finally{delete list.innerHTML}
      measure(count,'history_dom_parse_only',()=>{
        list.innerHTML=markup;
        assert.equal(list.querySelectorAll('.history-entry').length,Math.min(count,24));
      },3);
    }
    if(count<=300)measure(count,'progress_render',()=>{
      w.renderAnalytics();
      assert(doc.getElementById('analyticsArea').textContent.trim().length>30);
      assert(!doc.getElementById('analyticsArea').textContent.includes('Progress could not display'),'Progress must not degrade to error fallback');
    },3);
    if(count===30||count===300){
      measure(count,'workout_render',()=>{
        w.renderWorkout();
        assert(doc.getElementById('workoutArea').querySelector('.focus-session-strip'),'live workout canvas must render');
      },3);
      measure(count,'exercise_render',()=>{
        w.eval('exerciseLibraryRenderedCount=0;exerciseLibraryRenderedHost=null');
        w.renderExercises();
        const rendered=doc.getElementById('exerciseList').querySelectorAll('.list-item').length;
        assert.equal(rendered,Math.min(w.allExercises().length,32),'first exercise catalog DOM render should be bounded');
      },3);
      const exerciseFirst=doc.getElementById('exerciseList').firstElementChild;
      measure(count,'exercise_unchanged_refresh',()=>{w.renderExercises();assert.equal(doc.getElementById('exerciseList').firstElementChild,exerciseFirst)},20);
      measure(count,'exercise_catalog_append_all',()=>{
        while(w.exerciseLibraryAppendNextBatch()){}
        assert.equal(doc.getElementById('exerciseList').querySelectorAll('.list-item').length,w.allExercises().length);
      },1);
    }
    measure(count,'state_save',()=>{
      assert.equal(w.save({syncRelevant:false}),true);
      assert(w.localStorage.getItem('overload_v3')?.length>0);
    },3);
    if(count===30||count===300){
      const watched=[
        'coachSubmitPrompt','coachTryTeachAlias','coachTryProgramAuditQuestion',
        'coachTryHistoryQuestion','coachParsePrompt','coachParseProgramIntent',
        'coachParseExplicitWorkout','coachContinueProgramRequest',
        'coachGenerateProgram','coachSelectExercises','coachBrainTrimToTime',
        'renderCoachProgramPreview','coachCandidateBaseScore',
        'coachHistoryAwareCandidateAdjustment'
      ];
      const originals=new Map(),profile={};
      for(const name of watched){
        if(typeof w[name]!=='function')continue;
        const original=w[name];originals.set(name,original);
        w[name]=function(...args){
          const start=performance.now();
          try{return original.apply(this,args)}finally{
            const stat=profile[name]||(profile[name]={calls:0,inclusiveMs:0});
            stat.calls++;
            stat.inclusiveMs+=performance.now()-start;
          }
        };
      }
      try{
        const body=doc.getElementById('modalBody');
        body.innerHTML='<textarea id="coachPrompt"></textarea>';
        doc.getElementById('coachPrompt').value=
          '3-day push pull legs Monday 30 minutes at the gym, Wednesday 45 minutes with dumbbells only, Friday 75 minutes at the gym, muscle growth, track only';
        w.coachSubmitPrompt();
        assert.equal(body.querySelectorAll('.coach-program-day-card').length,3);
      }finally{
        for(const [name,original] of originals)w[name]=original;
      }
      console.log('COACH_STAGE_PROFILE '+JSON.stringify({sessions:count,stages:Object.fromEntries(
        Object.entries(profile).map(([key,v])=>[key,{calls:v.calls,inclusiveMs:Number(v.inclusiveMs.toFixed(2))}])
      )}));
      measure(count,'coach_program_generate',()=>{
        const body=doc.getElementById('modalBody');
        body.innerHTML='<textarea id="coachPrompt"></textarea>';
        doc.getElementById('coachPrompt').value=
          '3-day push pull legs Monday 30 minutes at the gym, Wednesday 45 minutes with dumbbells only, Friday 75 minutes at the gym, muscle growth, track only';
        w.coachSubmitPrompt();
        assert.equal(body.querySelectorAll('.coach-program-day-card').length,3,
          'Coach generated a three-day program against the synthetic history');
      },3);
      measure(count,'coach_preview_rerender',()=>{
        w.renderCoachProgramPreview();
        assert.equal(doc.getElementById('modalBody').querySelectorAll('.coach-program-day-card').length,3);
      },3);
      const draft=w.eval('coachProgramBuildDraft');
      assert(draft?.days?.length===3,'Three-day Coach draft expected for isolated planner timings');
      const day=draft.days[0];
      measure(count,'coach_select_one_day',()=>{
        const list=w.coachSelectExercises(day.request,day.defaults.exerciseCount);
        assert(list.length>0,'one-day candidate selection must remain feasible');
      },3);
      if(count===300){
        w.eval(coachSelectionReferenceSource);w.eval(coachDurationReferenceSource);
        const ids=rows=>Array.from(rows,x=>x.id);
        const ref=()=>w.coachSelectExercisesReference(day.request,day.defaults.exerciseCount);
        const fast=()=>w.coachSelectExercises(day.request,day.defaults.exerciseCount);
        assert.deepEqual(ids(fast()),ids(ref()));
        const base=w.coachCandidateBaseScore;
        let calls=0;
        w.coachCandidateBaseScore=function(...args){calls++;return base.apply(this,args)};
        try{
          calls=0;ref();const referenceCalls=calls;
          calls=0;fast();const optimizedCalls=calls;
          console.log('COACH_SELECTION_WORK '+JSON.stringify({sessions:count,referenceCalls,optimizedCalls}));
          assert(optimizedCalls<=referenceCalls);
        }finally{w.coachCandidateBaseScore=base;}
        measure(count,'coach_selection_reference',ref,20);
        measure(count,'coach_selection_optimized',fast,20);
      }
      const seed=w.coachSelectExercises(day.request,day.defaults.exerciseCount);
      if(count===300){
        const shortReq={...day.request,duration:15,brainEquipment:day.request.brainEquipment||{choice:'gym'}};
        const oldTrim=()=>w.coachBrainTrimToTimeReference(seed,shortReq,day.defaults);
        const newTrim=()=>w.coachBrainTrimToTime(seed,shortReq,day.defaults);
        assert.equal(JSON.stringify(newTrim()),JSON.stringify(oldTrim()));
        measure(count,'coach_duration_reference',oldTrim,20);
        measure(count,'coach_duration_optimized',newTrim,20);
      }
      measure(count,'coach_duration_one_day',()=>{
        const result=w.coachBrainTrimToTime(seed,day.request,day.defaults);
        assert(result?.exercises?.length>0,'one-day time budgeting retains a feasible workout');
      },3);
    }
  }
  // Separate longer-history serialization/index test; avoids 1,000-history-card DOM explosion.
  install(1000);
  measure(1000,'history_index_cold',()=>{
    w.eval('state.sessions=state.sessions.slice()');
    assert.equal(w.derivedSessionData().sessionsDesc.length,1000);
  },3);
  const benchId=workout.exercises[0].exerciseId,benchConfig=workout.exercises[0].config;
  const referencePrior=()=>{
    const sessions=w.eval('state.sessions').filter(s=>s.programPhase!=='deload').sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
    const type=w.exerciseLoadType(benchId,benchConfig),measurement=w.exerciseMeasurementType(benchId,benchConfig);
    const eligible=s=>(s.exercises||[]).find(e=>e.exerciseId===benchId&&!e.skipped&&w.comparableProgressionSets(e,benchId,benchConfig).some(set=>type!=='external'||measurement!=='reps'||Number(set.weight)>0));
    const found=sessions.filter(s=>s.programId===pid).find(eligible)||sessions.find(eligible);
    const exercise=found&&eligible(found);
    return exercise?{...exercise,date:found.date}:null;
  };
  const expected=JSON.stringify(referencePrior());
  assert.equal(JSON.stringify(w.previousExercise(benchId,pid,benchConfig)),expected);
  measure(1000,'prior_lookup_reference_25',()=>{for(let i=0;i<25;i++)referencePrior()},20);
  measure(1000,'prior_lookup_indexed_25',()=>{for(let i=0;i<25;i++)w.previousExercise(benchId,pid,benchConfig)},20);
  // Same history and compatibility rules, comparing the old repeated-sort
  // strategy against the new single-pass aggregation and warm cache.
  const recordReference=()=>{
    const ids=[...new Set(w.eval('state.sessions').flatMap(s=>(s.exercises||[]).flatMap(e=>w.progressionSets(e).length?[e.exerciseId]:[])))];
    return ids.map(id=>{
      const all=w.exerciseHistory(id),type=w.exerciseLoadType(id,all.at(-1)||null),measurement=w.exerciseMeasurementType(id,all.at(-1)||null);
      const history=all.filter(h=>h.loadType===type&&h.measurementType===measurement);
      const rows=history.flatMap(h=>h.sets.filter(set=>w.exerciseMetricValue(set,measurement)>0).map(set=>({set,date:h.date})));
      if(!rows.length)return null;
      const byLoad=[...rows].sort((a,b)=>(Number(b.set.weight)||0)-(Number(a.set.weight)||0)||(Number(b.set.reps)||0)-(Number(a.set.reps)||0))[0];
      const byAssistance=type==='assistance'?[...rows].sort((a,b)=>(Number(a.set.weight)||0)-(Number(b.set.weight)||0)||(Number(b.set.reps)||0)-(Number(a.set.reps)||0))[0]:null;
      const byE1=[...rows].sort((a,b)=>w.estimated1RM(b.set.weight,b.set.reps)-w.estimated1RM(a.set.weight,a.set.reps))[0];
      const byReps=[...rows].sort((a,b)=>(Number(b.set.reps)||0)-(Number(a.set.reps)||0))[0];
      const prs=rows.filter(x=>x.set.pr);
      return {id,type,measurement,bestMetric:measurement==='reps'?0:Math.max(0,...rows.map(x=>w.exerciseMetricValue(x.set,measurement))),
        bestWeight:type==='external'?Number(byLoad.set.weight)||0:0,bestWeightReps:Number(byLoad.set.reps)||0,
        bestAssistance:byAssistance?Number(byAssistance.set.weight)||0:null,bestAssistanceReps:Number(byAssistance?.set.reps)||0,
        bestReps:Number(byReps.set.reps)||0,bestE1:measurement==='reps'&&type==='external'?w.estimated1RM(byE1.set.weight,byE1.set.reps):0,
        sessions:history.length,lastDate:history.at(-1)?.date||'',lastPRDate:prs.at(-1)?.date||''};
    }).filter(Boolean);
  };
  const comparableRecords=records=>records.map(({ex,history,...record})=>record);
  const expectedRecords=recordReference();
  assert.deepEqual(JSON.parse(JSON.stringify(comparableRecords(w.lifetimeExerciseRecords()))).map(x=>Object.fromEntries(Object.entries(x).sort())),expectedRecords.map(x=>Object.fromEntries(Object.entries(x).sort())));
  measure(1000,'records_reference_sort',()=>recordReference(),20);
  measure(1000,'records_single_pass',()=>{
    w.eval('analyticsRecordsCache=null');
    w.lifetimeExerciseRecords();
  },20);
  measure(1000,'records_cached',()=>w.lifetimeExerciseRecords(),20);
  measure(1000,'state_save',()=>{
    assert.equal(w.save({syncRelevant:false}),true);
  },3);
  const stateBytes=Buffer.byteLength(w.localStorage.getItem('overload_v3')||'','utf8');
  const appJsBytes=fs.statSync('www/app.js').size,appCssBytes=fs.statSync('www/app.css').size;

  const report={
    schema:1,
    measuredAt:new Date().toISOString(),
    baselineType:'GitHub-hosted Node.js + jsdom synthetic CPU/DOM only',
    androidDeviceMeasured:false,
    noProductionDataUsed:true,
    fpsMeasured:false,
    longTaskTraceCaptured:false,
    notes:['Runner timing varies: report is observational, not an absolute performance gate.',
      'jsdom does not implement real WebView paint, GPU compositing, touchscreen or Gboard.',
      'Each count represents completed sessions with up to five exercise movements and up to three logged working sets per movement.',
      'A separate real-device profile is required before performance acceptance.'],
    environment:{node:process.version,platform:process.platform,cpuArch:process.arch},
    bundleBytes:{javascript:appJsBytes,css:appCssBytes},
    syntheticStateBytesAt1000Sessions:stateBytes,
    metrics
  };
  fs.writeFileSync('performance-baseline.json',JSON.stringify(report,null,2)+'\n');
  console.log('PERFORMANCE_AUDIT_BASELINE PASS '+JSON.stringify({
    cases:metrics.length,androidMeasured:false,syntheticSessionsMax:1000,
    bundleBytes:report.bundleBytes,stateBytesAt1000:stateBytes
  }));
  if(process.env.GITHUB_STEP_SUMMARY){
    const rows=metrics.map(x=>'| '+x.sessions+' | '+x.operation+' | '+x.medianMs+' | '+x.p95Ms+' | '+x.maxMs+' |').join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '\n## Synthetic Swole Cat CPU/DOM baseline (NOT Android FPS)\n\n'+
      '| Sessions | Operation | Median ms | p95 ms | Max ms |\n|---:|---|---:|---:|---:|\n'+rows+'\n\n'+
      'Built JS '+appJsBytes+' bytes, CSS '+appCssBytes+' bytes. Synthetic 1,000-session state '+stateBytes+' bytes. No real account data used.\n');
  }
} finally {
  dom.window.close();
}
