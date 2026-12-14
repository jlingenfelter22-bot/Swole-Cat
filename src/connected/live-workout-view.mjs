// Read-only projection of the current local association and authenticated
// participant state. No local or remote mutations and no private set data.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createLiveWorkoutView({getIdentity,getWorkoutId,journal,core,transport}){
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 function association(t,e,w){
  const m=core.inspect(t),a=m?.association,r=e.receipt;
  if(m?.ownerId!==t.ownerId||m.workoutId!==w||!a||a.detached||a.operationId!==e.operationId||a.sessionId!==r.sessionId||a.participantId!==r.participantId||a.remoteWorkoutId!==r.remoteWorkoutId)throw Error('Local membership unavailable');
  return a;
 }
 return Object.freeze({
  async inspect(t){
   guard(t);const w=getWorkoutId(),row=await journal.inspect(t);guard(t);
   if(getWorkoutId()!==w)throw Error('Workout changed');
   const pending=row.operations.filter(e=>e.status!=='closed');
   if(pending.length>1)throw Error('Ambiguous membership');
   const e=pending[0];
   const recovery=e?{operationId:e.operationId,kind:e.intent.kind,status:e.departureRequested?'departing':e.cancelRequested?'cancel-pending':e.joinCancelRequested?'join-release-pending':e.status,lobbyId:e.intent.lobbyId??null,workoutId:e.localWorkoutId??e.intent.workoutId??null}:null;
   if(!w||!e?.receipt||!['attached','committing'].includes(e.status)||e.departureRequested||e.cancelRequested||e.joinCancelRequested)return {workoutId:w,recovery,session:null};
   if(e.localWorkoutId&&e.localWorkoutId!==w)return {workoutId:w,recovery,session:null};
   let a;
   try{a=association(t,e,w)}catch{return {workoutId:w,recovery,session:null}}
   let roster;
   try{roster=await transport.participants(t,a.sessionId)}catch{guard(t);if(getWorkoutId()!==w)throw Error('Workout changed');return {workoutId:w,recovery,session:{status:'unconfirmed'}}}
   guard(t);if(getWorkoutId()!==w)throw Error('Workout changed');
   const fresh=association(t,e,w);
   if(fresh.sessionId!==a.sessionId||fresh.participantId!==a.participantId||fresh.remoteWorkoutId!==a.remoteWorkoutId||roster.sessionId!==a.sessionId||roster.selfParticipantId!==a.participantId)throw Error('Membership changed');
   const self=roster.roster.find(x=>x.participantId===a.participantId);
   if(!self||(a.role==='host'?self.role!=='host':!['participant','editor'].includes(self.role)))throw Error('Membership role mismatch');
   return {workoutId:w,recovery,session:{status:'confirmed',role:self.role,peerStatus:roster.peerStatus,sessionStatus:roster.status,revision:roster.revision,changesAvailable:roster.planRevision>fresh.planRevision,needsReview:!!fresh.needsReconcile}};
  }
 });
}
