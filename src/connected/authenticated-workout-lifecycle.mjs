// Developer-only composition. Caller supplies verified owner workspace,
// exclusive core writer, bound durable journal and the actual core adapter.
// No boot-time mutations, auto retries, or registration in the normal bundle.
import {createSupabaseWorkoutLifecycleTransport,createSupabaseWorkoutCommandTransport,createSupabaseFriendsTransport,createSupabaseSessionReadTransport} from './supabase-profile-transport.mjs';
import {createHostRecovery} from './host-recovery.mjs';
import {createGuestRecovery} from './guest-recovery.mjs';
import {createHostInvitation} from './host-invitation.mjs';
import {createGuestInvitation} from './guest-invitation.mjs';
import {createPromotionCancel} from './promotion-cancel.mjs';
import {createDepartureRecovery} from './departure-recovery.mjs';
import {createFinishRecovery} from './finish-recovery.mjs';
import {createSessionClose} from './session-close.mjs';
import {createPrestartHandoff} from './prestart-handoff.mjs';
import {createPrestartLobby} from './prestart-lobby.mjs';
import {createOutgoingStructureRecovery} from './outgoing-structure-recovery.mjs';
import {createEditorPermissionRecovery} from './editor-permission-recovery.mjs';
import {createAttachedStructureReview} from './attached-structure-review.mjs';
import {createLiveWorkoutView} from './live-workout-view.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function createAuthenticatedWorkoutLifecycle({getIdentity,canUse=()=>false,assertWriter,journal,core,getWorkoutId,hasActiveWorkout,makeOperationId=()=>globalThis.crypto.randomUUID(),providerUrl,publishableKey,readSession,fetchImpl,now}){
 if(![getIdentity,canUse,assertWriter,getWorkoutId,hasActiveWorkout,makeOperationId].every(f=>typeof f==='function')||!journal||!core)throw Error('Missing lifecycle adapters');
 const available=()=>{if(canUse()!==true)return false;try{assertWriter();return true}catch{return false}};
 const identity=()=>available()?getIdentity():null;
 const next=()=>{const op=makeOperationId();if(!uuid(op))throw Error('Expected UUID operation ID');return op};
 const wire=createSupabaseWorkoutLifecycleTransport({providerUrl,publishableKey,getIdentity:identity,readSession,isEnabled:available,fetchImpl,now});
 // Adapt the journal's explicit kind to the narrower provider input.
 // Preserve complete normalized history; do not reconstruct from a preview.
 const guestTransport=Object.freeze({
  list:wire.dropinInvites,decline:wire.declineDropin,cancelJoin:wire.cancelJoin,
  join(t,p){
   if(p?.kind!=='join'||Object.keys(p).length!==4)throw Error('Invalid journal join intent');
   return wire.join(t,{lobbyId:p.lobbyId,revision:p.revision,operationId:p.operationId});
  },
  async structureSnapshot(t,session){
   const full=await wire.structure(t,session);
   // Existing guest coordinator uses a separate zero-revision path.
   return {...full,snapshot:{...full.snapshot,version:1}};
  }
 });
 const friends=createSupabaseFriendsTransport({providerUrl,publishableKey,getIdentity:identity,readSession,isEnabled:available,fetchImpl,now});
 const lobby=createPrestartLobby({getIdentity:identity,hasActiveWorkout,journal,transport:wire,friends,makeOperationId:next});
 const prestart=createPrestartHandoff({getIdentity:identity,hasActiveWorkout,journal,core,transport:wire});
 const host=createHostRecovery({journal,core,getIdentity:identity}),guest=createGuestRecovery({journal,core,getIdentity:identity});
 const h=createHostInvitation({getIdentity:identity,getWorkoutId,journal,host,transport:wire,makeOperationId:next});
 const g=createGuestInvitation({getIdentity:identity,hasActiveWorkout,journal,guest,transport:guestTransport,makeOperationId:next});
 const c=createPromotionCancel({getIdentity:identity,journal,core,transport:wire});
 const d=createDepartureRecovery({getIdentity:identity,journal,core,transport:wire});
 const command=createSupabaseWorkoutCommandTransport({providerUrl,publishableKey,getIdentity:identity,readSession,isEnabled:available,fetchImpl,now});
 const permissions=createEditorPermissionRecovery({getIdentity:identity,getWorkoutId,journal,core,transport:command,makeOperationId:next});
 const live=createLiveWorkoutView({getIdentity:identity,getWorkoutId,journal,core,transport:command});
 const read=createSupabaseSessionReadTransport({providerUrl,publishableKey,getIdentity:identity,readSession,isEnabled:available,fetchImpl,now});
 const edits=createOutgoingStructureRecovery({getIdentity:identity,getWorkoutId,journal,core,read,transport:command,makeOperationId:next});
 const review=createAttachedStructureReview({getIdentity:identity,getWorkoutId,journal,core,transport:read});
 const finish=createFinishRecovery({getIdentity:identity,journal,core,transport:command,makeOperationId:next});
 const close=createSessionClose({getIdentity:identity,journal,core,transport:command,makeOperationId:next});
 // Serialize mutations across all lifecycle coordinators within this instance.
 // Cross-tab/device safety still relies on the verified writer and server.
 let busy=false;
 const exclusive=fn=>async(...args)=>{
  if(busy)throw Error('Connected lifecycle action in progress');
  if(!available())throw Error('Connected lifecycle unavailable');
  busy=true;try{return await fn(...args)}finally{busy=false}
 };
 return Object.freeze({
  live,
  edits:Object.freeze({pending:edits.pending,observe:exclusive(edits.observe),submit:exclusive(edits.submit),retry:exclusive(edits.retry),invalidate:edits.invalidate}),
  permissions:Object.freeze({pending:permissions.pending,inspect:permissions.inspect,change:exclusive(permissions.change),retry:exclusive(permissions.retry)}),
  review:Object.freeze({observe:exclusive(review.observe),decide:exclusive(review.decide),invalidate:review.invalidate}),
  prestart:Object.freeze({list:lobby.list,inspect:lobby.inspect,candidates:lobby.candidates,preview:lobby.preview,invite:exclusive(lobby.invite),retryInvite:exclusive(lobby.retryInvite),cancelUnconfirmed:exclusive(lobby.cancelUnconfirmed),respond:exclusive(lobby.respond),start:exclusive(lobby.start),attach:exclusive(prestart.attach)}),
  host:Object.freeze({inspect:h.inspect,invite:exclusive(h.invite),retry:exclusive(h.retry)}),
  guest:Object.freeze({inspect:g.inspect,list:g.list,join:exclusive(g.join),retry:exclusive(g.retry),release:exclusive(g.release),decline:exclusive(g.decline)}),
  cancellation:Object.freeze({inspect:c.inspect,status:c.status,cancel:exclusive(c.cancel)}),
  departure:Object.freeze({pending:d.pending,leave:exclusive(d.leave)}),
  finish:Object.freeze({pending:finish.pending,reconcile:exclusive(finish.reconcile)}),
  close:Object.freeze({pending:close.pending,reconcile:exclusive(close.reconcile)})
 });
}
