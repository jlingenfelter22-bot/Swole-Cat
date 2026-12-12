// Developer-only host coordinator; journal and core remain separate commit
// domains. A missing association never authorizes a repeat promotion.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createHostRecovery({journal,core,getIdentity}){
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 async function entry(t,op){
  guard(t);const r=await journal.inspect(t);guard(t);
  const e=r.operations.find(x=>x.operationId===op);
  if(!e||e.intent.kind!=='promote')throw Error('Unknown host operation');
  return e;
 }
 async function recover(t,op){
  const e=await entry(t,op);
  if(e.cancelRequested||e.departureRequested)return {status:'review-required'};
  if(!['committing','attached'].includes(e.status))return {status:e.status};
  const evidence=core.hostEvidence(t,e);
  if(!evidence)return {status:'review-required'};
  guard(t);await journal.confirmLocal(t,op,evidence);guard(t);
  return {status:'attached',workoutId:evidence.localWorkoutId};
 }
 return Object.freeze({
  async prepare(t,op,peerId){
   guard(t);const intent=structuredClone(core.hostIntent(t,op,peerId));guard(t);
   return journal.prepare(t,intent);
  },
  recover,
  async attach(t,op,proof){
   const e=await entry(t,op);
   if(['committing','attached'].includes(e.status))return recover(t,op);
   if(e.cancelRequested||e.departureRequested||e.status!=='received'||!e.receipt)throw Error('Confirmed promotion receipt required');
   const commit=core.captureHostCommit(t,e,proof);
   await journal.beginLocalCommit(t,op);guard(t);
   const reserved=await entry(t,op);
   if(reserved.cancelRequested||reserved.departureRequested||reserved.status!=='committing')throw Error('Local reservation changed');
   guard(t);commit();
   return recover(t,op);
  },
  // Persist cleanup before changing local association. A failed detach is
  // retryable while cleanup remains pending. No remote completion implied.
  async detach(t,op){
   const e=await entry(t,op);
   if(!['attached','committing','cleanup'].includes(e.status))throw Error('Host association unavailable');
   await journal.cancel(t,op);guard(t);
   const pending=await entry(t,op);
   if(pending.status!=='cleanup')throw Error('Cleanup reservation changed');
   core.detachHost(t,pending);guard(t);
   return {status:'cleanup'};
  }
 });
}
