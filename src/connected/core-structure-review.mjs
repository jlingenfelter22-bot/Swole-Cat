// Developer-only authenticated history -> existing personal core review.
 // The caller owns the verified workspace and exclusive writer lifecycle.
 // Never automatically applies remote edits, launches a workout, or sends a mutation.
import {validateStructureHistory} from './structure-history.mjs';
const keys=['ownerId','generation','workoutId','sessionId','participantId','remoteWorkoutId'];
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const same=(a,b)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const copy=structuredClone;
const fail=m=>{throw Error(m)};
export function createCoreStructureReview({getContext,canReview=()=>false,core,transport}){
 if(![getContext,canReview,core?.inspect,core?.reviewSharedStructure,transport?.structure].every(f=>typeof f==='function'))fail('Missing review adapters');
 let epoch=0,sequence=0,busy=false,proposal=null;
 function guard(t,e){
  if(e!==epoch||canReview()!==true||!same(t,getContext())||!keys.every(k=>id(t[k])))fail('Stale or unavailable review context');
 }
 function local(t,e){
  guard(t,e);
  const m=core.inspect({ownerId:t.ownerId,generation:t.generation}),a=m?.association;
  if(m?.ownerId!==t.ownerId||m.workoutId!==t.workoutId||!a||a.sessionId!==t.sessionId||
     a.participantId!==t.participantId||a.remoteWorkoutId!==t.remoteWorkoutId||a.detached||a.needsReconcile||
     a.pendingReplacement||a.pendingBatch||!Number.isSafeInteger(m.structureRevision)||
     !Number.isSafeInteger(a.planRevision)||!Array.isArray(a.slots))fail('Local workout needs review');
  // No completed sets, weights, timers or local history enter the transport.
  return stable({structureRevision:m.structureRevision,shape:m.shape,association:a});
 }
 async function read(t,e){
  const before=local(t,e);
  const raw=await transport.structure({ownerId:t.ownerId,generation:t.generation},t.sessionId);
  if(local(t,e)!==before)fail('Local association changed while reading');
  const s=raw?.snapshot,v=s?.viewer;
  if(raw?.version!==2||s?.sessionId!==t.sessionId||s.status!=='active'||v?.ownerId!==t.ownerId||
     v.participantId!==t.participantId||v.workoutId!==t.remoteWorkoutId||v.status!=='active')fail('Foreign or inactive session');
  validateStructureHistory(s,raw.planEvents);
  // The existing core expects the versioned normalized snapshot, not the
  // provider's one-based wire revision or a raw server response.
  return {version:2,snapshot:{...copy(s),version:1},planEvents:copy(raw.planEvents)};
 }
 function scope(t){return {ownerId:t.ownerId,generation:t.generation}}
 async function run(fn){
  if(busy)fail('Review already in progress');busy=true;
  try{return await fn()}finally{busy=false}
 }
 return Object.freeze({
  invalidate(){epoch++;proposal=null},
  observe(){return run(async()=>{
   proposal=null;
   const t=copy(getContext()),e=epoch;guard(t,e);
   const history=await read(t,e);guard(t,e);
   const result=core.reviewSharedStructure(scope(t),history);
   guard(t,e);
   if(result.status!=='review-required')return {status:result.status,planRevision:result.planRevision};
   const reviewId=String(++sequence);
   proposal={t,e,reviewId,history:stable(history),local:local(t,e),planRevision:result.planRevision};
   return {status:'review-required',reviewId,planRevision:result.planRevision,slots:copy(history.snapshot.slots)};
  })},
  decide(reviewId,choice){return run(async()=>{
   const p=proposal;proposal=null;
   if(!p||p.reviewId!==reviewId||!['accept','decline'].includes(choice))fail('Observe the current plan before deciding');
   const {t,e}=p;guard(t,e);
   if(local(t,e)!==p.local)fail('Local review changed');
   const history=await read(t,e);guard(t,e);
   if(stable(history)!==p.history||local(t,e)!==p.local)fail('Review changed; observe again');
   // This is the only apply/decline point. Synchronous core checks persisted
   // state, stable occurrence mapping, live controls, and save rollback.
   const r=core.reviewSharedStructure(scope(t),history,{planRevision:p.planRevision,choice});
   guard(t,e);
   return copy(r);
  })}
 });
}
