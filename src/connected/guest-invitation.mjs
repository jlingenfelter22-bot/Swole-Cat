// Isolated explicit recipient action. Persist join intent before sending;
// always retrieve the current authorized full structure before local launch.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const rev=x=>Number.isSafeInteger(x)&&x>=1;
export function createGuestInvitation({getIdentity,hasActiveWorkout,journal,guest,transport,makeOperationId}){
 let busy=false;
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 const free=t=>{guard(t);if(hasActiveWorkout())throw Error('Existing workout must be preserved')};
 async function pending(t){guard(t);const j=await journal.inspect(t);guard(t);const rows=j.operations.filter(e=>e.status!=='closed');if(rows.length>1)throw Error('Ambiguous journal');return rows[0]||null}
 async function perform(t,e){
  guard(t);if(e.intent.kind!=='join')throw Error('Reconcile existing operation first');
  if(e.departureRequested||e.joinCancelRequested)throw Error('Recover pending departure or join release first');
  const op=e.operationId;
  if(['committing','attached'].includes(e.status))return guest.recover(t,op);
  free(t);
  if(!['prepared','sending','received'].includes(e.status))return {status:'review-required'};
  if(e.status!=='received'){
   const intent=await journal.markSending(t,op);free(t);
   const receipt=await transport.join(t,intent);guard(t);
   await journal.recordReceipt(t,op,{ownerId:t.ownerId,operationId:op,...receipt});guard(t);
  }
  if(hasActiveWorkout())return {status:'review-required'};
  const full=await transport.structureSnapshot(t,e.intent.lobbyId);guard(t);
  if(hasActiveWorkout())return {status:'review-required'};
  // A zero-event baseline is equivalent to the full v1 contract. Retain
  // compatibility with existing replacement-only tests until migration.
  const snapshot=full.snapshot.planRevision===0?full.snapshot:{...full.snapshot,version:2,planEvents:full.planEvents};
  const result=await guest.launch(t,op,{context:t,snapshot});guard(t);return result;
 }
 async function exclusive(fn){if(busy)throw Error('Invitation already in progress');busy=true;try{return await fn()}finally{busy=false}}
 return Object.freeze({
  async inspect(t){const e=await pending(t);return !e?{status:'ready'}:e.intent.kind==='join'?{status:e.joinCancelRequested?'join-release-pending':e.departureRequested?'departing':e.status,operationId:e.operationId,lobbyId:e.intent.lobbyId}:{status:'review-required'}},
  async list(t){guard(t);const rows=await transport.list(t);guard(t);if(!Array.isArray(rows)||rows.length>100)throw Error('Invalid invitations');return rows.filter(r=>r.direction==='incoming'&&r.joinState==='pending').map(r=>{if(!id(r.lobbyId)||!rev(r.revision)||typeof r.peer?.handle!=='string'||!/^[a-z0-9_]{3,24}$/.test(r.peer.handle))throw Error('Invalid invitation');return structuredClone(r)})},
  join(t,lobbyId,revision){return exclusive(async()=>{
   free(t);if(!id(lobbyId)||!rev(revision))throw Error('Invalid invitation');
   if(await pending(t))throw Error('Reconcile existing operation first');free(t);
   const entry=await journal.prepare(t,{kind:'join',operationId:makeOperationId(),lobbyId,revision});free(t);return perform(t,entry);
  })},
  retry(t,op){return exclusive(async()=>{const e=await pending(t);if(!e||e.operationId!==op)throw Error('No matching invitation');return perform(t,e)})},
  // A user can abandon a join whose receipt was never saved, even while
  // another personal workout is active. Never call guest.launch here.
  release(t,op){return exclusive(async()=>{
   guard(t);const row=await journal.inspect(t);guard(t);
   const e=row.operations.find(x=>x.operationId===op);
   if(!e||e.intent.kind!=='join')throw Error('Unknown join operation');
   if(e.status==='closed'&&e.joinCancelProof)return {status:'released'};
   const reserved=await journal.reserveJoinCancel(t,op);guard(t);
   const proof=await transport.cancelJoin(t,{lobbyId:reserved.intent.lobbyId,operationId:op});guard(t);
   await journal.confirmJoinCancelled(t,op,proof);guard(t);
   return {status:'released'};
  })},
  decline(t,lobbyId,revision){return exclusive(async()=>{
   guard(t);if(!id(lobbyId)||!rev(revision))throw Error('Invalid invitation');
   if(await pending(t))throw Error('Reconcile existing operation first');
   const result=await transport.decline(t,{lobbyId,revision});guard(t);if(result!==true)throw Error('Decline unconfirmed');return true;
  })}
 });
}
