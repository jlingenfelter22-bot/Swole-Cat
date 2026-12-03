let sessionEditDraft=null;

function historySessionDateParts(session){
 const d=new Date(session?.date||0);
 if(!Number.isFinite(d.getTime()))return {date:'Unknown date',time:''};
 return {
   date:d.toLocaleDateString([],{month:'short',day:'numeric',year:'numeric'}),
   time:d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})
 };
}
function historyExerciseSummary(session){
 const names=(session?.exercises||[])
   .filter(e=>!e.skipped&&completedSets(e).length)
   .map(e=>exById(e.exerciseId)?.name||'Exercise');
 if(!names.length)return 'No completed exercises';
 const shown=names.slice(0,3);
 return shown.join(' · ')+(names.length>shown.length?` · +${names.length-shown.length} more`:'');
}
function historyMuscleSummaryHtml(session){
 const muscles=sessionMuscleGroups(session);
 if(!muscles.length)return '';
 const shown=muscles.slice(0,4),more=muscles.length-shown.length;
 return `<div class="history-muscle-row">${shown.map(m=>`<span>${esc(m)}</span>`).join('')}${more>0?`<span class="history-muscle-more">+${more}</span>`:''}</div>`;
}
function openHistorySessionMenu(id){
 const s=state.sessions.find(x=>x.id===id);if(!s)return;
 const when=historySessionDateParts(s);
 openModal('Workout options',`
   <div class="history-manage-summary">
     <div class="eyebrow">SESSION OPTIONS</div>
     <div class="history-manage-title">${esc(s.routineName||'Workout')}</div>
     <div class="mini">${esc(when.date)}${when.time?` · ${esc(when.time)}`:''}</div>
   </div>
   <div class="history-manage-actions">
     <button class="btn" onclick="closeModal();openHistoricalWorkoutRecap('${escAttr(s.id)}')">View Recap</button>
     <button class="btn secondary" onclick="closeModal();editCompletedWorkout('${escAttr(s.id)}')">Edit Workout</button>
     <button class="btn danger" onclick="closeModal();deleteSession('${escAttr(s.id)}')">Delete Workout</button>
   </div>
 `);
}
function openHistoryOptions(){
 openModal('History options',`
   <div class="notice">History is your permanent local record of completed workouts. Clearing it recalculates records and progression history.</div>
   <div class="history-manage-actions" style="margin-top:12px">
     <button class="btn danger" onclick="closeModal();clearWorkoutHistory()">Clear All Workout History</button>
     <button class="btn secondary" onclick="closeModal()">Cancel</button>
   </div>
 `);
}
// History cards keep exactly the same markup and interactions, but older cards
// are appended near the scroll edge instead of parsing years of logs at once.
const HISTORY_RENDER_BATCH_SIZE=24;
let historyRenderSnapshot=[],historyRenderedCount=0,historyScrollBound=false,historyScrollFrame=0;
let historyRenderedHost=null,historyRenderedMarkup='';
function historyRenderNextBatch(){
 const el=document.getElementById('historyList'),sessions=historyRenderSnapshot;
 if(!el||historyRenderedCount>=sessions.length)return false;
 const from=historyRenderedCount,to=Math.min(sessions.length,from+HISTORY_RENDER_BATCH_SIZE);
 const markup=sessions.slice(from,to).map((s,i)=>historySessionCardHtml(s,from+i,sessions.length)).join('');
 el.insertAdjacentHTML('beforeend',markup);
 if(historyRenderedHost===el)historyRenderedMarkup+=markup;
 historyRenderedCount=to;
 return true;
}
function historyScrollMaybeAppend(){
 if(historyScrollFrame)return;
 historyScrollFrame=requestAnimationFrame(()=>{
  historyScrollFrame=0;
  const section=document.getElementById('history'),list=document.getElementById('historyList');
  if(!section?.classList.contains('active')||!list||historyRenderedCount>=historyRenderSnapshot.length)return;
  if(list.getBoundingClientRect().bottom<=window.innerHeight+Math.min(600,window.innerHeight))historyRenderNextBatch();
 });
}
function renderHistory(){
 const el=document.getElementById('historyList');if(!el)return;
 const sessions=derivedSessionData().sessionsDesc;
 // Keep already-loaded older entries when an edit/delete refreshes the page.
 const desired=Math.min(sessions.length,Math.max(HISTORY_RENDER_BATCH_SIZE,historyRenderedCount));
 historyRenderSnapshot=sessions;historyRenderedCount=desired;
 const markup=sessions.length?sessions.slice(0,desired).map((s,i)=>historySessionCardHtml(s,i,sessions.length)).join(''):'<div class="empty"><div class="empty-illustration"><span class="empty-glyph empty-glyph-history" aria-hidden="true"></span></div><strong>No workout history yet</strong>Finish your first session and it will be saved here.</div>';
 if(historyRenderedHost!==el||historyRenderedMarkup!==markup||el.childElementCount!==Math.max(1,desired)){
   el.innerHTML=markup;historyRenderedHost=el;historyRenderedMarkup=markup;
 }
 if(!sessions.length)return;
 if(!historyScrollBound){
  window.addEventListener('scroll',historyScrollMaybeAppend,{passive:true});
  window.addEventListener('resize',historyScrollMaybeAppend,{passive:true});
  historyScrollBound=true;
 }
}
function historySessionCardHtml(s,sessionIndex,total){
   const when=historySessionDateParts(s);
   const workingSets=sessionSetCount(s),allSets=sessionAllSetCount(s),volume=Math.round(sessionVolume(s)),prs=sessionPRCount(s);
   const exercises=sessionCompletedExerciseCount(s),totalReps=sessionTotalReps(s);
   const totalTime=(s.exercises||[]).reduce((n,e)=>n+(loggedExerciseMeasurement(e)==='duration'?completedSets(e).reduce((a,set)=>a+(Number(set.durationSeconds)||0),0):0),0);
   const totalDistance=(s.exercises||[]).reduce((n,e)=>n+(loggedExerciseMeasurement(e)==='distance'?completedSets(e).reduce((a,set)=>a+(Number(set.distanceMeters)||0),0):0),0);
   const measureSummary=[totalReps?totalReps+' total reps':'',totalTime?compactMetricNumber(totalTime)+' hold seconds':'',totalDistance?compactMetricNumber(distanceFromMeters(totalDistance))+' '+distanceUnitLabel()+' traveled':''].filter(Boolean).join(' · ')||'No measured sets';
   return `<article class="card history-entry">
     <div class="history-sequence"><small>SESSION</small><span>${String(total-sessionIndex).padStart(2,'0')}</span></div>
     <div class="history-entry-body">
       <div class="history-entry-head">
         <div class="history-entry-heading">
           <div class="history-entry-date">${esc(when.date)}${when.time?` <span>· ${esc(when.time)}</span>`:''}</div>
           <div class="history-entry-title">${esc(s.routineName||'Workout')}</div>
           ${s.programPhase==='deload'?'<div class="history-deload-label">☾ DELOAD WEEK · Training stress reduced intentionally</div>':''}
           <div class="history-entry-exercises">${exercises} exercise${exercises===1?'':'s'} · ${esc(historyExerciseSummary(s))}</div>
         </div>
         <button class="history-manage-btn" onclick="openHistorySessionMenu('${escAttr(s.id)}')" aria-label="Manage ${escAttr(s.routineName||'workout')}">•••</button>
       </div>

       <div class="history-metrics" aria-label="Workout summary">
         <span><b>${s.durationMinutes!=null?Math.max(0,Number(s.durationMinutes)||0):'—'}</b><small>min</small></span>
         <span><b>${workingSets}</b><small>working sets</small></span>
         <span><b>${volume>0?volume.toLocaleString():'—'}</b><small>${volume>0?esc(state.profile.unit)+' × reps':'volume'}</small></span>
         <span class="${prs?'has-pr':''}"><b>${prs}</b><small>PR${prs===1?'':'s'}</small></span>
       </div>

       ${historyMuscleSummaryHtml(s)}
       <div class="history-entry-submeta">${measureSummary}${allSets!==workingSets?` · ${allSets} total completed sets`:''}</div>

       <div class="history-card-actions">
         <button class="btn small history-recap-btn" onclick="openHistoricalWorkoutRecap('${escAttr(s.id)}')">View Recap</button>
         <button class="btn small secondary history-edit-btn" onclick="editCompletedWorkout('${escAttr(s.id)}')">Edit</button>
       </div>
     </div>
   </article>`;
}

