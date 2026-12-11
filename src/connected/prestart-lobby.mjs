// Explicit pre-workout lobby orchestration. No auto retry or auto launch.
// A lost create response leaves an exact owner-scoped durable intent.
// A lost response/start reply requires a fresh list and explicit action.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const revision=x=>Number.isSafeInteger(x)&&x>=1;
export function createPrestartLobby({getIdentity,hasActiveWorkout,journal,transport,friends,makeOperationId}){
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 const free=t=>{guard(t);if(hasActiveWorkout()!==false)throw Error('Existing workout must be preserved')};
 async function journalState(t){guard(t);const row=await journal.inspect(t);guard(t);return row}
 async function clear(t){const row=await journalState(t);if(row.prestartInvite)throw Error('Reconcile existing prestart invitation first');if(row.operations.some(e=>e.status!=='closed'))throw Error('Reconcile existing operation first')}
 async function list(t){guard(t);const rows=await transport.lobbies(t);guard(t);return rows}
 async function current(t,lobbyId,expected){
  if(!uuid(lobbyId)||!revision(expected))throw Error('Invalid lobby revision');
  const l=(await list(t)).find(x=>x.lobbyId===lobbyId);
  if(!l||l.revision!==expected)throw Error('Refresh lobby before continuing');
  return l;
 }
 async function send(t,p){
  free(t);
  const proof=await transport.invite(t,p);guard(t);
  await journal.confirmPrestartInvite(t,p,proof);guard(t);
  return proof;
 }
 return Object.freeze({
  list,
  async inspect(t){const r=await journalState(t);return r.prestartInvite?{status:r.prestartCancelRequested?'invite-cancel-pending':'invite-unconfirmed',operationId:r.prestartInvite.operationId,peerId:r.prestartInvite.peerId}:{status:'ready'}},
  async candidates(t){guard(t);const rows=await friends.list(t);guard(t);return rows.filter(x=>x.status==='accepted').map(x=>x.profile)},
  async invite(t,peerId,slots){
   free(t);if(!uuid(peerId))throw Error('Invalid peer');
   const captured=structuredClone(slots);
   await clear(t);free(t);
   if((await list(t)).length)throw Error('Existing lobby must be resolved');free(t);
   const peers=await friends.list(t);free(t);
   if(!peers.some(x=>x.status==='accepted'&&x.profile.publicId===peerId))throw Error('Friendship unavailable');
   const p=await journal.reservePrestartInvite(t,{peerId,operationId:makeOperationId(),slots:captured});free(t);
   return send(t,p);
  },
  async retryInvite(t,operationId){
   free(t);const r=await journalState(t);free(t);
   if(r.prestartCancelRequested)throw Error('Recover pending invitation cancellation first');
   if(!r.prestartInvite||r.prestartInvite.operationId!==operationId)throw Error('No matching pending invitation');
   return send(t,r.prestartInvite);
  },
  async cancelUnconfirmed(t,operationId){
   guard(t);await journal.reservePrestartCancel(t,operationId);guard(t);
   let proof;
   try{proof=await transport.cancelPrestart(t,operationId);guard(t)}
   catch(e){
    guard(t);
    if(e?.code==='42501'){await journal.rejectPrestartCancel(t,operationId);guard(t)}
    throw e;
   }
   const result=await journal.confirmPrestartCancelled(t,operationId,proof);guard(t);return result;
  },
  async preview(t,lobbyId,expected){
   await current(t,lobbyId,expected);
   const p=await transport.preview(t,lobbyId);guard(t);
   if(p.revision!==expected)throw Error('Refresh lobby before continuing');
   return p;
  },
  async respond(t,lobbyId,expected,action){
   await clear(t);
   const l=await current(t,lobbyId,expected);
   const allowed=l.direction==='incoming'?(l.status==='pending'&&action==='accept'||['pending','accepted'].includes(l.status)&&action==='decline'):['pending','accepted'].includes(l.status)&&action==='cancel';
   if(!allowed)throw Error('Lobby action unavailable');
   if(action==='accept')free(t);else guard(t);
   const result=await transport.respond(t,{lobbyId,revision:expected,action});guard(t);return result;
  },
  async start(t,lobbyId,expected){
   free(t);await clear(t);free(t);
   const l=await current(t,lobbyId,expected);
   if(l.direction!=='outgoing'||l.status!=='accepted')throw Error('Host requires accepted invitation');
   free(t);const result=await transport.start(t,{lobbyId,revision:expected});guard(t);return result;
  }
 });
}
