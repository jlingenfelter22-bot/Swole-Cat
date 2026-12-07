// Developer-only invitation coordinator. Opening the picker never sends.
// A retry reuses the exact persisted intent, including operation ID.
// No new session is created while an unresolved journal entry exists.
const copy=structuredClone;
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
export function createHostInvitation({getIdentity,getWorkoutId,journal,host,transport,makeOperationId}){
 if([getIdentity,getWorkoutId,makeOperationId].some(f=>typeof f!=='function')||!journal||!host||typeof transport?.promote!=='function')throw Error('Invitation adapters required');
 let busy=false;
 function guard(t){if(!same(t,getIdentity()))throw Error('Stale identity')}
 function workout(t,w){guard(t);if(!id(w)||getWorkoutId()!==w)throw Error('Workout changed')}
 async function pending(t){
  guard(t);const j=await journal.inspect(t);guard(t);
  const rows=j.operations.filter(e=>e.status!=='closed');
  if(rows.length>1)throw Error('Ambiguous invitation journal');
  return rows[0]||null;
 }
 async function perform(t,w,e){
  workout(t,w);
  if(e.intent.kind!=='promote'||e.intent.workoutId!==w)throw Error('Reconcile existing operation first');
  if(e.cancelRequested||e.departureRequested)throw Error('Recover pending cancellation or departure first');
  const op=e.operationId;
  if(['committing','attached'].includes(e.status)){
   const result=await host.recover(t,op);guard(t);return result;
  }
  if(!['prepared','sending','received'].includes(e.status))return {status:'review-required'};
  const intent=e.status==='received'?e.intent:await journal.markSending(t,op);
  workout(t,w);
  // Only a direct explicit user action reaches this point. A response
  // may be lost after commit; the journal remains sending for exact retry.
  const proof=await transport.promote(t,copy(intent));guard(t);
  const {ownerId,operationId,sessionId,participantId,remoteWorkoutId}=proof;
  await journal.recordReceipt(t,op,{ownerId,operationId,sessionId,participantId,remoteWorkoutId});
  guard(t);
  // If the original workout changed while the request was in flight,
  // retain the confirmed receipt but never attach to another workout.
  if(getWorkoutId()!==w)return {status:'review-required'};
  const result=await host.attach(t,op,proof);guard(t);return result;
 }
 async function exclusive(fn){
  if(busy)throw Error('Invitation already in progress');
  busy=true;try{return await fn()}finally{busy=false}
 }
 return Object.freeze({
  async inspect(t,w){
   workout(t,w);const e=await pending(t);workout(t,w);
   if(!e)return {status:'ready'};
   if(e.intent.kind!=='promote'||e.intent.workoutId!==w)return {status:'review-required'};
   return {status:e.departureRequested?'departing':e.cancelRequested?'cancel-pending':e.status,operationId:e.operationId,peerId:e.intent.peerId};
  },
  invite(t,w,peerId){return exclusive(async()=>{
   workout(t,w);if(!id(peerId))throw Error('Invalid peer');
   if(await pending(t))throw Error('Reconcile existing operation first');
   workout(t,w);
   const op=makeOperationId();if(!id(op))throw Error('Invalid operation ID');
   const entry=await host.prepare(t,op,peerId);
   workout(t,w);
   return perform(t,w,entry);
  })},
  retry(t,w,operationId){return exclusive(async()=>{
   workout(t,w);const entry=await pending(t);workout(t,w);
   if(!entry||entry.operationId!==operationId)throw Error('No matching pending invitation');
   return perform(t,w,entry);
  })}
 });
}
