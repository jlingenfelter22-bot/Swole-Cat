// Developer-only cancellation coordinator. Never detach before the
// authenticated server has permanently fenced this original promotion.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createPromotionCancel({getIdentity,journal,core,transport}){
 let busy=false;
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 return Object.freeze({
  async inspect(t){
   guard(t);const row=await journal.inspect(t);guard(t);
   return row.operations.filter(e=>!e.departureRequested&&e.intent.kind==='promote'&&['prepared','sending','received','committing','attached'].includes(e.status)).map(e=>({operationId:e.operationId,workoutId:e.intent.workoutId,status:e.cancelRequested?'cancel-pending':e.status}));
  },
  async status(t,op){
   guard(t);const row=await journal.inspect(t);guard(t);
   const e=row.operations.find(x=>x.operationId===op);
   if(!e||e.intent.kind!=='promote'||!['prepared','sending','received','committing','attached'].includes(e.status))throw Error('Unknown promotion');
   const p=await transport.promotionStatus(t,op);guard(t);
   if(p.ownerId!==t.ownerId||p.operationId!==op||(e.receipt&&p.sessionId!==e.receipt.sessionId))throw Error('Invitation status mismatch');
   return p.status;
  },
  async cancel(t,op){
   if(busy)throw Error('Cancellation in progress');busy=true;
   try{
    guard(t);const row=await journal.inspect(t);guard(t);
    let e=row.operations.find(x=>x.operationId===op);
    if(!e||e.intent.kind!=='promote')throw Error('Unknown promotion');
    if(e.status==='closed'&&e.cancelConfirmed===true)return {status:'cancelled'};
    e=await journal.reservePromotionCancel(t,op);guard(t);
    if(!e.cancelConfirmed){
     let proof;
     try{proof=await transport.cancelPromotion(t,op);guard(t)}
     catch(err){
      guard(t);
      // Definitive rejection is not terminal evidence. Do not detach;
      // especially if the guest joined before the cancellation lock.
      if(err?.code==='42501'){await journal.rejectPromotionCancel(t,op);guard(t);return {status:'not-cancelled'}}
      throw err;
     }
     e=await journal.confirmPromotionCancelled(t,op,proof);guard(t);
    }
    core.clearCancelledHost(t,e);guard(t);
    await journal.completePromotionCancel(t,op);guard(t);
    return {status:'cancelled'};
   }finally{busy=false}
  }
 });
}
