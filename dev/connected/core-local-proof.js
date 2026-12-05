// Developer-only bridge. Not in index.html or scripts/build-web.mjs.
// Tests actual core save/finalize in one JS context with synthetic identity.
// localStorage single-key save is NOT cross-tab CAS or production durability.
function installConnectedLocalProof(getIdentity){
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
  const t=current(),old=w.connectedLocalProof,previous=w.exercises.map(e=>[e,e.connectedOccurrence]);
  if(old&&old.ownerId!==t.ownerId)throw Error('Foreign workout metadata');
  const restore=()=>{if(old===undefined)delete w.connectedLocalProof;else w.connectedLocalProof=old;for(const [e,v] of previous){if(v===undefined)delete e.connectedOccurrence;else e.connectedOccurrence=v}};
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
  }catch(e){restore();throw e}
 }
 connectedLocalProofHooks={beforeSave,stageFinish(w,session){
  if(w.connectedLocalProof)session.connectedLocalProof={...copy(w.connectedLocalProof),finished:true};
 }};
 function checked(t){
  if(!same(t,current()))throw Error('Stale identity');
  const w=state.activeWorkout;
  if(!w||w.connectedLocalProof?.ownerId!==t.ownerId||w.connectedLocalProof.workoutId!==w.id)throw Error('No owner-bound workout');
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
 return Object.freeze({prepare,attach,inspect(t){return copy(checked(t).connectedLocalProof)}});
}
