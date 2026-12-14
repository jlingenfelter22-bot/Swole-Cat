// Phase 04b isolated guest handoff. No actual workout creation or network.
// Caller persists exact operation in owner-bound outbox BEFORE invoking.
// Trusted transport binds context to authenticated actor; snapshot normalized
// from authoritative session, never a client-supplied owner claim.
import {validatePlanSlot} from './measurement.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const exact=(o,k)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const int=n=>Number.isSafeInteger(n)&&n>=0;
export async function joinDropin({context,request,getIdentity,hasActiveWorkout,transport}){
 const t=structuredClone(context),p=structuredClone(request);
 if(!id(t?.ownerId)||!id(t?.generation)||!exact(p,['lobbyId','revision','operationId'])||!id(p.lobbyId)||!id(p.operationId)||!int(p.revision)||p.revision<1)throw Error('Invalid join intent');
 const current=()=>same(t,getIdentity());
 const free=()=>hasActiveWorkout(structuredClone(t))===false;
 if(!current())return {status:'stale-owner'};
 if(!free())return {status:'active-workout'};
 // A lost acknowledgement must be reconciled with the same operation.
 const receipt=await transport.join(structuredClone(t),structuredClone(p));
 if(!current())return {status:'stale-owner'};
 if(!exact(receipt,['sessionId','participantId','remoteWorkoutId'])||receipt.sessionId!==p.lobbyId||!id(receipt.participantId)||!id(receipt.remoteWorkoutId))throw Error('Invalid join receipt');
 if(!free())return {status:'joined-needs-recovery'};
 const s=await transport.snapshot(structuredClone(t),p.lobbyId);
 if(!current())return {status:'stale-owner'};
 if(!free())return {status:'joined-needs-recovery'};
 if(!exact(s,['sessionId','revision','planRevision','status','slots','viewer'])||s.sessionId!==p.lobbyId||s.status!=='active'||!int(s.revision)||!int(s.planRevision)||s.planRevision>s.revision||!Array.isArray(s.slots)||s.slots.length<1||s.slots.length>80)throw Error('Invalid join snapshot');
 const v=s.viewer;
 if(!exact(v,['ownerId','participantId','workoutId','role','status','authorityRevision'])||v.ownerId!==t.ownerId||v.participantId!==receipt.participantId||v.workoutId!==receipt.remoteWorkoutId||v.role!=='participant'||v.status!=='active'||!int(v.authorityRevision)||v.authorityRevision>s.revision)throw Error('Invalid guest membership');
 s.slots.forEach(validatePlanSlot);
 if(new Set(s.slots.map(x=>x.slotId)).size!==s.slots.length)throw Error('Duplicate slot');
 // The real core adapter must recheck local active state and authorization
 // and atomically bind the personal workout before this handoff is consumed.
 return {status:'ready',handoff:{context:t,snapshot:structuredClone(s)}};
}
