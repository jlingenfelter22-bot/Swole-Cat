// Real Supabase Data API contract, unbundled and disabled unless explicitly enabled.
// Reuses a trusted existing Auth session reader. No second login or token storage.
import {createProfileInput,updateProfileInput,participationInput,normalizeHandle} from './identity-contract.mjs';
import {validateStructureHistory} from './structure-history.mjs';
import {validateCommand} from './command-contract.mjs';
import {validatePlanSlot} from './measurement.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const generation=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const fail=code=>Object.assign(Error('Connected request rejected or unconfirmed'),{code});
const invalid=()=>fail('UNCONFIRMED');
function claims(token){
 try{
  if(typeof token!=='string'||token.length>16384||!/^[-_A-Za-z0-9]+[.][-_A-Za-z0-9]+[.][-_A-Za-z0-9]+$/.test(token))throw Error();
  const part=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part),c=>c.charCodeAt(0))));
 }catch{throw fail('42501')}
}
function profile(raw){
 if(!exact(raw,['publicId','handle','optedIn','discoverable','revision'])||!uuid(raw.publicId)||
 typeof raw.optedIn!=='boolean'||typeof raw.discoverable!=='boolean'||(!raw.optedIn&&raw.discoverable)||
 !Number.isSafeInteger(raw.revision)||raw.revision<1||raw.revision>=Number.MAX_SAFE_INTEGER)throw invalid();
 try{if(normalizeHandle(raw.handle)!==raw.handle)throw invalid()}catch{throw invalid()}
 return {publicId:raw.publicId,handle:raw.handle,optedIn:raw.optedIn,discoverable:raw.discoverable,revision:raw.revision};
}
function mine(raw){
 if(!exact(raw,['eligible','profile'])||typeof raw.eligible!=='boolean')throw invalid();
 return {eligible:raw.eligible,profile:raw.profile===null?null:profile(raw.profile)};
}
function found(raw,handle){
 if(raw===null)return null;
 if(!exact(raw,['publicId','handle'])||!uuid(raw.publicId)||raw.handle!==handle)throw invalid();
 return {publicId:raw.publicId,handle:raw.handle};
}

// Friends wire shapes are checked independently of the UI/controller.
// A successful HTTP status with extra fields or an unexpected mutation receipt
// is unconfirmed, never authority for a local relationship.
function socialProfile(raw){
 if(!exact(raw,['publicId','handle'])||!uuid(raw.publicId))throw invalid();
 try{if(normalizeHandle(raw.handle)!==raw.handle)throw invalid()}catch{throw invalid()}
 return {publicId:raw.publicId,handle:raw.handle};
}
function relation(raw){
 if(!exact(raw,['requestId','revision','status','direction','profile'])||!uuid(raw.requestId)||
 !Number.isSafeInteger(raw.revision)||raw.revision<1||raw.revision>=Number.MAX_SAFE_INTEGER||
 !['pending','accepted'].includes(raw.status)||!['incoming','outgoing'].includes(raw.direction))throw invalid();
 return {requestId:raw.requestId,revision:raw.revision,status:raw.status,direction:raw.direction,profile:socialProfile(raw.profile)};
}
function relationList(raw){
 if(!Array.isArray(raw)||raw.length>100)throw invalid();
 const ids=new Set(),peers=new Set();
 return raw.map(r=>{const v=relation(r),id=v.requestId.toLowerCase(),peer=v.profile.publicId.toLowerCase();
 if(ids.has(id)||peers.has(peer))throw invalid();ids.add(id);peers.add(peer);return v});
}
function blockList(raw){
 if(!Array.isArray(raw)||raw.length>1000)throw invalid();
 const peers=new Set();
 return raw.map(r=>{const v=socialProfile(r),id=v.publicId.toLowerCase();if(peers.has(id))throw invalid();peers.add(id);return v});
}
function publicId(value){if(!uuid(value))throw fail('22023');return value}
function responseInput(raw){
 if(!exact(raw,['requestId','revision','action'])||!uuid(raw.requestId)||
 !Number.isSafeInteger(raw.revision)||raw.revision<1||raw.revision>=Number.MAX_SAFE_INTEGER||
 !['accept','decline','cancel','remove'].includes(raw.action))throw fail('22023');
 return {requestId:raw.requestId,revision:raw.revision,action:raw.action};
}
function responseReceipt(raw,p){
 if(p.action==='accept'){
  const r=relation(raw);
  if(r.requestId!==p.requestId||r.revision!==p.revision+1||r.status!=='accepted'||r.direction!=='incoming')throw invalid();
  return r;
 }
 const expected={decline:'declined',cancel:'cancelled',remove:'removed'}[p.action];
 if(!exact(raw,['status'])||raw.status!==expected)throw invalid();
 return {status:expected};
}
function trueReceipt(raw){if(raw!==true)throw invalid();return true}


