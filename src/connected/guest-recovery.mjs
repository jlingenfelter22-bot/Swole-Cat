// Developer integration coordinator: two commit domains, not atomic.
// Never automatically repeat an uncertain core launch. Core adapter is
// trusted, owner-bound and synchronous; no network request in this module.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createGuestRecovery({journal,core,getIdentity}){
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 async function entry(t,op){
  guard(t);const r=await journal.inspect(t);guard(t);
  const e=r.operations.find(x=>x.operationId===op);
  if(!e||e.intent.kind!=='join')throw Error('Unknown guest operation');
  return e;
 }
 async function recover(t,op){
  const e=await entry(t,op);
  if(e.cancelRequested||e.departureRequested)return {status:'review-required'};
  if(!['committing','attached'].includes(e.status))return {status:e.status};
  const evidence=core.guestEvidence(t,e);
  if(!evidence)return {status:'review-required'};
  guard(t);
  await journal.confirmLocal(t,op,evidence);guard(t);
  return {status:'attached',workoutId:evidence.localWorkoutId};
 }
 return Object.freeze({
  recover,
  async launch(t,op,handoff){
   const e=await entry(t,op);
   if(['committing','attached'].includes(e.status))return recover(t,op);
   if(e.cancelRequested||e.departureRequested||e.status!=='received'||!e.receipt)throw Error('Confirmed join receipt required');
   // Capture the current core instance and persisted snapshot BEFORE
   // claiming the journal. Replacement or intervening saves abort launch.
   const commit=core.captureGuestCommit(t,e,handoff);
   await journal.beginLocalCommit(t,op);guard(t);
   // Recheck selection before commit. Cross-context identity/cleanup races
   // still require a unified core transaction or a global writer lease.
   const reserved=await entry(t,op);
   if(reserved.cancelRequested||reserved.departureRequested||reserved.status!=='committing')throw Error('Local reservation changed');
   guard(t);commit();
   return recover(t,op);
  }
 });
}
