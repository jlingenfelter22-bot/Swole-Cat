// Phase 00.4a. Pure single-session reference server; no network/auth/storage.
// Actor and access graph are supplied by trusted test harness, never wire input.
import {validateCommand,canonicalCommand,authorizeCommand} from './command-contract.mjs';
import {validatePlanSlot,aggregateSharedSummaries} from './measurement.mjs';
const clone=structuredClone;
const fail=m=>{throw Error(m)};
const id=x=>{if(typeof x!=='string'||!/^[A-Za-z0-9_:-]{1,180}$/.test(x))fail('Invalid ID');return x};
const terminal=x=>['finished','left','removed'].includes(x.status);
const allowed=x=>['accepted','active','finished'].includes(x.status);
const structural=['add_slot','retire_slot','replace_slot','reorder_slots','change_targets'];
const findMember=(s,actor)=>s.members.find(m=>m.ownerId===actor);
const makeMember=(ownerId,role,status,participantId)=>({ownerId,role,status,participantId,authorityRevision:0,workoutId:null,consent:{revision:0,enabled:false,metrics:[]}});
function catalogSlot(slot,catalog){
 validatePlanSlot(slot);id(slot.slotId);id(slot.exerciseId);
 const entry=catalog.find(x=>x.exerciseId===slot.exerciseId);
 if(!entry||entry.loadType!==slot.loadType||entry.measurement!==slot.measurement)fail('Unsupported catalog exercise or semantics');
 return clone(slot);
}
function validateSlots(slots,catalog){
 if(!Array.isArray(slots)||!slots.length||slots.length>80)fail('Invalid plan size');
 const result=slots.map(s=>catalogSlot(s,catalog));
 if(new Set(result.map(s=>s.slotId)).size!==result.length)fail('Duplicate slot');
 return result;
}
export function createSession({sessionId,hostId,slots,catalog,access}){
 id(sessionId);id(hostId);
 if(!access?.authenticated(hostId)||!access.accountCurrent(hostId)||!access.eligible(hostId))fail('Access denied');
 return {version:1,sessionId,hostId,status:'lobby',revision:0,planRevision:0,topicGeneration:1,
  members:[makeMember(hostId,'host','accepted','member-1')],invites:[],slots:validateSlots(slots,catalog),retired:[],receipts:[],events:[],summaries:[]};
}
function visible(s,actor,access){
 const member=findMember(s,actor);
 return !!(access.authenticated(actor)&&access.accountCurrent(actor)&&access.eligible(actor)&&member&&allowed(member)&&s.status!=='cancelled'&&
  (actor===s.hostId||access.friends(actor,s.hostId))&&!s.members.some(m=>m.ownerId!==actor&&allowed(m)&&access.blocked(actor,m.ownerId)));
}
export function sessionSnapshot(s,actor,access){
 if(!visible(s,actor,access))fail('Access denied');
 const m=findMember(s,actor);
 return clone({version:1,sessionId:s.sessionId,revision:s.revision,planRevision:s.planRevision,status:s.status,hostActive:findMember(s,s.hostId)?.status==='active'&&access.eligible(s.hostId)&&access.accountCurrent(s.hostId),
  topicGeneration:s.topicGeneration,viewer:{ownerId:actor,participantId:m.participantId,role:m.role,status:m.status,authorityRevision:m.authorityRevision,workoutId:m.workoutId,consent:m.consent},
  roster:s.members.filter(allowed).map(x=>({participantId:x.participantId,role:x.role,status:x.status})),
  slots:s.slots,retired:s.retired,summaries:s.summaries.filter(x=>visible(s,x.ownerId,access)).map(x=>({ownerId:x.ownerId,workoutId:x.workoutId,revision:x.revision,metrics:x.metrics}))});
}
export function pendingInvite(s,actor,access,now){
 const invite=s.invites.find(i=>i.recipientId===actor&&i.status==='pending'&&i.expiresAt>now);
 if(!invite||!access.authenticated(actor)||!access.accountCurrent(actor)||!access.eligible(actor)||!access.eligible(s.hostId)||!access.friends(actor,s.hostId)||access.blocked(actor,s.hostId)||s.status!=='lobby')return null;
 return clone({sessionId:s.sessionId,inviteId:invite.inviteId,revision:s.revision,expiresAt:invite.expiresAt});
}
function context(s,actor,c,access,now){
 const m=findMember(s,actor),target=s.members.find(x=>x.participantId===c.payload.participantId),
 invite=s.invites.find(x=>x.inviteId===c.payload.inviteId&&x.recipientId===actor);
 const recipient=c.payload.recipientId??actor;
 return {authenticated:access.authenticated(actor),accountCurrent:access.accountCurrent(actor),sessionId:s.sessionId,
  entitled:access.eligible(actor),optedIn:access.eligible(actor),blocked:s.members.some(x=>x.ownerId!==actor&&allowed(x)&&access.blocked(actor,x.ownerId)),
  member:!!m,ownAssociation:!!m,actorRole:m?.role,actorStatus:m?.status,sessionStatus:s.status,hostActive:findMember(s,s.hostId)?.status==='active'&&access.eligible(s.hostId)&&access.accountCurrent(s.hostId),
  targetOwnerId:c.payload.recipientId,targetParticipantId:target?.participantId,targetRole:target?.role,targetStatus:target?.status,
  targetIsSelf:(target?.ownerId??recipient)===actor,targetEligible:access.eligible(recipient),
  friendAccepted:access.friends(s.hostId,recipient)&&!access.blocked(s.hostId,recipient)&&access.eligible(s.hostId),
  inviteId:invite?.inviteId,inviteCurrent:!!invite&&invite.status==='pending'&&invite.expiresAt>now,
  partnerAccepted:s.members.some(x=>x.role!=='host'&&x.status==='accepted'&&access.eligible(x.ownerId)&&access.friends(s.hostId,x.ownerId)&&!access.blocked(s.hostId,x.ownerId)),allTerminal:s.members.filter(x=>x.status!=='invited').every(terminal),
  ownWorkoutId:m?.workoutId,consentRevision:m?.consent.revision,shareEnabled:m?.consent.enabled,allowedMetrics:m?.consent.metrics};
}
function memberChange(m,status,rev){m.status=status;m.authorityRevision=rev;}
function revoke(s,m,status,rev){
 memberChange(m,status,rev);m.consent={revision:m.consent.revision+1,enabled:false,metrics:[]};
 s.summaries=s.summaries.filter(x=>x.ownerId!==m.ownerId);s.topicGeneration++;
}
function removeInvite(s,actor){for(const i of s.invites)if(i.recipientId===actor&&i.status==='pending')i.status='cancelled'}
function maybeClose(s){
 if(s.status==='active'&&s.members.every(terminal)&&findMember(s,s.hostId)?.status!=='finished')s.status='closed';
}
function slotIndex(s,key){const i=s.slots.findIndex(x=>x.slotId===key);if(i<0)fail('Unknown active slot');return i;}
function newSlot(s,slot,catalog){
 const v=catalogSlot(slot,catalog);
 if(s.slots.some(x=>x.slotId===v.slotId)||s.retired.some(x=>x.slot.slotId===v.slotId))fail('Slot identity already used');
 if(s.slots.length+s.retired.length>=1000)fail('Slot lifetime limit');
 return v;
}
// Returns new state and receipt; caller provides atomic transaction/serialization.
// Never mutates prior state, no receipt/event on rejected commands.
export function applySessionCommand(previous,actor,command,{access,catalog,now}){
 const c=validateCommand(command),fingerprint=canonicalCommand(c);
 id(actor);if(!Number.isSafeInteger(now)||now<0)fail('Invalid clock');
 if(c.sessionId!==previous.sessionId||!access.authenticated(actor)||!access.accountCurrent(actor))fail('Access denied');
 const prior=previous.receipts.find(x=>x.actor===actor&&x.operationId===c.operationId);
 if(prior){
  if(!visible(previous,actor,access))fail('Access denied');
  if(prior.fingerprint!==fingerprint)fail('Operation identity reused');
  return {state:previous,receipt:clone(prior.receipt),replayed:true};
 }
 const ctx=context(previous,actor,c,access,now);
 // Every ordinary command other than invite acceptance needs current scope.
 const escape=c.type==='leave_self'||c.type==='withdraw_summary'||(c.type==='set_consent'&&!c.payload.enabled);
 const inviteAction=['accept_invite','decline_invite'].includes(c.type);
 if(!escape&&!inviteAction&&!visible(previous,actor,access))fail('Access denied');
 if(!authorizeCommand(c,ctx))fail('Access denied');
 if(c.expectedRevision!==previous.revision)fail('Stale revision');
 if(previous.receipts.length>=10000||previous.revision>=Number.MAX_SAFE_INTEGER-2)fail('Session operation limit');
 const s=clone(previous),p=c.payload,m=findMember(s,actor),rev=s.revision+1;
 switch(c.type){
 case 'invite':{
  if(s.members.length>=2||findMember(s,p.recipientId))fail('Prototype membership limit');
  const recipient=makeMember(p.recipientId,'participant','invited','member-2');
  recipient.authorityRevision=rev;s.members.push(recipient);
  s.invites.push({inviteId:'invite-'+rev,recipientId:p.recipientId,status:'pending',expiresAt:now+600000});break;
 }
 case 'accept_invite':case 'decline_invite':{
  const i=s.invites.find(x=>x.inviteId===p.inviteId);
  i.status=c.type==='accept_invite'?'accepted':'declined';
  memberChange(m,c.type==='accept_invite'?'accepted':'left',rev);break;
 }
 case 'start':
  s.status='active';for(const x of s.members.filter(x=>x.status==='accepted')){
   memberChange(x,'active',rev);
   // Server-assigned prototype workout association identity, unique by session/member.
   x.workoutId='workout-'+x.participantId+'-'+s.sessionId;
   id(x.workoutId);
  }break;
 case 'cancel':s.status='cancelled';for(const x of s.members.filter(x=>!terminal(x))){revoke(s,x,'left',rev);removeInvite(s,x.ownerId);}break;
 case 'grant_editor':case 'revoke_editor':{
  const x=s.members.find(x=>x.participantId===p.participantId);x.role=c.type==='grant_editor'?'editor':'participant';x.authorityRevision=rev;break;
 }
 case 'remove_member':revoke(s,s.members.find(x=>x.participantId===p.participantId),'removed',rev);break;
 case 'leave_self':
  if(!terminal(m))revoke(s,m,'left',rev);else if(m.status==='finished')revoke(s,m,'left',rev);
  removeInvite(s,actor);
  if(m.role==='host'&&s.status==='lobby'){s.status='cancelled';for(const x of s.members.filter(x=>!terminal(x))){revoke(s,x,'left',rev);removeInvite(s,x.ownerId);}}
  maybeClose(s);break;
 case 'finish_self':memberChange(m,'finished',rev);maybeClose(s);break;
 case 'close':s.status='closed';break;
 case 'add_slot':
  if(s.slots.length>=80)fail('Plan limit');s.slots.push(newSlot(s,p.slot,catalog));break;
 case 'retire_slot':{
  if(s.slots.length===1)fail('Cannot retire final slot');
  const [old]=s.slots.splice(slotIndex(s,p.slotId),1);s.retired.push({slot:old,retiredRevision:rev,replacedBy:null});break;
 }
 case 'replace_slot':{
  const index=slotIndex(s,p.oldSlotId),next=newSlot(s,p.slot,catalog),old=s.slots[index];
  s.slots[index]=next;s.retired.push({slot:old,retiredRevision:rev,replacedBy:next.slotId});break;
 }
 case 'reorder_slots':
  if(p.slotIds.length!==s.slots.length)fail('Invalid permutation');s.slots=p.slotIds.map(key=>s.slots[slotIndex(s,key)]);break;
 case 'change_targets':{
  const index=slotIndex(s,p.slotId);s.slots[index]=catalogSlot({...s.slots[index],workingSets:p.workingSets,min:p.min,max:p.max},catalog);break;
 }
 case 'set_consent':
  m.consent={revision:m.consent.revision+1,enabled:p.enabled,metrics:[...p.metrics]};
  // Any changed consent requires fresh publication; old summary not projected.
  s.summaries=s.summaries.filter(x=>x.ownerId!==actor);break;
 case 'publish_summary':{
  const row={ownerId:actor,workoutId:p.workoutId,revision:rev,metrics:clone(p.metrics)};
  s.summaries=s.summaries.filter(x=>x.ownerId!==actor);s.summaries.push(row);
  aggregateSharedSummaries(s.summaries);break;
 }
 case 'withdraw_summary':
  m.consent={revision:m.consent.revision+1,enabled:false,metrics:[]};
  s.summaries=s.summaries.filter(x=>x.ownerId!==actor);break;
 default:fail('Unsupported command');
 }
 if(structural.includes(c.type))s.planRevision++;
 s.revision=rev;
 const receipt={operationId:c.operationId,acceptedRevision:rev,planRevision:s.planRevision,resultCode:'accepted'};
 s.events.push({revision:rev,type:c.type,actor});s.receipts.push({actor,operationId:c.operationId,fingerprint,receipt:clone(receipt)});
 return {state:s,receipt,replayed:false};
}