const positiveRevision=x=>Number.isSafeInteger(x)&&x>=1&&x<Number.MAX_SAFE_INTEGER;
const memberRole=x=>['host','participant','editor'].includes(x);
const memberStatus=x=>['active','finished'].includes(x);
function participationProjection(raw,sid){
 if(!exact(raw,['sessionId','revision','planRevision','status','selfParticipantId','roster','peerStatus'])||
 raw.sessionId!==sid||!positiveRevision(raw.revision)||!positiveRevision(raw.planRevision)||raw.planRevision>raw.revision||
 !['active','closed'].includes(raw.status)||!uuid(raw.selfParticipantId)||!Array.isArray(raw.roster)||raw.roster.length<1||raw.roster.length>2)throw invalid();
 const ids=new Set();
 for(const m of raw.roster){
  if(!exact(m,['participantId','role','status'])||!uuid(m.participantId)||ids.has(m.participantId.toLowerCase())||!memberRole(m.role)||!memberStatus(m.status))throw invalid();
  ids.add(m.participantId.toLowerCase());
 }
 const self=raw.roster.find(m=>m.participantId===raw.selfParticipantId),peer=raw.roster.find(m=>m.participantId!==raw.selfParticipantId);
 if(!self||raw.roster.filter(m=>m.role==='host').length>1||
 (peer?raw.peerStatus!==peer.status:!['left','pending','declined','expired','ended'].includes(raw.peerStatus))||
 (raw.status==='closed'&&raw.roster.some(m=>m.status==='active')))throw invalid();
 return structuredClone(raw);
}
function structureProjection(raw,sid,owner){
 if(!exact(raw,['version','snapshot','planEvents'])||raw.version!==2)throw invalid();
 const s=raw.snapshot,v=s?.viewer;
 if(!exact(s,['sessionId','revision','planRevision','status','slots','viewer','retired'])||s.sessionId!==sid||
 !positiveRevision(s.revision)||!positiveRevision(s.planRevision)||s.planRevision>s.revision||s.planRevision>998||
 !['active','closed'].includes(s.status)||!exact(v,['participantId','workoutId','role','status','authorityRevision'])||
 !uuid(v.participantId)||!uuid(v.workoutId)||!memberRole(v.role)||!memberStatus(v.status)||
 !positiveRevision(v.authorityRevision)||v.authorityRevision>s.revision||(s.status==='closed'&&v.status!=='finished')||
 !Array.isArray(raw.planEvents)||raw.planEvents.length!==s.planRevision-1||!Array.isArray(s.retired)||s.retired.length>997)throw invalid();
 try{
  // Actual provider plan revisions start at one, reference history at zero.
  // Translate only plan-revision numbers, never session/authority revisions.
  const snap={...structuredClone(s),planRevision:s.planRevision-1,viewer:{...v,ownerId:owner}};
  const planEvents=raw.planEvents.map(e=>{
   if(!positiveRevision(e?.planRevision)||e.planRevision<2)throw invalid();
   return {...structuredClone(e),planRevision:e.planRevision-1};
  });
  validateStructureHistory(snap,planEvents);
  return {version:2,snapshot:snap,planEvents};
 }catch{throw invalid()}
}

