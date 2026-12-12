// Explicit host-only editing authority. All sends use the exact journaled
// command. An accepted receipt confirms that command, not today's role.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createEditorPermissionRecovery({getIdentity,getWorkoutId,journal,core,transport,makeOperationId}){
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 async function attached(t,op){
  guard(t);const w=getWorkoutId(),row=await journal.inspect(t);guard(t);
  if(!w||getWorkoutId()!==w)throw Error('Workout changed');
  const m=core.inspect(t),a=m?.association;
  const e=row.operations.find(x=>x.operationId===a?.operationId);
  if(!e||op&&e.operationId!==op||e.status!=='attached'||e.cancelRequested||e.departureRequested||e.localWorkoutId!==w||m.ownerId!==t.ownerId||m.workoutId!==w||a.detached||a.role!=='host'||e.receipt?.ownerId!==t.ownerId||e.receipt.sessionId!==a.sessionId||e.receipt.participantId!==a.participantId||e.receipt.remoteWorkoutId!==a.remoteWorkoutId)throw Error('Confirmed active host required');
  return e;
 }
 async function roster(t,e){
  const r=e.receipt,s=await transport.participants(t,r.sessionId);guard(t);
  await attached(t,e.operationId);
  const self=s.roster.find(m=>m.participantId===r.participantId);
  if(s.sessionId!==r.sessionId||s.selfParticipantId!==r.participantId||s.status!=='active'||self?.role!=='host'||self.status!=='active')throw Error('Active host authority unavailable');
  return s;
 }
 async function send(t,e,c){
  await attached(t,e.operationId);
  await journal.reservePermission(t,e.operationId,c);guard(t);
  await attached(t,e.operationId);guard(t);
  let receipt;
  try{receipt=await transport.command(t,structuredClone(c));guard(t)}
  catch(err){
   guard(t);
   if(err?.code==='40001'){
    await journal.rejectStalePermission(t,e.operationId,c);guard(t);return {status:'refresh-required'};
   }
   // Denial may also mean replay is no longer authorized. Retain intent.
   throw err;
  }
  await journal.confirmPermission(t,e.operationId,c,receipt);guard(t);
  return {status:'permission-confirmed'};
 }
 return Object.freeze({
  async pending(t){
   guard(t);const row=await journal.inspect(t);guard(t);
   return row.operations.filter(e=>e.status==='attached'&&!e.cancelRequested&&!e.departureRequested&&e.permissionCommand&&e.localWorkoutId===getWorkoutId()).map(e=>({operationId:e.operationId,type:e.permissionCommand.type}));
  },
  async inspect(t){
   const e=await attached(t);
   if(e.permissionCommand)return {status:'pending',operationId:e.operationId,type:e.permissionCommand.type};
   const s=await roster(t,e),peer=s.roster.find(m=>m.participantId!==s.selfParticipantId&&m.status==='active'&&['participant','editor'].includes(m.role));
   return peer?{status:'ready',operationId:e.operationId,revision:s.revision,participantId:peer.participantId,role:peer.role}:{status:'unavailable'};
  },
  async change(t,{operationId,revision,participantId,allow}){
   if(typeof allow!=='boolean')throw Error('Explicit permission required');
   const e=await attached(t,operationId);
   if(e.permissionCommand)throw Error('Recover existing permission command first');
   const s=await roster(t,e),peer=s.roster.find(m=>m.participantId===participantId&&m.participantId!==s.selfParticipantId);
   if(s.revision!==revision||peer?.status!=='active'||peer.role!==(allow?'participant':'editor'))throw Error('Refresh permissions before continuing');
   const c={version:1,sessionId:e.receipt.sessionId,operationId:makeOperationId(),expectedRevision:revision,type:allow?'grant_editor':'revoke_editor',payload:{participantId}};
   return send(t,e,c);
  },
  async retry(t,operationId){
   const e=await attached(t,operationId);
   if(!e.permissionCommand)throw Error('No pending permission command');
   // Do not demand the OLD role/revision: the original may have committed.
   // The authenticated server must reauthorize exact receipt replay.
   return send(t,e,e.permissionCommand);
  }
 });
}
