// Isolated self-departure recovery. A local workout never waits for this
// action. Unknown/missing access is not terminal membership evidence.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createDepartureRecovery({getIdentity,journal,core,transport}){
 let busy=false;
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 const complete=e=>e.departureCompleted===true||(e.status==='closed'&&!!e.departureProof&&!e.departureFromClosed);
 const closedHost=e=>e.status==='closed'&&(e.intent.kind==='promote'||(e.intent.kind==='prestart'&&e.intent.role==='host'))&&e.sessionClosed!==true&&!!e.localWorkoutId&&!complete(e)&&!e.cancelConfirmed;
 const eligible=(t,e)=>!e.cancelRequested&&!!e.receipt&&!complete(e)&&(
  (['received','committing','attached','finishing'].includes(e.status)&&(!['attached','finishing'].includes(e.status)||e.localWorkoutId))||
  (closedHost(e)&&(e.departureRequested||core.finishedEvidence(t,e)?.localWorkoutId===e.localWorkoutId)));

 function localId(t,e){
  if(e.localWorkoutId)return e.localWorkoutId;
  const evidence=e.intent.kind==='promote'?core.hostEvidence(t,e):e.intent.kind==='prestart'?core.prestartEvidence(t,e):core.guestEvidence(t,e);
  if(evidence&&(evidence.ownerId!==t.ownerId||evidence.operationId!==e.operationId||evidence.sessionId!==e.receipt.sessionId||evidence.remoteWorkoutId!==e.receipt.remoteWorkoutId||!evidence.localWorkoutId||(e.intent.kind==='promote'&&evidence.localWorkoutId!==e.intent.workoutId)))throw Error('Local membership evidence mismatch');
  return evidence?.localWorkoutId||null;
 }
 return Object.freeze({
  async pending(t){
   guard(t);const row=await journal.inspect(t);guard(t);
   return row.operations.filter(e=>eligible(t,e)).map(e=>{
    const workoutId=localId(t,e);
    return {operationId:e.operationId,workoutId,status:e.departureRequested?'departing':closedHost(e)?'finished-host':workoutId?e.status:'unattached'};
   });
  },
  async leave(t,op){
   if(busy)throw Error('Departure in progress');busy=true;
   try{
    guard(t);const row=await journal.inspect(t);guard(t);
    let e=row.operations.find(x=>x.operationId===op);
    if(!e||!e.receipt)throw Error('Unknown membership');
    if(complete(e))return {status:'departed'};
    if(!eligible(t,e))throw Error('Departure unavailable');
    // Check both persisted/live evidence before requesting the terminal fence.
    // Absence permits departure, never a new local workout launch.
    localId(t,e);guard(t);
    e=await journal.reserveDeparture(t,op);guard(t);
    if(!e.departureProof){
     const r=e.receipt;
     const proof=await transport.leave(t,{sessionId:r.sessionId,participantId:r.participantId,remoteWorkoutId:r.remoteWorkoutId});guard(t);
     e=await journal.confirmDeparture(t,op,proof);guard(t);
    }
    core.clearDepartedAssociation(t,e);guard(t);
    await journal.completeDeparture(t,op);guard(t);
    return {status:'departed'};
   }finally{busy=false}
  }
 });
}