// Restrict the reference command contract to the actual provider's D163/D165 routes.
const supportedCommands=new Set(['replace_slot','reorder_slots','change_targets','grant_editor','revoke_editor','finish_self','close']);
function providerCommand(raw){
 let c;
 try{c=structuredClone(raw);validateCommand(c)}catch{throw fail('22023')}
 if(!supportedCommands.has(c.type)||!uuid(c.sessionId)||!positiveRevision(c.expectedRevision)||
    c.expectedRevision>=Number.MAX_SAFE_INTEGER-1||
    (['grant_editor','revoke_editor'].includes(c.type)&&!uuid(c.payload.participantId))||
    (c.type==='finish_self'&&!uuid(c.payload.workoutId)))throw fail('22023');
 return c;
}
function commandReceipt(raw,c){
 if(!exact(raw,['operationId','acceptedRevision','planRevision','resultCode'])||
    raw.operationId!==c.operationId||raw.acceptedRevision!==c.expectedRevision+1||
    !positiveRevision(raw.planRevision)||raw.planRevision>998||raw.planRevision>raw.acceptedRevision||
    (['replace_slot','reorder_slots','change_targets'].includes(c.type)&&raw.planRevision<2)||
    raw.resultCode!=='accepted')throw invalid();
 // Keep the same normalized plan revision as the authenticated read transport.
 return {...raw,planRevision:raw.planRevision-1};
}

