// Developer-only explicit reconciliation of a completed local workout.
// The local workout engine never waits on this coordinator or the network.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createFinishRecovery({getIdentity,journal,core,transport,makeOperationId}){
 let busy=false;
 function guard(t){if(!same(t,getIdentity()))throw Error('Stale identity')}
 async function entry(t,op){
  guard(t);const r=await journal.inspect(t);guard(t);
  const e=r.operations.find(x=>x.operationId===op);
  if(!e||e.cancelRequested||e.departureRequested||!['attached','finishing','closed'].includes(e.status)||!e.receipt||!e.localWorkoutId)throw Error('No recoverable completion');
  return e;
 }
 function verify(t,e,s){
  const v=s?.viewer,r=e.receipt;
  if(s?.sessionId!==r.sessionId||v?.ownerId!==t.ownerId||v.participantId!==r.participantId||v.workoutId!==r.remoteWorkoutId||!['active','finished'].includes(v.status)||!Number.isSafeInteger(s.revision)||s.revision<0)throw Error('Completion snapshot mismatch');
  return v;
 }
 async function terminal(t,e,s){
  const v=verify(t,e,s);if(v.status!=='finished')return false;
  guard(t);await journal.confirmFinished(t,e.operationId,{ownerId:t.ownerId,sessionId:s.sessionId,participantId:v.participantId,remoteWorkoutId:v.workoutId,status:'finished'});guard(t);return true;
 }
 return Object.freeze({
  async pending(t){
   guard(t);const r=await journal.inspect(t);guard(t);
   return r.operations.filter(e=>!e.cancelRequested&&!e.departureRequested&&['attached','finishing'].includes(e.status)&&core.finishedEvidence(t,e)).map(e=>({operationId:e.operationId,workoutId:e.localWorkoutId,status:e.status}));
  },
  async reconcile(t,op){
   if(busy)throw Error('Completion already in progress');busy=true;
   try{
    const e=await entry(t,op),proof=core.finishedEvidence(t,e);
    if(!proof||proof.localWorkoutId!==e.localWorkoutId)throw Error('Local completion not saved');
    if(e.status==='closed')return {status:'finished'};
    let command=e.finishCommand;
    if(!command){
     const s=await transport.snapshot(t,e.receipt.sessionId);guard(t);
     if(await terminal(t,e,s))return {status:'finished'};
     if(s.status!=='active')throw Error('Session unavailable');
     command={version:1,sessionId:s.sessionId,operationId:makeOperationId(),expectedRevision:s.revision,type:'finish_self',payload:{workoutId:e.receipt.remoteWorkoutId}};
     await journal.reserveFinish(t,op,command);guard(t);
    }
    // Recheck durable local history immediately before every send/retry.
    if(!core.finishedEvidence(t,e))throw Error('Local completion not saved');
    try{await transport.command(t,structuredClone(command));guard(t)}
    catch(err){
     guard(t);
     if(err?.code==='40001'){
      // Fixture checks exact receipt before revision rejection. A definitive
      // stale rejection permits a NEW command only on another explicit action.
      await journal.rejectStaleFinish(t,op,command);guard(t);return {status:'refresh-required'};
     }
     throw err;
    }
    const confirmed=await transport.snapshot(t,e.receipt.sessionId);guard(t);
    if(!await terminal(t,e,confirmed))throw Error('Remote completion not confirmed');
    return {status:'finished'};
   }finally{busy=false}
  }
 });
}
