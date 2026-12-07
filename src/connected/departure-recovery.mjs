// Isolated self-departure recovery. A local workout never waits for this
// action. Unknown/missing access is not terminal membership evidence.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createDepartureRecovery({getIdentity,journal,core,transport}){
 let busy=false;
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 return Object.freeze({
  async pending(t){
   guard(t);const row=await journal.inspect(t);guard(t);
   return row.operations.filter(e=>!e.cancelRequested&&['attached','finishing'].includes(e.status)&&e.receipt&&e.localWorkoutId).map(e=>({operationId:e.operationId,workoutId:e.localWorkoutId,status:e.departureRequested?'departing':e.status}));
  },
  async leave(t,op){
   if(busy)throw Error('Departure in progress');busy=true;
   try{
    guard(t);const row=await journal.inspect(t);guard(t);
    let e=row.operations.find(x=>x.operationId===op);
    if(!e||!e.receipt||!e.localWorkoutId)throw Error('Unknown membership');
    if(e.status==='closed'&&e.departureProof)return {status:'departed'};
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
