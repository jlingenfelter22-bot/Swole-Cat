// Developer-only bridge. Not in index.html or scripts/build-web.mjs.
// Tests actual core save/finalize in one JS context with synthetic identity.
// localStorage single-key save is NOT cross-tab CAS or production durability.
function installConnectedLocalProof(getIdentity,validateSharedSlot=null,encodeSharedSlot=null,deriveLineages=null,deriveStructure=null,deriveUnified=null,{offlineSafe=false}={}){
 if(connectedLocalProofHooks)throw Error('Proof already installed');
 const copy=cloneData,validId=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
 const current=()=>{const t=getIdentity();if(!validId(t?.ownerId)||!validId(t?.generation))throw Error('No test identity');return copy(t)};
 const same=(a,b)=>a.ownerId===b.ownerId&&a.generation===b.generation;
 const fingerprint=w=>JSON.stringify(w.exercises.map(e=>({
  occurrence:e.connectedOccurrence.id,exerciseId:e.exerciseId,
  loadType:exerciseLoadType(e.exerciseId,e.config),measurement:exerciseMeasurementType(e.exerciseId,e.config),
  sets:e.sets.filter(s=>(s.type||'working')==='working').length,
  minReps:e.config.minReps,maxReps:e.config.maxReps,minDurationSeconds:e.config.minDurationSeconds,maxDurationSeconds:e.config.maxDurationSeconds,minDistanceMeters:e.config.minDistanceMeters,maxDistanceMeters:e.config.maxDistanceMeters,
  skipped:!!e.skipped,supersetId:e.supersetId||null
 })));
 function beforeSave(s){
  const w=s.activeWorkout;if(!w)return null;
  const old=w.connectedLocalProof,previous=w.exercises.map(e=>[e,e.connectedOccurrence]);
  const restore=()=>{if(old===undefined)delete w.connectedLocalProof;else w.connectedLocalProof=old;for(const [e,v] of previous){if(v===undefined)delete e.connectedOccurrence;else e.connectedOccurrence=v}};
  let t=null;
  if(offlineSafe){try{t=current()}catch{}}
  else t=current();
  // No identity means no NEW owner claim. Existing owner-bound metadata
  // may track local changes without authorizing any remote action.
  if(offlineSafe&&!old&&!t)return null;
  const quarantine=()=>{
   restore();
   w.connectedLocalProof={...(old&&typeof old==='object'&&!Array.isArray(old)?old:{}),localProofInvalid:true};
   return restore;
  };
  if(offlineSafe&&(old?.localProofInvalid===true||old&&(!validId(old.ownerId)||old.workoutId!==w.id||t&&old.ownerId!==t.ownerId)))return quarantine();
  if(!offlineSafe&&old&&old.ownerId!==t.ownerId)throw Error('Foreign workout metadata');
  try{
   const seen=new Set();
   for(const e of w.exercises){
    const prior=e.connectedOccurrence;
    // Same exercise occurrence follows its object through reorder. A
    // substitution in place gets a new identity. Never merge duplicate IDs.
    if(!prior||prior.exerciseId!==e.exerciseId)e.connectedOccurrence={id:crypto.randomUUID(),exerciseId:e.exerciseId};
    if(!validId(e.connectedOccurrence.id)||seen.has(e.connectedOccurrence.id))throw Error('Invalid or duplicate occurrence');
    seen.add(e.connectedOccurrence.id);
   }
   const shape=fingerprint(w);
   const base=old||{ownerId:t.ownerId,workoutId:w.id,revision:0,structureRevision:0,shape,association:null};
   if(base.workoutId!==w.id||!Number.isSafeInteger(base.revision)||!Number.isSafeInteger(base.structureRevision)||base.revision>=Number.MAX_SAFE_INTEGER-1||base.structureRevision>=Number.MAX_SAFE_INTEGER-1)throw Error('Invalid proof metadata');
   const changed=shape!==base.shape;
   w.connectedLocalProof={...base,revision:base.revision+1,structureRevision:base.structureRevision+(changed?1:0),shape,
    association:base.association&&changed?{...base.association,needsReconcile:true}:base.association};
   return restore;
  }catch(e){if(offlineSafe)return quarantine();restore();throw e}
 }
 connectedLocalProofHooks={beforeSave,stageFinish(w,session){
  if(w.connectedLocalProof)session.connectedLocalProof={...copy(w.connectedLocalProof),finished:true};
 }};
 function checked(t){
  if(!same(t,current()))throw Error('Stale identity');
  const w=state.activeWorkout;
  if(!w||w.connectedLocalProof?.localProofInvalid===true||w.connectedLocalProof?.ownerId!==t.ownerId||w.connectedLocalProof.workoutId!==w.id)throw Error('No owner-bound workout');
  return w;
 }
 function prepare(t){
  if(!same(t,current())||!state.activeWorkout)throw Error('No current workout');
  // Flush all pending edits through actual core save, not a cloned overwrite.
  if(!save())throw Error('Local save failed');
  const w=checked(t),m=w.connectedLocalProof;
  if(m.association||state.sessions.some(s=>s.id===w.id))throw Error('Already associated or finished');
  return {ownerId:t.ownerId,generation:t.generation,workoutId:w.id,structureRevision:m.structureRevision,shape:m.shape};
 }
 function attach(t,prepared,proof){
  const w=checked(t);
  if(!same(t,prepared)||prepared.workoutId!==w.id||!validId(proof?.sessionId)||!validId(proof?.remoteWorkoutId)||proof.ownerId!==t.ownerId||proof.role!=='host')throw Error('Invalid association');
  const m=w.connectedLocalProof;
  if(prepared.structureRevision!==m.structureRevision||prepared.shape!==m.shape||fingerprint(w)!==m.shape)throw Error('Stale structure');
  const association={sessionId:proof.sessionId,remoteWorkoutId:proof.remoteWorkoutId,needsReconcile:false};
  if(m.association){if(JSON.stringify(m.association)!==JSON.stringify(association))throw Error('Conflicting association');return copy(m.association)}
  if(state.sessions.some(s=>s.id===w.id))throw Error('Already finished');
  const meta=copy(state.meta);
  w.connectedLocalProof={...m,association};
  // Same localStorage key as active workout. No replacement of workout,
  // exercise, set, current edit or timer objects.
  if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
  return copy(association);
 }
 // Only trusted, already-authorized snapshot handoff. This developer proof
 // does not establish network authorization or cross-context durability.
 function launchGuest(t,raw,operationId=null){return launchShared(t,raw,operationId,'participant')}
 function launchShared(t,raw,operationId,role){
  if(operationId!==null&&!validId(operationId))throw Error('Invalid operation identity');
  if(!same(t,current()))throw Error('Stale identity');
  const h=copy(raw),s=h?.snapshot,v=s?.viewer;
  const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const rev=n=>Number.isSafeInteger(n)&&n>=0;
  const v2=exact(s,['version','sessionId','revision','planRevision','status','slots','retired','viewer','planEvents']);
  const full=v2||exact(s,['version','sessionId','revision','planRevision','status','slots','retired','viewer']);
  if(!exact(h,['context','snapshot'])||!same(t,h.context)||
   (!full&&!exact(s,['sessionId','revision','planRevision','status','slots','viewer']))||!validId(s.sessionId)||s.status!=='active'||!rev(s.revision)||!rev(s.planRevision)||s.planRevision>s.revision||
   !exact(v,['ownerId','participantId','workoutId','role','status','authorityRevision'])||v.ownerId!==t.ownerId||v.role!==role||v.status!=='active'||!validId(v.participantId)||!validId(v.workoutId)||!rev(v.authorityRevision)||v.authorityRevision>s.revision||
   !Array.isArray(s.slots)||s.slots.length<1||s.slots.length>80||typeof validateSharedSlot!=='function')throw Error('Invalid guest handoff');
  // Network handoffs carry full replacement history. Legacy synthetic
  // handoffs remain supported for the older isolated regression fixtures.
  if(v2){
   if(s.version!==2||typeof deriveUnified!=='function'||!Array.isArray(s.planEvents))throw Error('Invalid guest structure baseline');
   deriveUnified({planRevision:s.planRevision,slots:s.slots,retired:s.retired,planEvents:s.planEvents},s,s.planEvents);
  }else if(full){
   if(s.version!==1||typeof deriveLineages!=='function'||!Array.isArray(s.retired)||s.retired.length!==s.planRevision)throw Error('Invalid guest retirement baseline');
   deriveLineages(s,s);
  }
  const seen=new Set();
  for(const slot of s.slots){
   validateSharedSlot(slot);
   if(!validId(slot.slotId)||seen.has(slot.slotId)||!exById(slot.exerciseId))throw Error('Unknown exercise or duplicate slot');
   seen.add(slot.slotId);
  }
  const matches=m=>m?.ownerId===t.ownerId&&m.association?.sessionId===s.sessionId&&m.association?.remoteWorkoutId===v.workoutId&&m.association?.participantId===v.participantId;
  if(state.activeWorkout){
   const w=state.activeWorkout,m=w.connectedLocalProof;
   if(m?.localProofInvalid!==true&&matches(m)&&m.association.role===role&&(operationId===null||m.association.operationId===operationId)&&!m.association.needsReconcile&&m.association.planRevision===s.planRevision&&canonical(m.association.slots)===canonical(s.slots)&&(!full||canonical(m.association.retired||[])===canonical(s.retired))&&(!v2||canonical(m.association.planEvents)===canonical(s.planEvents)))return {workoutId:w.id,resumed:true};
   throw Error('Existing active workout must be preserved');
  }
  if(state.sessions.some(x=>{const m=x.connectedLocalProof;return m?.ownerId===t.ownerId&&(m.association?.sessionId===s.sessionId||m.association?.remoteWorkoutId===v.workoutId)}))throw Error('Guest workout already completed');
  if(workoutHoldClock||restDeadlineMs!==null||workoutSetEditSession)throw Error('Existing workout controls require cleanup');
  // Shared targets only. Resolve all personal recommendations from local
  // history/settings, using the existing engine. No synthetic saved routine.
  const exercises=s.slots.map((slot,i)=>{
   const ex=exById(slot.exerciseId);
   if(exerciseMeasurementType(slot.exerciseId)!==slot.measurement||exerciseLoadType(slot.exerciseId)!==slot.loadType)throw Error('Catalog semantics mismatch');
   const config={...exerciseDefaultRoutineConfig(slot.exerciseId),sets:slot.workingSets,measurementType:slot.measurement,loadType:slot.loadType,routineMode:'guided',trainingGoal:'general',programGuided:false,adaptiveProgression:false,setStructure:null};
   if(slot.measurement==='reps'){config.minReps=slot.min;config.maxReps=slot.max}
   else if(slot.measurement==='duration'){config.minDurationSeconds=slot.min/1000;config.maxDurationSeconds=slot.max/1000}
   else {config.minDistanceMeters=slot.min/1000;config.maxDistanceMeters=slot.max/1000}
   const prev=previousExercise(slot.exerciseId,null,config),rec=buildRecommendation(config,prev,slot.exerciseId);
   return {exerciseId:slot.exerciseId,routineIndex:null,config,targetOverride:null,supersetId:null,skipped:false,expanded:i===0,sets:activeSetsFromRoutineExercise(config,rec,ex),notes:'',connectedOccurrence:{id:crypto.randomUUID(),exerciseId:slot.exerciseId}};
  });
  const date=new Date().toISOString(),w={id:uid(),routineId:null,routineName:'Shared workout',trainingMode:'guided',programId:null,programPhase:'normal',programWeekKey:null,programWeekIndex:null,startDate:date,status:'active',lastSavedAt:date,structureDirty:false,structureNoticeSeen:false,pausedAt:null,pausedDurationMs:0,focusExerciseIndex:0,focusSetIndex:0,deferredExerciseIndexes:[],exercises};
  if(state.sessions.some(x=>x.id===w.id))throw Error('Local identity collision');
  w.connectedLocalProof={ownerId:t.ownerId,workoutId:w.id,revision:0,structureRevision:0,shape:fingerprint(w),association:{sessionId:s.sessionId,remoteWorkoutId:v.workoutId,participantId:v.participantId,role,...(operationId===null?{}:{operationId}),planRevision:s.planRevision,slots:copy(s.slots),...(v2?{planEvents:copy(s.planEvents)}:{}),...(full?{retired:copy(s.retired),lastObservedRevision:s.revision,untouchedBaselines:Object.fromEntries(exercises.map(e=>[e.connectedOccurrence.id,untouchedBaseline(e)]))}:{}),mapping:exercises.map((e,i)=>({occurrenceId:e.connectedOccurrence.id,slotId:s.slots[i].slotId})),needsReconcile:false}};
  if(!same(t,current())||state.activeWorkout)throw Error('Workout changed before launch');
  const meta=copy(state.meta);
  state.activeWorkout=w;
  if(!save()){state.activeWorkout=null;state.meta=meta;throw Error('Local save failed')}
  return {workoutId:w.id,resumed:false};
 }
 // Journal integration proof: compare actual persisted primary state,
 // never invent local confirmation from a network receipt. Finished history
 // is valid evidence too; it does not authorize another workout launch.
 function associationEvidence(t,entry,role){
  if(!same(t,current())||storageWriteBlocked)throw Error('Stale or unavailable workspace');
  const saved=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(!saved||!Array.isArray(saved.sessions))throw Error('Primary state unavailable');
  const find=s=>[s.activeWorkout,...s.sessions].filter(Boolean).filter(w=>w.connectedLocalProof?.association?.operationId===entry.operationId);
  const disk=find(saved),live=find(state);
  if(disk.length===0&&live.length===0)return null;
  if(disk.length!==1||live.length!==1||disk[0].id!==live[0].id)throw Error('Ambiguous local evidence');
  const verify=w=>{
   const m=w.connectedLocalProof,a=m.association,r=entry.receipt;
   if(m.localProofInvalid===true||m.ownerId!==t.ownerId||m.workoutId!==w.id||a.role!==role||a.detached||a.sessionId!==r.sessionId||a.remoteWorkoutId!==r.remoteWorkoutId||a.participantId!==r.participantId)throw Error('Local evidence mismatch');
   return {ownerId:t.ownerId,operationId:entry.operationId,sessionId:a.sessionId,remoteWorkoutId:a.remoteWorkoutId,localWorkoutId:w.id};
  };
  const e=verify(disk[0]);if(JSON.stringify(e)!==JSON.stringify(verify(live[0])))throw Error('Local evidence mismatch');
  return e;
 }
 // Only a committed finished history record authorizes remote finish.
 // Neither active workout nor a journal receipt alone is sufficient.
 function finishedEvidence(t,entry){
  if(!same(t,current())||storageWriteBlocked)throw Error('Stale or unavailable workspace');
  const saved=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(!saved||!Array.isArray(saved.sessions))throw Error('Primary state unavailable');
  const match=s=>s.sessions.filter(w=>w.connectedLocalProof?.association?.operationId===entry.operationId);
  const disk=match(saved),live=match(state);
  if(!disk.length&&!live.length)return null;
  if(disk.length!==1||live.length!==1||disk[0].id!==live[0].id||state.activeWorkout?.id===disk[0].id||saved.activeWorkout?.id===disk[0].id)throw Error('Ambiguous finished evidence');
  if([disk[0],live[0]].some(w=>w.status!=='finished'||w.connectedLocalProof?.finished!==true))throw Error('Missing finished proof');
  return associationEvidence(t,entry,entryRole(entry));
 }
 const entryRole=entry=>entry.intent.kind==='promote'?'host':entry.intent.kind==='prestart'?entry.intent.role:'participant';
 function prestartEvidence(t,entry){if(entry.intent.kind!=='prestart')throw Error('Invalid prestart membership');return associationEvidence(t,entry,entryRole(entry))}
 function capturePrestartCommit(t,entry,handoff){
  if(entry.intent.kind!=='prestart'||!same(t,current())||state.activeWorkout||storageWriteBlocked)throw Error('Existing workout or unavailable workspace');
  const workspace=state,raw=swoleCatStorage.getItem(LSKEY),h=copy(handoff),r=entry.receipt;
  if(h?.snapshot?.version!==2||h.snapshot.sessionId!==r.sessionId||h.snapshot.viewer?.participantId!==r.participantId||h.snapshot.viewer?.workoutId!==r.remoteWorkoutId||h.snapshot.viewer?.role!==entryRole(entry))throw Error('Prestart receipt mismatch');
  return ()=>{
   if(!same(t,current())||state!==workspace||swoleCatStorage.getItem(LSKEY)!==raw||state.activeWorkout)throw Error('Workspace changed before local commit');
   return launchShared(t,h,entry.operationId,entryRole(entry));
  };
 }
 function guestEvidence(t,entry){return associationEvidence(t,entry,'participant')}
 function captureGuestCommit(t,entry,handoff){
  if(!same(t,current())||state.activeWorkout||storageWriteBlocked)throw Error('Existing workout or unavailable workspace');
  const workspace=state,raw=swoleCatStorage.getItem(LSKEY);
  const h=copy(handoff),r=entry.receipt;
  if(h?.snapshot?.sessionId!==r.sessionId||h.snapshot.viewer?.participantId!==r.participantId||h.snapshot.viewer?.workoutId!==r.remoteWorkoutId)throw Error('Handoff receipt mismatch');
  return ()=>{
   if(!same(t,current())||state!==workspace||swoleCatStorage.getItem(LSKEY)!==raw||state.activeWorkout)throw Error('Workspace changed before local commit');
   return launchGuest(t,h,entry.operationId);
  };
 }
 // Host plan is derived from current core occurrences and declared targets.
 // Personal performed loads, notes, focus and progression never enter it.
 function hostSlots(w){
  if(typeof encodeSharedSlot!=='function'||typeof validateSharedSlot!=='function')throw Error('Canonical plan adapter required');
  return w.exercises.map(e=>{
   if(e.skipped||e.supersetId)throw Error('Unsupported shared structure in this proof');
   const measurement=exerciseMeasurementType(e.exerciseId,e.config),loadType=exerciseLoadType(e.exerciseId,e.config),c=e.config;
   const [min,max,valueUnit]=measurement==='reps'?[c.minReps,c.maxReps,'reps']:measurement==='duration'?[c.minDurationSeconds,c.maxDurationSeconds,'s']:[c.minDistanceMeters,c.maxDistanceMeters,'m'];
   const slot=copy(encodeSharedSlot({slotId:e.connectedOccurrence.id,exerciseId:e.exerciseId,measurement,loadType,workingSets:e.sets.filter(s=>(s.type||'working')==='working').length,min,max,valueUnit}));
   validateSharedSlot(slot);return slot;
  });
 }
 const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
 function hostIntent(t,operationId,peerId){
  if(!validId(operationId)||!validId(peerId))throw Error('Invalid promotion intent');
  const p=prepare(t),w=checked(t);
  return {kind:'promote',operationId,peerId,workoutId:p.workoutId,structureRevision:p.structureRevision,slots:hostSlots(w)};
 }
 function hostEvidence(t,entry){
  const e=associationEvidence(t,entry,'host');
  if(e&&e.localWorkoutId!==entry.intent.workoutId)throw Error('Host workout identity mismatch');
  return e;
 }
 function captureHostCommit(t,entry,rawProof){
  const w=checked(t),workspace=state,p=entry.intent,r=entry.receipt,proof=copy(rawProof);
  const check=()=>{
   if(!same(t,current())||state!==workspace||state.activeWorkout!==w||storageWriteBlocked)throw Error('Workspace changed before host commit');
   const m=w.connectedLocalProof;
   if(m.localProofInvalid===true||m.association||w.id!==p.workoutId||m.structureRevision!==p.structureRevision||fingerprint(w)!==m.shape||canonical(hostSlots(w))!==canonical(p.slots)||state.sessions.some(x=>x.id===w.id))throw Error('Stale host structure or association');
   const saved=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null'),dm=saved?.activeWorkout?.connectedLocalProof;
   if(saved?.activeWorkout?.id!==w.id||dm?.localProofInvalid===true||dm?.ownerId!==t.ownerId||dm.structureRevision!==p.structureRevision||dm.shape!==m.shape||dm.association)throw Error('Persisted host changed');
  };
  if(proof?.ownerId!==t.ownerId||proof.operationId!==entry.operationId||proof.sessionId!==r.sessionId||proof.participantId!==r.participantId||proof.remoteWorkoutId!==r.remoteWorkoutId||proof.role!=='host'||proof.status!=='active'||proof.planRevision!==0||!Number.isSafeInteger(proof.revision)||proof.revision<0||canonical(proof.slots)!==canonical(p.slots))throw Error('Host proof mismatch');
  check();
  return ()=>{
   check();const m=w.connectedLocalProof,meta=copy(state.meta);
   w.connectedLocalProof={...m,association:{operationId:entry.operationId,sessionId:r.sessionId,participantId:r.participantId,remoteWorkoutId:r.remoteWorkoutId,role:'host',planRevision:0,slots:copy(p.slots),mapping:p.slots.map(slot=>({slotId:slot.slotId,occurrenceId:slot.slotId})),needsReconcile:false}};
   if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
   return w.id;
  };
 }
 // Only an authenticated, journaled terminal cancellation permits
 // removing the old association. Preserve every personal exercise/set.
 function clearDepartedAssociation(t,entry){
  if(!same(t,current())||storageWriteBlocked||!entry.departureRequested||!entry.departureProof||!entry.receipt)throw Error('Confirmed departure required');
  const r=entry.receipt,p=entry.departureProof;
  if(p.ownerId!==t.ownerId||p.sessionId!==r.sessionId||p.participantId!==r.participantId||p.remoteWorkoutId!==r.remoteWorkoutId||!['removed','finished'].includes(p.status))throw Error('Departure proof mismatch');
  const saved=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(!saved||!Array.isArray(saved.sessions))throw Error('Primary state unavailable');
  const find=s=>[s.activeWorkout,...s.sessions].filter(Boolean).filter(w=>w.connectedLocalProof?.association?.operationId===entry.operationId);
  const disk=find(saved),live=find(state);
  if(!disk.length&&!live.length)return true;
  const expectedId=entry.localWorkoutId||(entry.intent.kind==='promote'?entry.intent.workoutId:null);
  if(disk.length!==1||live.length!==1||disk[0].id!==live[0].id||(expectedId&&live[0].id!==expectedId))throw Error('Ambiguous departure evidence');
  const w=live[0],m=w.connectedLocalProof,a=m.association;
  if(m.localProofInvalid===true||m.ownerId!==t.ownerId||m.workoutId!==w.id||a.role!==entryRole(entry)||a.sessionId!==r.sessionId||a.participantId!==r.participantId||a.remoteWorkoutId!==r.remoteWorkoutId||canonical(disk[0].connectedLocalProof)!==canonical(m))throw Error('Departure association mismatch');
  const meta=copy(state.meta),pending=pendingStateSave,syncRelevant=pendingStateSaveSyncRelevant;
  w.connectedLocalProof={...m,association:null};
  if(!save()){
   w.connectedLocalProof=m;state.meta=meta;if(pending)scheduleStateSave(1000,syncRelevant);
   throw Error('Local departure save failed');
  }
  return true;
 }
 function clearCancelledHost(t,entry){
  if(!same(t,current())||storageWriteBlocked||entry.intent.kind!=='promote'||entry.cancelRequested!==true||entry.cancelConfirmed!==true)throw Error('Confirmed cancellation required');
  const saved=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(!saved||!Array.isArray(saved.sessions))throw Error('Primary state unavailable');
  const find=s=>[s.activeWorkout,...s.sessions].filter(Boolean).filter(w=>w.connectedLocalProof?.association?.operationId===entry.operationId);
  const disk=find(saved),live=find(state);
  if(!disk.length&&!live.length)return true; // interrupted before attach or after clear
  if(disk.length!==1||live.length!==1||disk[0].id!==live[0].id||live[0].id!==entry.intent.workoutId)throw Error('Ambiguous cancellation evidence');
  const w=live[0],m=w.connectedLocalProof,a=m.association,r=entry.receipt;
  if(m.localProofInvalid===true||m.ownerId!==t.ownerId||m.workoutId!==w.id||a.role!=='host'||!r||a.sessionId!==r.sessionId||a.participantId!==r.participantId||a.remoteWorkoutId!==r.remoteWorkoutId||canonical(disk[0].connectedLocalProof)!==canonical(m))throw Error('Cancellation association mismatch');
  const meta=copy(state.meta);
  const pending=pendingStateSave,syncRelevant=pendingStateSaveSyncRelevant;
  w.connectedLocalProof={...m,association:null};
  if(!save()){
   w.connectedLocalProof=m;state.meta=meta;
   if(pending)scheduleStateSave(1000,syncRelevant);
   throw Error('Local cancellation save failed');
  }
  return true;
 }
 function detachHost(t,entry){
  const w=checked(t),m=w.connectedLocalProof,a=m.association,r=entry.receipt;
  if(w.id!==entry.intent.workoutId||!a||a.operationId!==entry.operationId||a.role!=='host'||!r||a.sessionId!==r.sessionId||a.remoteWorkoutId!==r.remoteWorkoutId||a.participantId!==r.participantId)throw Error('Host association mismatch');
  if(a.detached)return true;
  const meta=copy(state.meta);
  w.connectedLocalProof={...m,association:{...a,detached:true,needsReconcile:true}};
  if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
  return true;
 }
 // Baseline for automatically generated replacement exercises. Capture
 // private editable fields, not UI expansion or index. Stored only inside
 // private association metadata; never sent to the server or ordinary sync.
 const untouchedBaseline=e=>canonical({exerciseId:e.exerciseId,config:e.config,sets:e.sets,notes:e.notes,targetOverride:e.targetOverride,skipped:e.skipped,supersetId:e.supersetId});
 // First real-core reconciliation slice: one revisioned replacement at a
 // time, explicit acceptance, append-only personal continuation. Never
 // delete, skip or move a predecessor that may have private work.
 // Only the developer harness supplies a freshly authorized snapshot.
 function reviewSharedReplacement(t,raw,decision='observe'){
  if(!['observe','accept','decline'].includes(decision))throw Error('Explicit replacement decision required');
  const w=checked(t),m=w.connectedLocalProof,a=m.association,s=copy(raw),v=s?.viewer;
  const rev=n=>Number.isSafeInteger(n)&&n>=0;
  if(!a||a.detached||a.needsReconcile||a.pendingBatch||a.pendingStructure||a.planEvents||fingerprint(w)!==m.shape||storageWriteBlocked)throw Error('Local structure requires review');
  if(s?.version!==1||s.status!=='active'||s.sessionId!==a.sessionId||v?.ownerId!==t.ownerId||v.participantId!==a.participantId||v.workoutId!==a.remoteWorkoutId||v.status!=='active'||(a.role==='host'?v.role!=='host':!['participant','editor'].includes(v.role)))throw Error('Foreign or inactive snapshot');
  if(!rev(s.revision)||!rev(s.planRevision)||s.planRevision>s.revision||!rev(v.authorityRevision)||v.authorityRevision>s.revision||s.revision<(a.lastObservedRevision||0)||s.planRevision<a.planRevision)throw Error('Stale snapshot');
  if(!Array.isArray(s.slots)||s.slots.length<1||s.slots.length>80||!Array.isArray(s.retired)||s.slots.length+s.retired.length>1000)throw Error('Invalid shared plan');
  s.slots.forEach(validateSharedSlot);
  if(new Set(s.slots.map(x=>x.slotId)).size!==s.slots.length)throw Error('Duplicate shared slot');
  const oldRetired=a.retired||[];
  if(s.planRevision===a.planRevision){
   if(canonical(s.slots)!==canonical(a.slots)||canonical(s.retired)!==canonical(oldRetired)||a.pendingReplacement)throw Error('Contradictory plan revision');
   return {status:'current',planRevision:a.planRevision};
  }
  // Replay a complete, ordered replacement-only history. The current
  // slice handles one original slot's lineage, even across missed revisions.
  // Never materialize intermediate exercises that are already retired.
  const delta=s.planRevision-a.planRevision,changes=s.retired.slice(oldRetired.length);
  if(delta<1||changes.length!==delta||canonical(s.retired.slice(0,oldRetired.length))!==canonical(oldRetired)||s.slots.length!==a.slots.length)throw Error('Multiple or unsupported plan changes require review');
  const all=[...s.slots,...s.retired.map(r=>r.slot)];
  all.forEach(validateSharedSlot);
  if(new Set(all.map(x=>x.slotId)).size!==all.length)throw Error('Duplicate shared slot history');
  const retirement=changes[0],index=a.slots.findIndex(x=>x.slotId===retirement?.slot?.slotId);
  if(index<0||canonical(retirement.slot)!==canonical(a.slots[index]))throw Error('Unsupported shared plan replacement');
  let previousRevision=oldRetired.at(-1)?.retiredRevision||0;
  let cursor=a.slots[index].slotId;
  const used=new Set([...a.slots,...oldRetired.map(x=>x.slot)].map(x=>x.slotId));
  for(let i=0;i<changes.length;i++){
   const change=changes[i];
   if(Object.keys(change).length!==3||!Object.hasOwn(change,'slot')||!Object.hasOwn(change,'retiredRevision')||!Object.hasOwn(change,'replacedBy')||
    !rev(change.retiredRevision)||change.retiredRevision<=previousRevision||change.retiredRevision>s.revision||
    change.slot.slotId!==cursor||!validId(change.replacedBy)||used.has(change.replacedBy))throw Error('Unsupported or invalid replacement chain');
   previousRevision=change.retiredRevision;cursor=change.replacedBy;used.add(cursor);
  }
  const replacement=s.slots[index];
  if(replacement.slotId!==cursor||s.slots.some((x,i)=>i!==index&&canonical(x)!==canonical(a.slots[i])))throw Error('Unsupported shared plan replacement');
  if(!Array.isArray(a.mapping)||a.mapping.length!==a.slots.length||new Set(a.mapping.map(x=>x.slotId)).size!==a.mapping.length||new Set(a.mapping.filter(x=>x.declined!==true).map(x=>x.occurrenceId)).size!==a.mapping.filter(x=>x.declined!==true).length)throw Error('Invalid local slot mapping');
  for(const slot of a.slots){
   const mapped=a.mapping.find(x=>x.slotId===slot.slotId);
   if(mapped?.declined===true&&mapped.occurrenceId===null)continue;
   if(!validId(mapped?.occurrenceId)||mapped.declined!==undefined)throw Error('Invalid local slot mapping');
   const matches=w.exercises.filter(e=>e.connectedOccurrence?.id===mapped.occurrenceId&&e.exerciseId===slot.exerciseId);
   if(matches.length!==1)throw Error('Local slot mapping changed');
  }
  const oldMapping=a.mapping.find(x=>x.slotId===retirement.slot.slotId);
  const review={planRevision:s.planRevision,retiredSlotId:retirement.slot.slotId,replacement:copy(replacement)};
  // An already displayed review cannot authorize a later substitution.
  // Observe the newer authoritative lineage again before deciding.
  if(a.pendingReplacement&&canonical(a.pendingReplacement)!==canonical(review)){
   if(decision!=='observe'||a.pendingReplacement.retiredSlotId!==review.retiredSlotId||a.pendingReplacement.planRevision>=review.planRevision)throw Error('Replacement review changed');
   const priorIndex=a.pendingReplacement.planRevision-a.planRevision-1;
   if(changes[priorIndex]?.replacedBy!==a.pendingReplacement.replacement.slotId||canonical(changes[priorIndex+1]?.slot)!==canonical(a.pendingReplacement.replacement))throw Error('Replacement review history changed');
  }
  if(decision!=='observe'&&!a.pendingReplacement)throw Error('Observe replacement before accepting or declining');
  // Flush any queued ordinary edit first; do not silently lose pending work.
  if(pendingStateSave){if(!save())throw Error('Pending local save failed');return reviewSharedReplacement(t,s,decision)}
  const disk=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(disk?.activeWorkout?.id!==w.id||canonical(disk.activeWorkout.connectedLocalProof)!==canonical(m))throw Error('Persisted workout changed');
  const meta=copy(state.meta);
  const oldIndex=w.exercises.findIndex(e=>e.connectedOccurrence?.id===oldMapping.occurrenceId),oldExercise=w.exercises[oldIndex];
  const baseline=a.untouchedBaselines?.[oldMapping.occurrenceId];
  // Initial host/guest exercises have no trustworthy generated baseline
  // yet. Only newly created replacement exercises are candidates here.
  // Never automatically discard even untouched work while focused or
  // while any live timer/editor could depend on the current structure.
  const auto=decision==='observe'&&!a.pendingReplacement&&oldIndex>=0&&typeof baseline==='string'&&baseline===untouchedBaseline(oldExercise)&&
   !oldExercise.sets.some(x=>x.done)&&!oldExercise.notes&&w.focusExerciseIndex!==oldIndex&&
   !w.deferredExerciseIndexes?.includes(oldIndex)&&!workoutSetEditSession&&!workoutHoldClock&&restDeadlineMs===null;
  const nextBaseline={...(a.untouchedBaselines||{})};
  delete nextBaseline[oldMapping.occurrenceId];
  if(decision==='decline'){
   const next={...a,planRevision:s.planRevision,slots:copy(s.slots),retired:copy(s.retired),lastObservedRevision:s.revision,pendingReplacement:null,
    mapping:a.mapping.map(x=>x.slotId===oldMapping.slotId?{slotId:replacement.slotId,occurrenceId:null,declined:true}:x),
    personalContinuations:[...(a.personalContinuations||[]),...(oldMapping.declined?[]:[copy(oldMapping)])],
    untouchedBaselines:nextBaseline,needsReconcile:false};
   w.connectedLocalProof={...m,association:next};
   if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
   return {status:'declined',planRevision:s.planRevision};
  }
  if(decision==='observe'&&!auto){
   if(a.pendingReplacement&&a.lastObservedRevision===s.revision)return {status:'review-required',...copy(review)};
   w.connectedLocalProof={...m,association:{...a,pendingReplacement:review,lastObservedRevision:s.revision}};
   if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
   return {status:'review-required',...copy(review)};
  }
  const ex=exById(replacement.exerciseId);
  if(!ex||exerciseMeasurementType(replacement.exerciseId)!==replacement.measurement||exerciseLoadType(replacement.exerciseId)!==replacement.loadType)throw Error('Catalog semantics mismatch');
  if((!auto&&w.exercises.length>=80)||m.structureRevision>=Number.MAX_SAFE_INTEGER-1)throw Error('Local workout capacity exceeded');
  const config={...exerciseDefaultRoutineConfig(replacement.exerciseId),sets:replacement.workingSets,measurementType:replacement.measurement,loadType:replacement.loadType,routineMode:'guided',trainingGoal:'general',programGuided:false,adaptiveProgression:false,setStructure:null};
  if(replacement.measurement==='reps'){config.minReps=replacement.min;config.maxReps=replacement.max}
  else if(replacement.measurement==='duration'){config.minDurationSeconds=replacement.min/1000;config.maxDurationSeconds=replacement.max/1000}
  else {config.minDistanceMeters=replacement.min/1000;config.maxDistanceMeters=replacement.max/1000}
  const prev=previousExercise(replacement.exerciseId,null,config),rec=buildRecommendation(config,prev,replacement.exerciseId);
  const occurrenceId=crypto.randomUUID(),exercise={exerciseId:replacement.exerciseId,routineIndex:null,config,targetOverride:null,supersetId:null,skipped:false,expanded:false,sets:activeSetsFromRoutineExercise(config,rec,ex),notes:'',connectedOccurrence:{id:occurrenceId,exerciseId:replacement.exerciseId}};
  // Append only. All previous indices, focus, active edit and timer object
  // references remain stable. Old exercise is now personal continuation,
  // not part of the current shared mapping; its work still counts in history.
  if(auto)w.exercises[oldIndex]=exercise;else w.exercises.push(exercise);
  nextBaseline[occurrenceId]=untouchedBaseline(exercise);
  const next={...a,planRevision:s.planRevision,slots:copy(s.slots),retired:copy(s.retired),lastObservedRevision:s.revision,pendingReplacement:null,
   mapping:a.mapping.map(x=>x.slotId===oldMapping.slotId?{slotId:replacement.slotId,occurrenceId}:x),
   personalContinuations:[...(a.personalContinuations||[]),...(!auto&&!oldMapping.declined?[copy(oldMapping)]:[])],
   untouchedBaselines:nextBaseline,needsReconcile:false};
  w.connectedLocalProof={...m,shape:fingerprint(w),structureRevision:m.structureRevision+1,association:next};
  if(!save()){if(auto)w.exercises[oldIndex]=oldExercise;else w.exercises.pop();w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
  // UI refresh is deliberately separate: rendering during an active editor
  // or timer may disturb focus; this gate is the storage/core contract only.
  return {status:auto?'auto-applied':'applied',planRevision:s.planRevision,occurrenceId};
 }
 // Atomic multi-lineage review. A batch is scoped to an exact observed
 // plan revision. All new local exercises are staged before the one save.
 // No automatic deletion in this path; each choice is accept or decline.
 function reviewSharedBatch(t,raw,decision=null){
  if(typeof deriveLineages!=='function')throw Error('Replacement lineage adapter required');
  const w=checked(t),m=w.connectedLocalProof,a=m.association,s=copy(raw),v=s?.viewer;
  const rev=n=>Number.isSafeInteger(n)&&n>=0;
  if(!a||a.detached||a.needsReconcile||a.pendingStructure||a.planEvents||fingerprint(w)!==m.shape||storageWriteBlocked)throw Error('Local structure requires review');
  if(s?.version!==1||s.status!=='active'||s.sessionId!==a.sessionId||v?.ownerId!==t.ownerId||v.participantId!==a.participantId||v.workoutId!==a.remoteWorkoutId||v.status!=='active'||(a.role==='host'?v.role!=='host':!['participant','editor'].includes(v.role)))throw Error('Foreign or inactive snapshot');
  if(!rev(s.revision)||!rev(v.authorityRevision)||v.authorityRevision>s.revision||s.revision<(a.lastObservedRevision||0))throw Error('Stale snapshot');
  const lines=copy(deriveLineages(a,s));
  if(!lines.length){if(a.pendingBatch||a.pendingReplacement)throw Error('Contradictory pending batch');return {status:'current',planRevision:a.planRevision}}
  if(lines.length<2)throw Error('Use single replacement review');
  const proposal={planRevision:s.planRevision,slots:copy(s.slots),retired:copy(s.retired),items:lines.map(l=>({retiredSlotId:l.retiredSlotId,replacement:copy(l.replacement)}))};
  const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
  // A single pending proposal may become an independent multi-slot batch.
  // Prove the old proposal against the exact chronological prefix before
  // replacing it. No prior button press or choice carries forward.
  if(a.pendingReplacement){
   const p=a.pendingReplacement,delta=p.planRevision-a.planRevision,history=s.retired.slice((a.retired||[]).length);
   if(decision!==null||a.pendingBatch||!Number.isSafeInteger(delta)||delta<1||p.planRevision>=proposal.planRevision)throw Error('Observe newer batch before deciding');
   const line=lines.find(l=>l.retiredSlotId===p.retiredSlotId);
   const prefix=history.slice(0,delta);
   if(!line||prefix.length!==delta||canonical(prefix)!==canonical(line.steps.slice(0,delta))||prefix.at(-1)?.replacedBy!==p.replacement.slotId)throw Error('Single review history changed');
   const observed=history.find(x=>x.slot.slotId===p.replacement.slotId)?.slot||s.slots.find(x=>x.slotId===p.replacement.slotId);
   if(canonical(observed)!==canonical(p.replacement))throw Error('Single review history changed');
  }
  if(a.pendingBatch&&canonical(a.pendingBatch)!==canonical(proposal)){
   if(decision!==null||a.pendingBatch.planRevision>=proposal.planRevision)throw Error('Batch review changed');
   deriveLineages(a.pendingBatch,s);
  }
  if(decision!==null&&(!a.pendingBatch||!exact(decision,['planRevision','choices'])||decision.planRevision!==proposal.planRevision||!Array.isArray(decision.choices)||decision.choices.length!==lines.length))throw Error('Observe exact batch before deciding');
  if(!Array.isArray(a.mapping)||a.mapping.length!==a.slots.length||new Set(a.mapping.map(x=>x.slotId)).size!==a.mapping.length||new Set(a.mapping.filter(x=>x.declined!==true).map(x=>x.occurrenceId)).size!==a.mapping.filter(x=>x.declined!==true).length)throw Error('Invalid local slot mapping');
  for(const slot of a.slots){
   const mapped=a.mapping.find(x=>x.slotId===slot.slotId);
   if(mapped?.declined===true&&mapped.occurrenceId===null)continue;
   if(!validId(mapped?.occurrenceId)||mapped.declined!==undefined||w.exercises.filter(e=>e.connectedOccurrence?.id===mapped.occurrenceId&&e.exerciseId===slot.exerciseId).length!==1)throw Error('Local slot mapping changed');
  }
  if(pendingStateSave){if(!save())throw Error('Pending local save failed');return reviewSharedBatch(t,s,decision)}
  const disk=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(disk?.activeWorkout?.id!==w.id||canonical(disk.activeWorkout.connectedLocalProof)!==canonical(m))throw Error('Persisted workout changed');
  const meta=copy(state.meta);
  if(decision===null){
   if(canonical(a.pendingBatch)===canonical(proposal)&&a.lastObservedRevision===s.revision)return {status:'review-required',...copy(proposal)};
   w.connectedLocalProof={...m,association:{...a,pendingReplacement:null,pendingBatch:proposal,lastObservedRevision:s.revision}};
   if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
   return {status:'review-required',...copy(proposal)};
  }
  const choices=copy(decision.choices);
  if(choices.some(c=>!exact(c,['retiredSlotId','replacementSlotId','decision'])||!['accept','decline'].includes(c.decision)||!lines.some(l=>l.retiredSlotId===c.retiredSlotId&&l.replacement.slotId===c.replacementSlotId))||new Set(choices.map(c=>c.retiredSlotId)).size!==lines.length)throw Error('Invalid batch choices');
  const accepted=choices.filter(c=>c.decision==='accept').length;
  if(w.exercises.length+accepted>80||(accepted&&m.structureRevision>=Number.MAX_SAFE_INTEGER-1))throw Error('Local workout capacity exceeded');
  const additions=[],mapping=copy(a.mapping),personal=copy(a.personalContinuations||[]),baselines=copy(a.untouchedBaselines||{});
  for(const line of lines){
   const i=mapping.findIndex(x=>x.slotId===line.retiredSlotId),old=mapping[i],replacement=line.replacement,choice=choices.find(c=>c.retiredSlotId===line.retiredSlotId);
   if(!old.declined){personal.push(copy(old));delete baselines[old.occurrenceId]}
   if(choice.decision==='decline'){mapping[i]={slotId:replacement.slotId,occurrenceId:null,declined:true};continue}
   const ex=exById(replacement.exerciseId);
   if(!ex||exerciseMeasurementType(replacement.exerciseId)!==replacement.measurement||exerciseLoadType(replacement.exerciseId)!==replacement.loadType)throw Error('Catalog semantics mismatch');
   const config={...exerciseDefaultRoutineConfig(replacement.exerciseId),sets:replacement.workingSets,measurementType:replacement.measurement,loadType:replacement.loadType,routineMode:'guided',trainingGoal:'general',programGuided:false,adaptiveProgression:false,setStructure:null};
   if(replacement.measurement==='reps'){config.minReps=replacement.min;config.maxReps=replacement.max}
   else if(replacement.measurement==='duration'){config.minDurationSeconds=replacement.min/1000;config.maxDurationSeconds=replacement.max/1000}
   else {config.minDistanceMeters=replacement.min/1000;config.maxDistanceMeters=replacement.max/1000}
   const prev=previousExercise(replacement.exerciseId,null,config),rec=buildRecommendation(config,prev,replacement.exerciseId);
   const occurrenceId=crypto.randomUUID(),exercise={exerciseId:replacement.exerciseId,routineIndex:null,config,targetOverride:null,supersetId:null,skipped:false,expanded:false,sets:activeSetsFromRoutineExercise(config,rec,ex),notes:'',connectedOccurrence:{id:occurrenceId,exerciseId:replacement.exerciseId}};
   additions.push(exercise);baselines[occurrenceId]=untouchedBaseline(exercise);mapping[i]={slotId:replacement.slotId,occurrenceId};
  }
  const length=w.exercises.length;
  w.exercises.push(...additions);
  const next={...a,planRevision:s.planRevision,slots:copy(s.slots),retired:copy(s.retired),mapping,personalContinuations:personal,untouchedBaselines:baselines,pendingBatch:null,lastObservedRevision:s.revision,needsReconcile:false};
  w.connectedLocalProof={...m,shape:fingerprint(w),structureRevision:m.structureRevision+(accepted?1:0),association:next};
  if(!save()){w.exercises.splice(length);w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
  return {status:'applied',planRevision:s.planRevision,accepted,declined:lines.length-accepted};
 }
 // Structural review is explicit, revision-bound and local only. This
 // slice supports reorder and target edits after a verified applied plan.
 // No set deletion, including incomplete personal inputs.
 function reviewSharedStructure(t,raw,decision=null){
  if(typeof deriveStructure!=='function')throw Error('Structure history adapter required');
  const w=checked(t),m=w.connectedLocalProof,a=m.association,h=copy(raw),s=h?.snapshot,v=s?.viewer;
  const rev=n=>Number.isSafeInteger(n)&&n>=0;
  if(!a||a.detached||a.needsReconcile||a.pendingReplacement||a.pendingBatch||fingerprint(w)!==m.shape||storageWriteBlocked)throw Error('Local structure requires review');
  if(h?.version!==2||s?.version!==1||s.status!=='active'||s.sessionId!==a.sessionId||v?.ownerId!==t.ownerId||v.participantId!==a.participantId||v.workoutId!==a.remoteWorkoutId||v.status!=='active'||(a.role==='host'?v.role!=='host':!['participant','editor'].includes(v.role)))throw Error('Foreign or inactive snapshot');
  if(!rev(s.revision)||!rev(v.authorityRevision)||v.authorityRevision>s.revision||s.revision<(a.lastObservedRevision||0))throw Error('Stale snapshot');
  const unified=typeof deriveUnified==='function'?deriveUnified(a,s,h.planEvents):null;
  const events=unified?unified.events:deriveStructure(a,s,h.planEvents);
  const lines=unified?unified.lines:s.slots.map(slot=>({originalSlotId:slot.slotId,currentSlotId:slot.slotId,replaced:false,targetsChanged:events.some(e=>e.type==='change_targets'&&e.payload.slotId===slot.slotId),slot}));
  if(!events.length){if(a.pendingStructure)throw Error('Contradictory pending structure');return {status:'current',planRevision:a.planRevision}}
  const proposal={planRevision:s.planRevision,slots:copy(s.slots),retired:copy(s.retired),planEvents:copy(h.planEvents)};
  if(a.pendingStructure&&canonical(a.pendingStructure)!==canonical(proposal)){
   if(decision!==null||a.pendingStructure.planRevision>=proposal.planRevision)throw Error('Structure review changed');
   if(deriveUnified)deriveUnified(a.pendingStructure,s,h.planEvents);else deriveStructure(a.pendingStructure,s,h.planEvents);
  }
  if(decision!==null&&(!a.pendingStructure||!decision||Object.keys(decision).length!==2||decision.planRevision!==proposal.planRevision||!['accept','decline'].includes(decision.choice)))throw Error('Observe exact structure before deciding');
  if(!Array.isArray(a.mapping)||a.mapping.length!==a.slots.length||new Set(a.mapping.map(x=>x.slotId)).size!==a.mapping.length||new Set(a.mapping.filter(x=>x.declined!==true).map(x=>x.occurrenceId)).size!==a.mapping.filter(x=>x.declined!==true).length)throw Error('Invalid local slot mapping');
  const bySlot=new Map();
  for(const slot of a.slots){
   const mapped=a.mapping.find(x=>x.slotId===slot.slotId);
   if(mapped?.declined===true&&mapped.occurrenceId===null)continue;
   const matches=w.exercises.filter(e=>e.connectedOccurrence?.id===mapped?.occurrenceId&&e.exerciseId===slot.exerciseId);
   if(!validId(mapped?.occurrenceId)||mapped.declined!==undefined||matches.length!==1)throw Error('Local slot mapping changed');
   bySlot.set(slot.slotId,matches[0]);
  }
  if(pendingStateSave){
   const syncRelevant=pendingStateSaveSyncRelevant;
   // The ordinary save clears its pending flag before writing. If the
   // preflight fails, keep the unsaved private inputs scheduled for retry
   // without applying any shared structure.
   if(!save({syncRelevant})){
    scheduleStateSave(1000,syncRelevant);
    throw Error('Pending local save failed');
   }
   return reviewSharedStructure(t,h,decision);
  }
  const disk=JSON.parse(swoleCatStorage.getItem(LSKEY)||'null');
  if(disk?.activeWorkout?.id!==w.id||canonical(disk.activeWorkout.connectedLocalProof)!==canonical(m))throw Error('Persisted workout changed');
  const meta=copy(state.meta);
  if(decision===null){
   if(canonical(a.pendingStructure)===canonical(proposal)&&a.lastObservedRevision===s.revision)return {status:'review-required',...copy(proposal)};
   w.connectedLocalProof={...m,association:{...a,pendingStructure:proposal,lastObservedRevision:s.revision}};
   if(!save()){w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed')}
   return {status:'review-required',...copy(proposal)};
  }
  const accepting=decision.choice==='accept',orderChanged=unified?unified.reorder:canonical(a.slots.map(x=>x.slotId))!==canonical(s.slots.map(x=>x.slotId));
  // Reorder only at a safe index boundary. Timers that do not depend on
  // exercise indices (rest countdown) are not interrupted.
  if(accepting&&orderChanged&&(workoutSetEditSession||workoutHoldClock||firstExerciseWeightSeedTimers.size||workoutIncomingExerciseCue||workoutSetAdvanceCue||document.activeElement?.matches?.('#workout input, #workout textarea')))return {status:'controls-busy',planRevision:s.planRevision};
  const oldOrder=w.exercises.slice(),nextOrder=oldOrder.slice(),oldFocus=w.focusExerciseIndex,oldDeferred=w.deferredExerciseIndexes;
  const focused=oldOrder[oldFocus],deferred=(oldDeferred||[]).map(i=>oldOrder[i]);
  const patches=[],baselines=copy(a.untouchedBaselines||{}),mapping=[],personal=copy(a.personalContinuations||[]),newExercises=[];
  // Resolve the terminal lineages without mutating core state. The old
  // exercise stays a personal continuation even if it was untouched.
  for(const line of lines){
   const old=a.mapping.find(x=>x.slotId===line.originalSlotId),slot=line.slot;
   if(!old)throw Error('Missing original mapping');
   if(!line.replaced){mapping.push(copy(old));continue}
   if(!old.declined){personal.push(copy(old));delete baselines[old.occurrenceId]}
   if(!accepting){mapping.push({slotId:slot.slotId,occurrenceId:null,declined:true});continue}
   const ex=exById(slot.exerciseId);
   if(!ex||slot.measurement!=='reps'||exerciseMeasurementType(slot.exerciseId)!==slot.measurement||exerciseLoadType(slot.exerciseId)!==slot.loadType)throw Error('Unsupported replacement semantics');
   const config={...exerciseDefaultRoutineConfig(slot.exerciseId),sets:slot.workingSets,measurementType:slot.measurement,loadType:slot.loadType,routineMode:'guided',trainingGoal:'general',programGuided:false,adaptiveProgression:false,setStructure:null,minReps:slot.min,maxReps:slot.max};
   const prev=previousExercise(slot.exerciseId,null,config),rec=buildRecommendation(config,prev,slot.exerciseId);
   const occurrenceId=crypto.randomUUID(),exercise={exerciseId:slot.exerciseId,routineIndex:null,config,targetOverride:null,supersetId:null,skipped:false,expanded:false,sets:activeSetsFromRoutineExercise(config,rec,ex),notes:'',connectedOccurrence:{id:occurrenceId,exerciseId:slot.exerciseId}};
   newExercises.push(exercise);baselines[occurrenceId]=untouchedBaseline(exercise);
   mapping.push({slotId:slot.slotId,occurrenceId});bySlot.set(slot.slotId,exercise);
  }
  if(oldOrder.length+newExercises.length>80)throw Error('Local workout capacity exceeded');
  nextOrder.push(...newExercises);
  for(const line of lines)if(line.replaced)bySlot.delete(line.originalSlotId);
  let addedSets=0,retainedExtraSets=0;
  if(accepting){
   if(orderChanged){
    const mapped=new Set(bySlot.values()),positions=nextOrder.map((e,i)=>mapped.has(e)?i:-1).filter(i=>i>=0);
    const ordered=s.slots.map(x=>bySlot.get(x.slotId)).filter(Boolean);
    if(positions.length!==ordered.length)throw Error('Invalid reordered mapping');
    positions.forEach((i,j)=>{nextOrder[i]=ordered[j]});
   }
   for(const line of lines){
    const slot=line.slot;
    if(line.replaced||!line.targetsChanged||!bySlot.has(slot.slotId))continue;
    const e=bySlot.get(slot.slotId),ex=exById(e.exerciseId);
    if(!ex||!['reps','duration','distance'].includes(slot.measurement)||exerciseMeasurementType(e.exerciseId,e.config)!==slot.measurement||exerciseLoadType(e.exerciseId,e.config)!==slot.loadType)throw Error('Unsupported local target semantics');
    // Preserve all old set references, including incomplete inputs.
    const config={...e.config,sets:slot.workingSets};
    if(slot.measurement==='reps'){config.minReps=slot.min;config.maxReps=slot.max}
    else if(slot.measurement==='duration'){config.minDurationSeconds=slot.min/1000;config.maxDurationSeconds=slot.max/1000}
    else {config.minDistanceMeters=slot.min/1000;config.maxDistanceMeters=slot.max/1000}
    // Do not alter metric targets while the exercise's live input/hold
    // controls are in use. Rest countdown is independent and stays intact.
    if(slot.measurement!=='reps'&&(workoutHoldClock||workoutSetEditSession||document.activeElement?.matches?.('#workout input, #workout textarea')))return {status:'controls-busy',planRevision:s.planRevision};
    const working=workingSetIndexes(e).length,extra=Math.max(0,slot.workingSets-working);
    const prev=previousExercise(e.exerciseId,w.programId||null,config),rec=workoutExerciseRecommendation(config,prev,e.exerciseId);
    const additions=[];
    if(slot.measurement==='reps'){
     for(let i=working;i<working+extra;i++){
      additions.push({weight:roundLoad(Number(rec.weights?.[i]??rec.weight??0)),reps:Math.max(1,Math.round(Number(rec.targetReps?.[i]??config.minReps))),durationSeconds:0,distanceMeters:0,metricRecorded:false,weightEntered:true,done:false,rir:'',type:'working',pr:''});
     }
    }else if(extra){
     // Use the same metric-specific set initialization as an ordinary
     // workout. Never prefill measured time/distance from shared targets.
     const fresh=activeSetsFromRoutineExercise(config,rec,ex).filter(x=>(x.type||'working')==='working');
     if(fresh.length!==slot.workingSets)throw Error('Unexpected metric working sets');
     additions.push(...fresh.slice(working));
    }
    patches.push({e,oldConfig:e.config,config,oldLength:e.sets.length,additions});
    addedSets+=extra;retainedExtraSets+=Math.max(0,working-slot.workingSets);
    delete baselines[e.connectedOccurrence.id];
   }
  }
  const reordered=oldOrder.some((e,i)=>e!==nextOrder[i]),changed=reordered||newExercises.length>0||patches.length>0;
  if(changed&&m.structureRevision>=Number.MAX_SAFE_INTEGER-1)throw Error('Local workout capacity exceeded');
  if(reordered||newExercises.length){
   w.exercises.splice(0,w.exercises.length,...nextOrder);
   w.focusExerciseIndex=focused?nextOrder.indexOf(focused):oldFocus;
   w.deferredExerciseIndexes=deferred.filter(Boolean).map(e=>nextOrder.indexOf(e));
  }
  for(const p of patches){p.e.config=p.config;p.e.sets.push(...p.additions)}
  const next={...a,planRevision:s.planRevision,slots:copy(s.slots),retired:copy(s.retired),planEvents:copy(h.planEvents),mapping,personalContinuations:personal,untouchedBaselines:baselines,pendingStructure:null,lastObservedRevision:s.revision,needsReconcile:false,
   ...(accepting?{}:{declinedStructureRevisions:[...(a.declinedStructureRevisions||[]),s.planRevision]})};
  w.connectedLocalProof={...m,shape:fingerprint(w),structureRevision:m.structureRevision+(changed?1:0),association:next};
  if(!save()){
   for(const p of patches){p.e.config=p.oldConfig;p.e.sets.splice(p.oldLength)}
   if(reordered||newExercises.length){w.exercises.splice(0,w.exercises.length,...oldOrder);w.focusExerciseIndex=oldFocus;w.deferredExerciseIndexes=oldDeferred}
   w.connectedLocalProof=m;state.meta=meta;throw Error('Local save failed');
  }
  return {status:accepting?'applied':'declined',planRevision:s.planRevision,reordered,addedSets,retainedExtraSets,replacements:lines.filter(l=>l.replaced).length};
 }
 // Saved standalone routine projection. Shared plans deliberately omit
 // personal loads, notes, program progression, rest and custom exercises.
 function readPlans(t){
  if(!same(t,current())||storageWriteBlocked||typeof encodeSharedSlot!=='function')throw Error('Workspace unavailable');
  const out=[];
  for(const r of state.routines){
   if(r.archivedAt||!validId(r.id)||typeof r.name!=='string'||!r.name.trim()||!Array.isArray(r.exercises)||r.exercises.length<1||r.exercises.length>80)continue;
   try{
    const slots=r.exercises.map((e,i)=>{
     if(e.supersetGroup||e.setStructure||!LIBRARY.some(x=>x.id===e.exerciseId))throw Error('Unsupported shared routine');
     const measurement=exerciseMeasurementType(e.exerciseId,e),loadType=exerciseLoadType(e.exerciseId,e);
     if(measurement!==exerciseMeasurementType(e.exerciseId)||loadType!==exerciseLoadType(e.exerciseId))throw Error('Catalog semantics mismatch');
     const [min,max,valueUnit]=measurement==='reps'?[e.minReps,e.maxReps,'reps']:measurement==='duration'?[e.minDurationSeconds,e.maxDurationSeconds,'s']:[e.minDistanceMeters,e.maxDistanceMeters,'m'];
     const slotId=r.id+':'+i;if(!validId(slotId)||!validId(e.exerciseId))throw Error('Invalid slot identity');
     const slot=copy(encodeSharedSlot({slotId,exerciseId:e.exerciseId,measurement,loadType,workingSets:e.sets,min,max,valueUnit}));validateSharedSlot(slot);return slot;
    });
    out.push({id:r.id,name:r.name,slots});
   }catch{} // Unsupported routines remain fully usable in solo training.
  }
  return copy(out);
 }
 function sharedEditCatalog(t){
  if(!same(t,current())||storageWriteBlocked)throw Error('Workspace unavailable');
  return copy(LIBRARY.filter(e=>validId(e.id)).map(e=>({exerciseId:e.id,measurement:exerciseMeasurementType(e.id),loadType:exerciseLoadType(e.id)})).filter(e=>['reps','duration','distance'].includes(e.measurement)&&['external','assistance','bodyweight'].includes(e.loadType)));
 }
 function exerciseName(id){return exById(id)?.name||id}
 return Object.freeze({readPlans,sharedEditCatalog,exerciseName,getWorkoutId:()=>state.activeWorkout?.id??null,hasActiveWorkout:()=>!!state.activeWorkout,prepare,attach,launchGuest,guestEvidence,finishedEvidence,captureGuestCommit,capturePrestartCommit,prestartEvidence,hostIntent,hostEvidence,captureHostCommit,detachHost,clearCancelledHost,clearDepartedAssociation,reviewSharedReplacement,reviewSharedBatch,reviewSharedStructure,inspect(t){return copy(checked(t).connectedLocalProof)}});
}
