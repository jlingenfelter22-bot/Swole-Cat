// Isolated host closure. Local workout completion and remote session
// closure are distinct. No network work happens without explicit action.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createSessionClose({getIdentity,journal,core,transport,makeOperationId}){
 let busy=false;
 const isHost=e=>e.intent.kind==='promote'||(e.intent.kind==='prestart'&&e.intent.role==='host');
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 async function entry(t,op){
  guard(t);const row=await journal.inspect(t);guard(t);
  const e=row.operations.find(x=>x.operationId===op);
  if(!e||e.departureRequested||e.status!=='closed'||!isHost(e)||!e.receipt||!e.localWorkoutId||core.finishedEvidence(t,e)?.localWorkoutId!==e.localWorkoutId)throw Error('Saved host completion required');
  return e;
 }
 function verify(t,e,s){
  const r=e.receipt,v=s?.viewer;
  if(s?.sessionId!==r.sessionId||v?.ownerId!==t.ownerId||v.participantId!==r.participantId||v.workoutId!==r.remoteWorkoutId||v.role!=='host'||v.status!=='finished'||!['active','closed'].includes(s.status)||!Number.isSafeInteger(s.revision)||s.revision<0)throw Error('Session closure identity mismatch');
 }
 async function confirmed(t,e,s){
  verify(t,e,s);if(s.status!=='closed')return false;
  guard(t);await journal.confirmSessionClosed(t,e.operationId,{ownerId:t.ownerId,sessionId:s.sessionId,participantId:s.viewer.participantId,remoteWorkoutId:s.viewer.workoutId,status:'closed'});guard(t);return true;
 }
 return Object.freeze({
  async pending(t){
   guard(t);const row=await journal.inspect(t);guard(t);
   return row.operations.filter(e=>!e.departureRequested&&e.status==='closed'&&isHost(e)&&e.receipt&&e.localWorkoutId&&e.sessionClosed!==true&&core.finishedEvidence(t,e)?.localWorkoutId===e.localWorkoutId).map(e=>({operationId:e.operationId,workoutId:e.localWorkoutId,status:e.closeCommand?'sending':'ready'}));
  },
  async reconcile(t,op){
   if(busy)throw Error('Session closure already in progress');busy=true;
   try{
    const e=await entry(t,op);
    if(e.sessionClosed===true)return {status:'closed'};
    let command=e.closeCommand;
    if(!command){
     const s=await transport.snapshot(t,e.receipt.sessionId);guard(t);
     if(await confirmed(t,e,s))return {status:'closed'};
     const roster=await transport.participants(t,s.sessionId);guard(t);
     if(roster.sessionId!==s.sessionId||roster.revision!==s.revision||roster.status!==s.status||roster.selfParticipantId!==s.viewer.participantId||!Array.isArray(roster.roster)||!roster.roster.some(m=>m.participantId===s.viewer.participantId&&m.role==='host'&&m.status==='finished'))return {status:'refresh-required'};
     if(roster.roster.some(m=>m.status==='active'))return {status:'partner-active'};
     if(roster.roster.some(m=>m.status!=='finished'))throw Error('Unknown membership state');
     command={version:1,sessionId:s.sessionId,operationId:makeOperationId(),expectedRevision:s.revision,type:'close',payload:{}};
     await journal.reserveClose(t,op,command);guard(t);
    }
    // Exact replay is safe only for the original host and session.
    await entry(t,op);
    try{await transport.command(t,structuredClone(command));guard(t)}
    catch(err){
     guard(t);
     if(err?.code==='40001'){await journal.rejectStaleClose(t,op,command);guard(t);return {status:'refresh-required'}}
     throw err;
    }
    const s=await transport.snapshot(t,e.receipt.sessionId);guard(t);
    if(!await confirmed(t,e,s))throw Error('Session closure not confirmed');
    return {status:'closed'};
   }finally{busy=false}
  }
 });
}
