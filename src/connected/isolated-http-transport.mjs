// Developer-only transport adapter for the isolated HTTP fixture.
// Not a production authentication provider. Credentials stay in memory and
// must be issued for the captured owner/generation by a trusted auth adapter.
import {createProfileInput,updateProfileInput,participationInput,normalizeHandle} from './identity-contract.mjs';
import {validateCommand} from './command-contract.mjs';
import {validatePlanSlot} from './measurement.mjs';
import {validateStructureHistory} from './structure-history.mjs';

const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const int=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fail=(code,message)=>Object.assign(Error(message),{code});
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const supported=new Set(['replace_slot','reorder_slots','change_targets','grant_editor','revoke_editor','remove_member','finish_self','close']);
function plan(slots){
 if(!Array.isArray(slots)||slots.length<1||slots.length>80)throw Error('Invalid plan');
 slots.forEach(validatePlanSlot);
 if(new Set(slots.map(s=>s.slotId)).size!==slots.length)throw Error('Duplicate slot');
 return structuredClone(slots);
}
function snapshot(raw,sessionId,ownerId){
 if(!exact(raw,['sessionId','revision','planRevision','status','topicGeneration','slots','retired','viewer','roster'])||raw.sessionId!==sessionId||!int(raw.revision)||!int(raw.planRevision)||raw.planRevision>raw.revision||!int(raw.topicGeneration)||!['active','closed'].includes(raw.status))throw Error('Invalid session snapshot');
 const v=raw.viewer;
 if(!exact(v,['participantId','workoutId','role','status','authorityRevision'])||!id(v.participantId)||!id(v.workoutId)||!['host','editor','participant'].includes(v.role)||!['active','finished'].includes(v.status)||!int(v.authorityRevision)||v.authorityRevision>raw.revision)throw Error('Invalid viewer');
 const slots=plan(raw.slots);
 if(!Array.isArray(raw.retired)||raw.retired.length+slots.length>1000)throw Error('Invalid retired slots');
 for(const r of raw.retired){
  if(!exact(r,['slot','retiredRevision','replacedBy'])||!int(r.retiredRevision)||r.retiredRevision<1||r.retiredRevision>raw.revision||(r.replacedBy!==null&&!id(r.replacedBy)))throw Error('Invalid retired slot');
  validatePlanSlot(r.slot);
 }
 if(new Set([...slots,...raw.retired.map(r=>r.slot)].map(s=>s.slotId)).size!==slots.length+raw.retired.length)throw Error('Duplicate slot identity');
 // Validate but do not expose roster or topic metadata through the local plan.
 if(!Array.isArray(raw.roster)||raw.roster.length>80||raw.roster.some(r=>!exact(r,['participantId','role','status'])||!id(r.participantId)||!['host','editor','participant'].includes(r.role)||!['active','finished'].includes(r.status)))throw Error('Invalid roster');
 const own=raw.roster.filter(r=>r.participantId===v.participantId);
 if(own.length!==1||own[0].role!==v.role||own[0].status!==v.status||new Set(raw.roster.map(r=>r.participantId)).size!==raw.roster.length)throw Error('Invalid roster membership');
 return {version:1,sessionId,revision:raw.revision,planRevision:raw.planRevision,status:raw.status,slots,retired:structuredClone(raw.retired),viewer:{...structuredClone(v),ownerId}};
}
export function createIsolatedHttpTransport({baseUrl,getIdentity,getCredential,fetchImpl=globalThis.fetch,timeoutMs=10000}){
 const base=new URL(baseUrl);
 if(base.protocol!=='http:'||base.hostname!=='127.0.0.1'||!base.port||base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw Error('Only disposable loopback HTTP fixture is supported');
 if([getIdentity,getCredential,fetchImpl].some(f=>typeof f!=='function')||!int(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('Invalid adapters');
 function assertCurrent(t){if(!id(t?.ownerId)||!id(t?.generation)||!same(t,getIdentity()))throw fail('STALE_IDENTITY','Account selection changed');}
 async function rpc(context,route,body={}){
  const t=structuredClone(context);assertCurrent(t);
  const wire=JSON.stringify(body);
  if(new TextEncoder().encode(wire).length>32768)throw Error('Request exceeds fixture limit');
  const credential=await getCredential(structuredClone(t));assertCurrent(t);
  if(!same(t,credential)||typeof credential.token!=='string'||!/^[A-Za-z0-9_-]{32,256}$/.test(credential.token))throw fail('STALE_IDENTITY','Credential does not match selection');
  const signal=AbortSignal.timeout(timeoutMs);
  let response,raw;
  try{
   response=await fetchImpl(new URL('/rpc/'+route,base),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential.token},body:wire,cache:'no-store',credentials:'omit',redirect:'error',signal});
   assertCurrent(t);
   // The fixture emits a server-derived own actor header, never a caller ID.
   // A missing or mismatched identity fails closed, even for error responses
   // other than unauthenticated (which necessarily have no actor).
   if(response.status!==401&&response.headers.get('X-Connected-Owner')!==t.ownerId)throw fail('STALE_IDENTITY','Response identity mismatch');
   raw=await response.json();assertCurrent(t);
  }catch(e){assertCurrent(t);if(e?.code==='STALE_IDENTITY')throw e;throw fail('UNCONFIRMED','Request not confirmed; refresh or explicitly retry the same operation');}
  if(!response.ok){
   const code=exact(raw,['error'])&&['42501','40001','55000','22023','22P02','P1001','P1002','54000'].includes(raw.error)?raw.error:response.status===401?'42501':'UNCONFIRMED';
   throw fail(code,'Connected request rejected or unconfirmed');
  }
  return raw;
 }
 const profile=Object.freeze({
  mine:t=>rpc(t,'mine'),
  create:(t,p)=>{const x=createProfileInput(p);return rpc(t,'create_profile',{handle:x.handle,name:x.displayName,optIn:x.optIn,discoverable:x.discoverable})},
  update:(t,p)=>{const x=updateProfileInput(p);return rpc(t,'update_profile',{revision:x.expectedRevision,name:x.displayName,discoverable:x.discoverable})},
  participation:(t,p)=>{const x=participationInput(p);return rpc(t,'set_participation',{revision:x.expectedRevision,enabled:x.enabled})}
 });
 const friends=Object.freeze({
  list:t=>rpc(t,'friends'),listBlocked:t=>rpc(t,'own_blocks'),
  find:(t,handle)=>rpc(t,'find_handle',{handle:normalizeHandle(handle)}),
  request:(t,peer)=>rpc(t,'request_friend',{peer}),
  respond:(t,{requestId,revision,action})=>rpc(t,'respond_friend',{requestId,revision,action}),
  block:(t,peer)=>rpc(t,'block_friend',{peer}),unblock:(t,peer)=>rpc(t,'unblock_friend',{peer})
 });
 async function sessionSnapshot(context,sessionId){
  if(!id(sessionId))throw Error('Invalid session ID');
  const t=structuredClone(context),raw=await rpc(t,'snapshot',{sessionId});assertCurrent(t);
  return snapshot(raw,sessionId,t.ownerId);
 }
 const lobby=Object.freeze({
  list:t=>rpc(t,'lobbies'),
  async friends(t){const rows=await friends.list(t);assertCurrent(t);if(!Array.isArray(rows)||rows.length>100)throw Error('Invalid friend list');return rows.filter(r=>r.status==='accepted').map(r=>r.profile)},
  invite:(t,{publicId,operationId,slots})=>rpc(t,'invite',{peer:publicId,operationId,slots:plan(slots)}),
  respond:(t,{lobbyId,revision,action})=>rpc(t,'respond',{lobbyId,revision,action}),
  start:(t,{lobbyId,revision})=>rpc(t,'start',{lobbyId,revision}),
  async snapshot(t,sid){const s=await sessionSnapshot(t,sid);assertCurrent(t);const {sessionId,revision,planRevision,status,slots,viewer}=s;return {sessionId,revision,planRevision,status,slots,viewer}}
 });
 const session=Object.freeze({
  snapshot:sessionSnapshot,
  async leave(t,{sessionId,participantId,remoteWorkoutId}){
   if(![sessionId,participantId,remoteWorkoutId].every(id))throw Error('Invalid departure identity');
   const r=await rpc(t,'leave_session',{sessionId,participantId,remoteWorkoutId});assertCurrent(t);
   if(!exact(r,['ownerId','sessionId','participantId','remoteWorkoutId','status'])||r.ownerId!==t.ownerId||r.sessionId!==sessionId||r.participantId!==participantId||r.remoteWorkoutId!==remoteWorkoutId||!['removed','finished'].includes(r.status))throw fail('UNCONFIRMED','Departure not confirmed');return r;
  },
  // Separate minimal roster projection. Do not add participant metadata to
  // the personal-plan handoff, or expose peer owner/workout identifiers.
  async participants(context,sessionId){
   if(!id(sessionId))throw Error('Invalid session ID');
   const t=structuredClone(context),raw=await rpc(t,'snapshot',{sessionId});assertCurrent(t);
   const own=snapshot(raw,sessionId,t.ownerId);
   return {sessionId,revision:own.revision,planRevision:own.planRevision,status:own.status,selfParticipantId:own.viewer.participantId,roster:structuredClone(raw.roster)};
  },
  async participation(context,sessionId){
   if(!id(sessionId))throw Error('Invalid session ID');
   const t=structuredClone(context),r=await rpc(t,'participation_snapshot',{sessionId});assertCurrent(t);
   if(!exact(r,['sessionId','revision','planRevision','status','selfParticipantId','roster','peerStatus'])||r.sessionId!==sessionId||!int(r.revision)||!int(r.planRevision)||r.planRevision>r.revision||!['active','closed'].includes(r.status)||!id(r.selfParticipantId)||!Array.isArray(r.roster)||r.roster.length<1||r.roster.length>2||r.roster.some(m=>!exact(m,['participantId','role','status'])||!id(m.participantId)||!['host','participant','editor'].includes(m.role)||!['active','finished'].includes(m.status))||new Set(r.roster.map(m=>m.participantId)).size!==r.roster.length||!r.roster.some(m=>m.participantId===r.selfParticipantId)||!['active','finished','left','removed','pending','declined','expired','ended'].includes(r.peerStatus))throw fail('UNCONFIRMED','Invalid participation projection');
   const peers=r.roster.filter(m=>m.participantId!==r.selfParticipantId);
   if(['active','finished'].includes(r.peerStatus)?peers.length!==1||peers[0].status!==r.peerStatus:peers.length!==0)throw fail('UNCONFIRMED','Inconsistent peer projection');
   return r;
  },
  async structureSnapshot(context,sessionId){
   if(!id(sessionId))throw Error('Invalid session ID');
   const t=structuredClone(context),raw=await rpc(t,'structure_snapshot',{sessionId});assertCurrent(t);
   if(!exact(raw,['version','snapshot','planEvents'])||raw.version!==2)throw Error('Invalid structure snapshot contract');
   const own=snapshot(raw.snapshot,sessionId,t.ownerId);
   validateStructureHistory(own,raw.planEvents);
   return {version:2,snapshot:own,planEvents:structuredClone(raw.planEvents)};
  },
  async command(context,raw){
   const c=validateCommand(structuredClone(raw));
   if(!supported.has(c.type))throw Error('Command not implemented by isolated server');
   const t=structuredClone(context);
   const r=await rpc(t,'command',{sessionId:c.sessionId,operationId:c.operationId,revision:c.expectedRevision,type:c.type,payload:c.payload});assertCurrent(t);
   if(!exact(r,['operationId','acceptedRevision','planRevision','resultCode'])||r.operationId!==c.operationId||r.acceptedRevision!==c.expectedRevision+1||!int(r.planRevision)||r.planRevision>r.acceptedRevision||r.resultCode!=='accepted')throw fail('UNCONFIRMED','Invalid command receipt');
   return r;
  }
 });
 const dropin=Object.freeze({
  list:t=>rpc(t,'dropin_invites'),
  async promote(context,{peerId,operationId,slots}){
   const t=structuredClone(context);
   if(!id(peerId)||!id(operationId))throw Error('Invalid promotion');
   const shared=plan(slots),r=await rpc(t,'promote',{peer:peerId,operationId,slots:shared});assertCurrent(t);
   if(!exact(r,['ownerId','operationId','sessionId','participantId','remoteWorkoutId','role','status','revision','planRevision','slots'])||r.ownerId!==t.ownerId||r.operationId!==operationId||!id(r.sessionId)||!id(r.participantId)||!id(r.remoteWorkoutId)||r.role!=='host'||r.status!=='active'||!int(r.revision)||!int(r.planRevision)||r.planRevision>r.revision)throw fail('UNCONFIRMED','Invalid promotion proof');
   plan(r.slots);return r;
  },
  async join(context,{lobbyId,revision,operationId}){
   const t=structuredClone(context);
   if(!id(lobbyId)||!id(operationId)||!int(revision)||revision<1)throw Error('Invalid join');
   const r=await rpc(t,'join_dropin',{lobbyId,revision,operationId});assertCurrent(t);
   if(!exact(r,['sessionId','participantId','remoteWorkoutId'])||r.sessionId!==lobbyId||!id(r.participantId)||!id(r.remoteWorkoutId))throw fail('UNCONFIRMED','Invalid join proof');
   return r;
  },
  async decline(t,{lobbyId,revision}){if(!id(lobbyId)||!int(revision)||revision<1)throw Error('Invalid decline');const r=await rpc(t,'decline_dropin',{lobbyId,revision});assertCurrent(t);if(r!==true)throw fail('UNCONFIRMED','Decline not confirmed');return r},
  async promotionStatus(t,operationId){if(!id(operationId))throw Error('Invalid promotion identity');const r=await rpc(t,'promotion_status',{operationId});assertCurrent(t);if(!exact(r,['ownerId','operationId','sessionId','status'])||r.ownerId!==t.ownerId||r.operationId!==operationId||!(r.sessionId===null||id(r.sessionId))||!['unknown','pending','joined','declined','expired','ended','unavailable','cancelled'].includes(r.status)||((r.status==='unknown')!==(r.sessionId===null)&&r.status!=='cancelled'))throw fail('UNCONFIRMED','Invalid invitation status');return r},
  async cancelJoin(t,{lobbyId,operationId}){
   if(!id(lobbyId)||!id(operationId))throw Error('Invalid join identity');
   const r=await rpc(t,'cancel_join',{lobbyId,operationId});assertCurrent(t);
   if(!exact(r,['ownerId','operationId','sessionId','terminal'])||r.ownerId!==t.ownerId||r.operationId!==operationId||r.sessionId!==lobbyId||r.terminal!==true)throw fail('UNCONFIRMED','Join release not confirmed');return r;
  },
  async cancelPromotion(t,operationId){if(!id(operationId))throw Error('Invalid promotion identity');const r=await rpc(t,'cancel_promotion',{operationId});assertCurrent(t);if(!exact(r,['ownerId','operationId','terminal'])||r.ownerId!==t.ownerId||r.operationId!==operationId||r.terminal!==true)throw fail('UNCONFIRMED','Cancellation not confirmed');return r},
  snapshot:lobby.snapshot
 });
 return Object.freeze({profile,friends,lobby,session,dropin});
}
