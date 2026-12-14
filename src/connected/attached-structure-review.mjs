// Explicit shared-plan review bound to the durable attached membership.
import {createCoreStructureReview} from './core-structure-review.mjs';
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const keys=['ownerId','generation','workoutId','sessionId','participantId','remoteWorkoutId'];
export function createAttachedStructureReview({getIdentity,getWorkoutId,journal,core,transport}){
 let selected=null,review=null,epoch=0,sequence=0,proposal=null;
 function invalidate(){epoch++;review?.invalidate();review=null;selected=null;proposal=null}
 function context(t){
  if(!same(t,getIdentity()))return null;
  try{
   const w=getWorkoutId(),m=core.inspect(t),a=m?.association;
   if(!w||m?.ownerId!==t.ownerId||m.workoutId!==w||!a||a.detached||a.needsReconcile)return null;
   return {...t,workoutId:w,sessionId:a.sessionId,participantId:a.participantId,remoteWorkoutId:a.remoteWorkoutId};
  }catch{return null}
 }
 function guard(t,e,c){
  const fresh=context(t);
  if(e!==epoch||!fresh||!c||!keys.every(k=>fresh[k]===c[k]))throw Error('Shared review context changed');
 }
 async function attached(t,e,c){
  guard(t,e,c);const row=await journal.inspect(t);guard(t,e,c);
  const m=core.inspect(t),a=m.association;
  const matches=row.operations.filter(x=>x.operationId===a.operationId&&x.status==='attached'&&!x.departureRequested&&!x.cancelRequested&&!x.joinCancelRequested&&x.localWorkoutId===c.workoutId&&x.receipt?.ownerId===t.ownerId&&x.receipt.sessionId===c.sessionId&&x.receipt.participantId===c.participantId&&x.receipt.remoteWorkoutId===c.remoteWorkoutId);
  if(matches.length!==1)throw Error('Confirmed attached membership required');
 }
 return Object.freeze({
  invalidate,
  async observe(t){
   invalidate();const e=epoch,c=context(t);await attached(t,e,c);guard(t,e,c);
   selected=c;
   const local=createCoreStructureReview({getContext:()=>context(t),canReview:()=>e===epoch&&selected===c,core,transport});
   review=local;
   const result=await local.observe();guard(t,e,c);
   if(result.status!=='review-required')return result;
   const reviewId=String(++sequence);proposal={reviewId,inner:result.reviewId,e,c,t:{...t},local};
   return {...result,reviewId};
  },
  async decide(t,reviewId,choice){
   const p=proposal;
   if(!p||p.reviewId!==reviewId||!same(t,p.t)||!['accept','decline'].includes(choice))throw Error('Observe the current shared plan first');
   proposal=null;
   await attached(t,p.e,p.c);guard(t,p.e,p.c);
   const result=await p.local.decide(p.inner,choice);guard(t,p.e,p.c);
   return result;
  }
 });
}