function calculateHistoricalPR(prior,set,exerciseId=null,config=null){
 return loadAwarePR(prior,set,exerciseId,config);
}
function rebuildAllPRs(){
 const priorByExercise={};
 state.sessions.forEach(s=>(s.exercises||[]).forEach(e=>(e.sets||[]).forEach(set=>set.pr='')));
 const chronological=state.sessions.slice().sort((a,b)=>new Date(a.date)-new Date(b.date));
 chronological.forEach(session=>(session.exercises||[]).forEach(e=>{
   const key=JSON.stringify([e.exerciseId,exerciseLoadType(e.exerciseId,e.config),loggedExerciseMeasurement(e)]);
   const prior=priorByExercise[key]||(priorByExercise[key]=[]);
   (e.sets||[]).forEach(set=>{
     if(!set.done||!isProgressionSet(set)||exerciseMetricValue(set,loggedExerciseMeasurement(e))<=0)return;
     const cfg={...e.config,measurementType:loggedExerciseMeasurement(e)};
     set.pr=calculateHistoricalPR(prior,set,e.exerciseId,cfg);
     prior.push({weight:Number(set.weight)||0,reps:Number(set.reps)||0,rir:set.rir,
       durationSeconds:Number(set.durationSeconds)||0,distanceMeters:Number(set.distanceMeters)||0});
   });
 }));
 // A rebuild can change PR labels without changing the history array identity.
 analyticsRecordsCache=null;
}
function editCompletedWorkout(id){
 const s=state.sessions.find(x=>x.id===id);if(!s)return;
 sessionEditDraft=JSON.parse(JSON.stringify(s));
 renderCompletedWorkoutEditor();
}
function renderCompletedWorkoutEditor(){
 const s=sessionEditDraft;if(!s)return;
 openModal('Edit completed workout',`
   <div class="notice">Fix weights, reps, RIR, set types, notes, or accidentally logged sets. Saving recalculates PR badges and future progression from the corrected history.</div>
   <div class="field" style="margin-top:12px"><label>Workout name</label><input id="sessionEditName" value="${escAttr(s.routineName||'Workout')}"></div>
   ${s.exercises.map((e,ei)=>{
     const ex=exById(e.exerciseId),measurement=loggedExerciseMeasurement(e);
     return `<div class="history-edit-exercise">
       <div class="row"><div><div class="exercise-name">${esc(ex?.name||'Exercise')}</div><div class="mini">${esc(ex?.muscle||'')} · ${esc(ex?.equipment||'')}</div></div><button class="btn small secondary" onclick="addSessionDraftSet(${ei})">+ Set</button></div>
       ${(e.sets||[]).map((set,si)=>`<div class="history-edit-set">
         <div class="set-type-field"><label>Type</label><select id="sessType-${ei}-${si}">${setTypeOptions(setType(set))}</select></div>
         ${exerciseLoadType(e.exerciseId,e.config)==='bodyweight'?'<div class="mini">Bodyweight · no added load</div>':`<div><label>${exerciseLoadLabel(exerciseLoadType(e.exerciseId,e.config))} (${state.profile.unit})</label><input id="sessWeight-${ei}-${si}" type="number" step=".25" min="0" value="${Number(set.weight)||0}"></div>`}
         ${measurement==='reps'?`<div><label>Reps</label><input id="sessReps-${ei}-${si}" type="number" min="0" value="${Number(set.reps)||0}"></div>
         <div><label>RIR</label><select id="sessRir-${ei}-${si}"><option value="">—</option>${[0,1,2,3,4,5].map(v=>`<option value="${v}" ${String(set.rir)===String(v)?'selected':''}>${v}</option>`).join('')}</select></div>`
         :`<div><label>${measurement==='duration'?'Seconds':'Distance ('+distanceUnitLabel()+')'}</label><input id="sessMetric-${ei}-${si}" type="number" step=".1" min="0" value="${measurement==='duration'?Number(set.durationSeconds)||0:compactMetricNumber(distanceFromMeters(set.distanceMeters))}"></div>`}
         <button class="btn danger history-edit-remove" onclick="removeSessionDraftSet(${ei},${si})" aria-label="Remove set">×</button>
       </div>`).join('')||'<div class="empty">No sets logged.</div>'}
       <div class="field" style="margin-top:10px"><label>Exercise notes</label><textarea id="sessNotes-${ei}">${esc(e.notes||'')}</textarea></div>
     </div>`;
   }).join('')}
   <div class="actions"><button class="btn" onclick="saveCompletedWorkoutEdit()">Save Workout</button><button class="btn secondary" onclick="sessionEditDraft=null;closeModal()">Cancel</button></div>
 `);
}
function syncSessionEditDraft(){
 const s=sessionEditDraft;if(!s)return;
 const name=document.getElementById('sessionEditName');if(name)s.routineName=name.value.trim()||s.routineName||'Workout';
 s.exercises.forEach((e,ei)=>{
   (e.sets||[]).forEach((set,si)=>{
     const type=document.getElementById(`sessType-${ei}-${si}`);
     const weight=document.getElementById(`sessWeight-${ei}-${si}`);
     const reps=document.getElementById(`sessReps-${ei}-${si}`);
     const metric=document.getElementById(`sessMetric-${ei}-${si}`);
     const rir=document.getElementById(`sessRir-${ei}-${si}`);
     if(type)set.type=type.value;
     if(weight)set.weight=Math.max(0,Number(weight.value)||0);
     if(reps)set.reps=Math.max(0,Math.round(Number(reps.value)||0));
     if(metric){
      if(loggedExerciseMeasurement(e)==='duration')set.durationSeconds=Math.max(0,Number(metric.value)||0);
      else set.distanceMeters=Math.max(0,distanceToMeters(Number(metric.value)||0));
      set.reps=0;
     }
     if(rir)set.rir=rir.value===''?'':Number(rir.value);
     set.done=true;
   });
   const notes=document.getElementById(`sessNotes-${ei}`);if(notes)e.notes=notes.value;
 });
}
function addSessionDraftSet(ei){
 syncSessionEditDraft();
 const e=sessionEditDraft?.exercises?.[ei];if(!e)return;
 const last=e.sets?.at(-1);
 e.sets=e.sets||[];
 e.sets.push({weight:Number(last?.weight)||0,reps:loggedExerciseMeasurement(e)==='reps'?(Number(last?.reps)||0):0,
  durationSeconds:loggedExerciseMeasurement(e)==='duration'?(Number(last?.durationSeconds)||0):0,
  distanceMeters:loggedExerciseMeasurement(e)==='distance'?(Number(last?.distanceMeters)||0):0,
  rir:'',done:true,type:'working',pr:''});
 renderCompletedWorkoutEditor();
}
function removeSessionDraftSet(ei,si){
 syncSessionEditDraft();
 const e=sessionEditDraft?.exercises?.[ei];if(!e?.sets?.[si])return;
 e.sets.splice(si,1);
 renderCompletedWorkoutEditor();
}
function saveCompletedWorkoutEdit(){
 if(!sessionEditDraft)return;
 syncSessionEditDraft();
 state.sessions=state.sessions.map(s=>s.id===sessionEditDraft.id?sessionEditDraft:s);
 rebuildAllPRs();save();sessionEditDraft=null;closeModal();renderHistory();renderHome();
 if(document.getElementById('analytics')?.classList.contains('active'))renderAnalytics();
 showToast('Workout updated');
}
function deleteSession(id){
 const s=state.sessions.find(x=>x.id===id);if(!s)return;
 confirmAction('Delete workout?',`Delete "${s.routineName}" from ${new Date(s.date).toLocaleDateString()}? This removes the session from local history and recalculates your records.`,()=>{
   state.sessions=state.sessions.filter(x=>x.id!==id);
   rebuildAllPRs();save();renderHistory();renderHome();
   if(document.getElementById('analytics')?.classList.contains('active'))renderAnalytics();
   showToast('Workout deleted');
 });
}
function clearWorkoutHistory(){
 if(!state.sessions.length){showToast('Workout history is already empty');return}
 confirmAction('Clear all workout history?',`This permanently deletes all ${state.sessions.length} completed workouts on this device. Your routines and any active workout will stay intact.`,()=>{
   state.sessions=[];save();renderHistory();renderHome();
   if(document.getElementById('analytics')?.classList.contains('active'))renderAnalytics();
   showToast('Workout history cleared');
 });
}