// Provider invitation operation IDs are UUIDs; local workout IDs never go on wire.
const localId=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
function planSlots(raw,error=invalid){
 try{
  if(!Array.isArray(raw)||raw.length<1||raw.length>80)throw error();
  const slots=structuredClone(raw);
  slots.forEach(s=>{validatePlanSlot(s);if(!localId(s.slotId)||!localId(s.exerciseId))throw error()});
  if(new Set(slots.map(s=>s.slotId)).size!==slots.length)throw error();
  return slots;
 }catch{throw error()}
}
function lobbyProjection(raw,dropin=false){
 const fields=['lobbyId','revision','status','direction','expiresAt','peer',...(dropin?['joinState']:[])];
 if(!exact(raw,fields)||!uuid(raw.lobbyId)||!positiveRevision(raw.revision)||
 !['pending','accepted','started'].includes(raw.status)||!['incoming','outgoing'].includes(raw.direction)||
 typeof raw.expiresAt!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(raw.expiresAt)||!Number.isFinite(Date.parse(raw.expiresAt))||
 (dropin&&(raw.status!=='started'||!['pending','joined','declined','cancelled'].includes(raw.joinState))))throw invalid();
 return {...raw,peer:socialProfile(raw.peer)};
}
function lobbyList(raw,dropin){
 if(!Array.isArray(raw)||raw.length>1)throw invalid();
 return raw.map(x=>lobbyProjection(x,dropin));
}
function lobbyInput(raw,keys){
 if(!exact(raw,keys)||!uuid(raw.lobbyId)||!positiveRevision(raw.revision))throw fail('22023');
 return structuredClone(raw);
}
function promotionInput(raw){
 if(!exact(raw,['kind','operationId','workoutId','structureRevision','peerId','slots'])||raw.kind!=='promote'||
 !uuid(raw.operationId)||!uuid(raw.peerId)||!localId(raw.workoutId)||!Number.isSafeInteger(raw.structureRevision)||raw.structureRevision<0)throw fail('22023');
 return {p_peer:raw.peerId,p_operation:raw.operationId,p_slots:planSlots(raw.slots,()=>fail('22023'))};
}
function promotionProof(raw,owner,op){
 if(!exact(raw,['ownerId','operationId','sessionId','participantId','remoteWorkoutId','role','status','revision','planRevision','slots'])||
 raw.ownerId!==owner||raw.operationId!==op||!uuid(raw.sessionId)||!uuid(raw.participantId)||!uuid(raw.remoteWorkoutId)||
 raw.role!=='host'||raw.status!=='active'||!positiveRevision(raw.revision)||!positiveRevision(raw.planRevision)||
 raw.planRevision>998||raw.planRevision>raw.revision)throw invalid();
 return {...raw,planRevision:raw.planRevision-1,slots:planSlots(raw.slots)};
}
function terminalProof(raw,owner,op,sid){
 const fields=['ownerId','operationId','terminal',...(sid?['sessionId']:[])];
 if(!exact(raw,fields)||raw.ownerId!==owner||raw.operationId!==op||raw.terminal!==true||(sid&&raw.sessionId!==sid))throw invalid();
 return structuredClone(raw);
}
function createBoundTransports({providerUrl,publishableKey,getIdentity,readSession,isEnabled=()=>false,fetchImpl=globalThis.fetch,timeoutMs=10000,now=()=>Date.now()}){
 const base=new URL(providerUrl);
 if(base.protocol!=='https:'||base.username||base.password||base.port||base.pathname!=='/'||base.search||base.hash)throw Error('Expected HTTPS provider origin');
 if(typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))throw Error('Publishable key required');
 if([getIdentity,readSession,isEnabled,fetchImpl,now].some(x=>typeof x!=='function')||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('Invalid Connected adapters');
 const issuer=base.origin+'/auth/v1';
 function current(t){
  if(isEnabled()!==true)throw fail('42501');
  if(!uuid(t?.ownerId)||!generation(t?.generation)||!same(t,getIdentity()))throw fail('STALE_IDENTITY');
 }
 async function rpc(context,route,body,decode){
  const t=structuredClone(context);current(t);
  let session;
  try{session=await readSession({...t})}catch{current(t);throw fail('42501')}
  current(t);
  const token=session?.access_token;
  const c=claims(token);
  // This is an additional local binding check, not cryptographic verification.
  // The server verifies the JWT signature, session existence and authorization.
  if(session?.user?.id!==t.ownerId||c?.sub!==t.ownerId||c.iss!==issuer||!uuid(c.session_id)||
    c.role!=='authenticated'||c.is_anonymous!==false||
    !(c.aud==='authenticated'||Array.isArray(c.aud)&&c.aud.includes('authenticated'))||
    !Number.isFinite(c.exp)||c.exp<=now()/1000)throw fail('42501');
  const wire=JSON.stringify(body);
  current(t);
  let response,raw;
  try{
   response=await fetchImpl(new URL('/rest/v1/rpc/'+route,base),{method:'POST',
    headers:{apikey:publishableKey,Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Profile':'connected_identity_api','Accept-Profile':'connected_identity_api'},
    body:wire,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
   current(t);
   raw=await response.json();current(t);
  }catch(e){current(t);throw invalid()}
  if(!response.ok){
   if(response.status===409&&raw?.code==='PT409')throw fail('40001');
   if(response.status===401||response.status===403)throw fail('42501');
   if(response.status>=400&&response.status<500&&['P1001','P1002','23505','22023','54000'].includes(raw?.code))throw fail(raw.code);
   throw invalid();
  }
  if(response.status!==200)throw invalid();
  return decode(raw);
 }
 const profileTransport=Object.freeze({
  mine:t=>rpc(t,'mine',{},mine),
  create(t,raw){const p=createProfileInput(raw);return rpc(t,'create_profile',{p_handle:p.handle,p_opt_in:p.optIn,p_discoverable:p.discoverable},profile)},
  update(t,raw){const p=updateProfileInput(raw);return rpc(t,'update_profile',{p_revision:p.expectedRevision,p_discoverable:p.discoverable},profile)},
  participation(t,raw){const p=participationInput(raw);return rpc(t,'set_participation',{p_revision:p.expectedRevision,p_enabled:p.enabled},profile)},
  find(t,raw){const handle=normalizeHandle(raw);return rpc(t,'find_handle',{p_handle:handle},x=>found(x,handle))}
 });
 const friendsTransport=Object.freeze({
  list:t=>rpc(t,'friends',{},relationList),
  listBlocked:t=>rpc(t,'own_blocks',{},blockList),
  find:profileTransport.find,
  request(t,value){const id=publicId(value);return rpc(t,'request_friend',{p_public_id:id},raw=>{
    const r=relation(raw);if(r.profile.publicId.toLowerCase()!==id.toLowerCase())throw invalid();return r;
  })},
  respond(t,raw){const p=responseInput(raw);return rpc(t,'respond_friend',{p_request:p.requestId,p_revision:p.revision,p_action:p.action},x=>responseReceipt(x,p))},
  block(t,value){const id=publicId(value);return rpc(t,'block_friend',{p_public_id:id},trueReceipt)},
  unblock(t,value){const id=publicId(value);return rpc(t,'unblock_friend',{p_public_id:id},trueReceipt)}
 });
 const sessionTransport=Object.freeze({
  participation(t,session){const sid=publicId(session);return rpc(t,'participation_snapshot',{p_session:sid},raw=>{const r=participationProjection(raw,sid);return {...r,planRevision:r.planRevision-1}})},
  structure(t,session){const sid=publicId(session),owner=t?.ownerId;return rpc(t,'structure_snapshot',{p_session:sid},raw=>structureProjection(raw,sid,owner))}
 });
 const workoutCommandTransport=Object.freeze({
  // Reads are deliberately fresh and owner-bound. A receipt alone never
  // confirms local completion or closure; existing recovery verifies reads.
  async snapshot(t,session){
   const captured=structuredClone(t);
   const full=await sessionTransport.structure(captured,session);
   current(captured);
   return {...full.snapshot,version:1};
  },
  participants:sessionTransport.participation,
  command(t,raw){
   const c=providerCommand(raw);
   return rpc(t,'workout_command',{p_session:c.sessionId,p_operation:c.operationId,p_expected:c.expectedRevision,p_kind:c.type,p_payload:c.payload},x=>commandReceipt(x,c));
  }
 });
 const lifecycleTransport=Object.freeze({
  // Pre-start and in-progress invitations use separate fixed server routes.
  invite(t,raw){
   if(!exact(raw,['peerId','operationId','slots'])||!uuid(raw.peerId)||!uuid(raw.operationId))throw fail('22023');
   const peer=raw.peerId,op=raw.operationId,slots=planSlots(raw.slots,()=>fail('22023'));
   return rpc(t,'invite_workout',{p_peer:peer,p_operation:op,p_slots:slots},x=>{
    const p=lobbyProjection(x);if(p.direction!=='outgoing'||p.peer.publicId!==peer)throw invalid();return p;
   });
  },
  lobbies:t=>rpc(t,'workout_lobbies',{},x=>lobbyList(x,false)),
  preview(t,lobby){
   const sid=publicId(lobby);
   return rpc(t,'preview_workout_invite',{p_lobby:sid},x=>{
    if(!exact(x,['lobbyId','revision','slots'])||x.lobbyId!==sid||!positiveRevision(x.revision))throw invalid();
    return {...x,slots:planSlots(x.slots)};
   });
  },
  respond(t,raw){
   const p=lobbyInput(raw,['lobbyId','revision','action']);
   if(!['accept','decline','cancel'].includes(p.action))throw fail('22023');
   return rpc(t,'respond_workout',{p_lobby:p.lobbyId,p_revision:p.revision,p_action:p.action},x=>{
    if(p.action==='accept'){
     const a=lobbyProjection(x);if(a.lobbyId!==p.lobbyId||a.revision!==p.revision+1||a.status!=='accepted'||a.direction!=='incoming')throw invalid();return a;
    }
    const status=p.action==='decline'?'declined':'cancelled';
    if(!exact(x,['status'])||x.status!==status)throw invalid();return {status};
   });
  },
  start(t,raw){
   const p=lobbyInput(raw,['lobbyId','revision']);
   return rpc(t,'start_workout',{p_lobby:p.lobbyId,p_revision:p.revision},x=>{
    if(!exact(x,['sessionId','status'])||x.sessionId!==p.lobbyId||x.status!=='started')throw invalid();return structuredClone(x);
   });
  },
  promote(t,raw){
   const p=promotionInput(raw),owner=t?.ownerId;
   return rpc(t,'promote_workout',p,x=>promotionProof(x,owner,p.p_operation));
  },
  dropinInvites:t=>rpc(t,'dropin_invites',{},x=>lobbyList(x,true)),
  join(t,raw){
   const p=lobbyInput(raw,['lobbyId','revision','operationId']);if(!uuid(p.operationId))throw fail('22023');
   return rpc(t,'join_dropin',{p_lobby:p.lobbyId,p_revision:p.revision,p_operation:p.operationId},x=>{
    if(!exact(x,['sessionId','participantId','remoteWorkoutId'])||x.sessionId!==p.lobbyId||!uuid(x.participantId)||!uuid(x.remoteWorkoutId))throw invalid();
    return structuredClone(x);
   });
  },
  declineDropin(t,raw){
   const p=lobbyInput(raw,['lobbyId','revision']);
   return rpc(t,'decline_dropin',{p_lobby:p.lobbyId,p_revision:p.revision},trueReceipt);
  },
  promotionStatus(t,operation){
   const op=publicId(operation),owner=t?.ownerId;
   return rpc(t,'promotion_status',{p_operation:op},x=>{
    if(!exact(x,['ownerId','operationId','sessionId','status'])||x.ownerId!==owner||x.operationId!==op||
    !['pending','joined','declined','expired','ended','unavailable','cancelled','unknown'].includes(x.status)||
    (x.sessionId!==null&&!uuid(x.sessionId))||
    (x.status==='unknown'?x.sessionId!==null:x.status!=='cancelled'&&x.sessionId===null))throw invalid();
    return structuredClone(x);
   });
  },
  cancelPrestart(t,operation){
   const op=publicId(operation),owner=t?.ownerId;
   return rpc(t,'cancel_prestart_invite',{p_operation:op},x=>terminalProof(x,owner,op));
  },
  cancelPromotion(t,operation){
   const op=publicId(operation),owner=t?.ownerId;
   return rpc(t,'cancel_promotion',{p_operation:op},x=>terminalProof(x,owner,op));
  },
  cancelJoin(t,raw){
   if(!exact(raw,['lobbyId','operationId'])||!uuid(raw.lobbyId)||!uuid(raw.operationId))throw fail('22023');
   const p=structuredClone(raw),owner=t?.ownerId;
   return rpc(t,'cancel_join',{p_lobby:p.lobbyId,p_operation:p.operationId},x=>terminalProof(x,owner,p.operationId,p.lobbyId));
  },
  leave(t,raw){
   if(!exact(raw,['sessionId','participantId','remoteWorkoutId'])||Object.values(raw).some(x=>!uuid(x)))throw fail('22023');
   const p=structuredClone(raw),owner=t?.ownerId;
   return rpc(t,'leave_session',{p_session:p.sessionId,p_participant:p.participantId,p_workout:p.remoteWorkoutId},x=>{
    if(!exact(x,['ownerId','sessionId','participantId','remoteWorkoutId','status'])||x.ownerId!==owner||
    x.sessionId!==p.sessionId||x.participantId!==p.participantId||x.remoteWorkoutId!==p.remoteWorkoutId||
    !['removed','finished'].includes(x.status))throw invalid();return structuredClone(x);
   });
  },
  // Legacy handoff expects a narrow snapshot; newer recovery must use full history.
  async snapshot(t,session){
   const captured=structuredClone(t),{snapshot:s}=await sessionTransport.structure(captured,session);current(captured);
   return {sessionId:s.sessionId,revision:s.revision,planRevision:s.planRevision,status:s.status,slots:s.slots,viewer:s.viewer};
  },
  structure:sessionTransport.structure
 });
 return Object.freeze({profile:profileTransport,friends:friendsTransport,session:sessionTransport,workoutCommand:workoutCommandTransport,lifecycle:lifecycleTransport});
}
// Keep the original public profile interface intact.
export function createSupabaseProfileTransport(options){return createBoundTransports(options).profile}
export function createSupabaseFriendsTransport(options){return createBoundTransports(options).friends}

export function createSupabaseSessionReadTransport(options){return createBoundTransports(options).session}

// Explicit, unbundled transport for existing journal/recovery coordinators.
export function createSupabaseWorkoutCommandTransport(options){return createBoundTransports(options).workoutCommand}

// Developer-only invitation and self-departure RPC adapter. No auto-send.
export function createSupabaseWorkoutLifecycleTransport(options){return createBoundTransports(options).lifecycle}
