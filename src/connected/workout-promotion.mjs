// Phase 04a: isolated atomic association contract for existing core workouts.
// The store is a future transactional core adapter, NOT localStorage or the
// existing owner-workspace mock. No actual network, timer or core integration.
// All core writers must participate in the same revision/structure fence.
import {encodePlanSlot,validatePlanSlot} from './measurement.mjs';
const copy=structuredClone;
const fail=m=>{throw Error(m)};
const id=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9_:-]{1,180}$/.test(v))fail('Invalid identity');return v};
const rev=v=>{if(!Number.isSafeInteger(v)||v<0||v>=Number.MAX_SAFE_INTEGER)fail('Invalid revision');return v};
const canonical=v=>JSON.stringify(v,(_,x)=>x&&Object.getPrototypeOf(x)===Object.prototype?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const equal=(a,b)=>canonical(a)===canonical(b);
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const sameContext=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const active=w=>{if(!w||w.status!=='active'||!Array.isArray(w.exercises)||!w.exercises.length||w.exercises.length>80)fail('No supported active workout');id(w.id);return w};
function currentPlan(row,operationId,resolveExercise){
 const w=active(row.core.activeWorkout);rev(row.structureRevision);
 // Occurrence IDs are supplied by the trusted core adapter. Current core
 // stores positional exercise indices, so durable stable IDs are a gate.
 if(!Array.isArray(row.occurrenceIds)||row.occurrenceIds.length!==w.exercises.length||new Set(row.occurrenceIds).size!==row.occurrenceIds.length)fail('Stable occurrence mapping required');
 const mapping=[],slots=[];
 for(let i=0;i<w.exercises.length;i++){
  const e=w.exercises[i],occurrenceId=id(row.occurrenceIds[i]),exerciseId=id(e.exerciseId);
  const semantics=resolveExercise(exerciseId,copy(e.config));
  if(!semantics||semantics.exerciseId!==exerciseId||!['reps','duration','distance'].includes(semantics.measurement)||!['external','assistance','bodyweight'].includes(semantics.loadType))fail('Unsupported exercise semantics');
  // Only declared intended working-set targets, never actual logs, weight,
  // target override, progression, notes, set focus or timer data.
  const c=e.config||{},measurement=semantics.measurement;
  const [min,max,valueUnit]=measurement==='reps'?[c.minReps,c.maxReps,'reps']:measurement==='duration'?[c.minDurationSeconds,c.maxDurationSeconds,'s']:[c.minDistanceMeters,c.maxDistanceMeters,'m'];
  const slot=encodePlanSlot({slotId:id(operationId+':'+i),exerciseId,loadType:semantics.loadType,measurement,workingSets:c.sets,min,max,valueUnit});
  mapping.push({occurrenceId,slotId:slot.slotId,exerciseId});
  slots.push(slot);
 }
 return {workoutId:w.id,structureRevision:row.structureRevision,mapping,slots};
}
function checkProof(p){
 if(!exact(p,['ownerId','operationId','sessionId','participantId','remoteWorkoutId','role','status','revision','planRevision','slots'])||p.role!=='host'||p.status!=='active')fail('Invalid promotion proof');
 for(const k of ['ownerId','operationId','sessionId','participantId','remoteWorkoutId'])id(p[k]);
 rev(p.revision);rev(p.planRevision);if(p.planRevision>p.revision||!Array.isArray(p.slots))fail('Invalid promotion revision');
 p.slots.forEach(validatePlanSlot);
 return p;
}
export function createPromotionAdapter({store,getIdentity,resolveExercise}){
 if(typeof store?.read!=='function'||typeof store?.compareAndSwap!=='function'||typeof getIdentity!=='function'||typeof resolveExercise!=='function')fail('Transactional store and trusted adapters required');
 function guard(t,row){
  if(!sameContext(t,getIdentity())||!sameContext(t,row.context)||row.ownerId!==t.ownerId)fail('Stale or foreign owner context');
  id(t.ownerId);id(t.generation);rev(row.revision);rev(row.structureRevision);
  if(!Array.isArray(row.intents)||!Array.isArray(row.associations)||!Array.isArray(row.core?.sessions))fail('Invalid promotion store');
 }
 async function read(t){const row=await store.read();guard(t,row);return row}
 async function change(t,fn){
  const previous=await read(t),next=copy(previous),result=fn(next);
  // Association-only transition. Do not modify ANY existing personal data.
  if(!equal(previous.core,next.core)||!equal(previous.occurrenceIds,next.occurrenceIds)||previous.structureRevision!==next.structureRevision)fail('Core mutation forbidden');
  guard(t,previous);
  if(equal(previous,next))return copy(result);
  next.revision=rev(previous.revision)+1;
  if(!await store.compareAndSwap(previous.revision,next))fail('Concurrent core change; reopen and review');
  if(!sameContext(t,getIdentity()))fail('Identity changed after commit; reopen correct owner');
  return copy(result);
 }
 function intent(row,op){id(op);const p=row.intents.find(x=>x.operationId===op);if(!p)fail('Unknown promotion');return p}
 function association(row,workoutId){return row.associations.find(x=>x.workoutId===workoutId)}
 function unchanged(row,p){
  const plan=currentPlan(row,p.operationId,resolveExercise);
  if(!equal(plan,p.plan))fail('Workout structure changed; do not attach stale plan');
 }
 function payload(p){return {operationId:p.operationId,slots:copy(p.plan.slots)}}
 return Object.freeze({
  // Explicit action, persisted intent before sending. Existing workout ID
  // remains authoritative, remote workout identity is a separate binding.
  async prepare(t,operationId){
   id(operationId);
   return change(t,row=>{
    const prior=row.intents.find(x=>x.operationId===operationId);
    if(prior){if(prior.status!=='pending')fail('Operation no longer pending');unchanged(row,prior);return payload(prior)}
    const plan=currentPlan(row,operationId,resolveExercise);
    if(row.intents.some(x=>x.remoteCleanupRequired===true)||row.associations.some(x=>x.remoteCleanupRequired===true))fail('Reconcile prior remote cleanup before creating another session');
    if(row.core.sessions.some(s=>s.id===plan.workoutId)||association(row,plan.workoutId)||row.intents.some(x=>x.plan.workoutId===plan.workoutId&&x.status==='pending'))fail('Workout already associated or pending');
    const p={operationId,plan,status:'pending'};row.intents.push(p);return payload(p);
   });
  },
  async retryPayload(t,operationId){
   const row=await read(t),p=intent(row,operationId);
   if(p.status!=='pending')fail('Operation no longer pending');unchanged(row,p);
   if(!sameContext(t,getIdentity()))fail('Stale context');
   return payload(p);
  },
  async attach(t,rawProof){
   const proof=copy(checkProof(rawProof));
   return change(t,row=>{
    if(proof.ownerId!==t.ownerId)fail('Foreign promotion proof');
    const p=intent(row,proof.operationId);
    if(p.status==='attached'){
     const a=association(row,p.plan.workoutId);
     if(!a||a.detached||!equal(a.proof,proof)||row.core.activeWorkout?.id!==a.workoutId)fail('Association no longer active or proof changed');
     return a;
    }
    if(p.status!=='pending')fail('Promotion cancelled or closed');
    unchanged(row,p);
    if(!equal(p.plan.slots,proof.slots)||proof.planRevision!==0)fail('Server plan changed before association');
    if(row.core.sessions.some(s=>s.id===p.plan.workoutId)||association(row,p.plan.workoutId)||row.associations.some(a=>a.proof.sessionId===proof.sessionId||a.proof.remoteWorkoutId===proof.remoteWorkoutId||a.proof.participantId===proof.participantId))fail('Conflicting association');
    const a={workoutId:p.plan.workoutId,operationId:p.operationId,proof:copy(proof),mapping:copy(p.plan.mapping),detached:false,shareEnabled:false};
    row.associations.push(a);p.status='attached';return a;
   });
  },
  // Cancel/leave only changes association metadata. Remote cleanup is a
  // durable intent, not a claim that an already accepted server request
  // was cancelled. Never automatically reattach a cancelled operation.
  cancel(t,operationId){
   return change(t,row=>{
    const p=intent(row,operationId);
    if(p.status==='cancelled')return true;
    if(p.status==='attached')fail('Detach an attached session instead');
    if(p.status!=='pending')fail('Invalid promotion state');
    p.status='cancelled';p.remoteCleanupRequired=true;return true;
   });
  },
  detach(t,workoutId){
   return change(t,row=>{
    const a=association(row,id(workoutId));if(!a)fail('Unknown association');
    a.detached=true;a.shareEnabled=false;a.remoteCleanupRequired=true;return true;
   });
  },
  // Trusted transport must confirm terminal server operation or cancellation
  // tombstone that prevents delayed creation. A mere absent snapshot is not proof.
  async confirmCancelled(t,evidence){
   const e=copy(evidence);
   if(!exact(e,['ownerId','operationId','terminal'])||e.ownerId!==t.ownerId||e.terminal!==true)fail('Terminal cancellation evidence required');
   return change(t,row=>{
    const p=intent(row,e.operationId);
    if(p.status!=='cancelled')fail('Not a cancelled promotion');
    p.remoteCleanupRequired=false;return true;
   });
  },
  async inspect(t){return copy(await read(t))}
 });
}
