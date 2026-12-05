// Phase 00.3 reference command contract. No authentication or server I/O.
// Context is a trusted-state fixture, NOT client claims or real authorization.
import {validatePlanSlot} from './measurement.mjs';
const METRICS=['workingSets','externalReps','assistedReps','bodyweightReps','externalVolumeMgReps','durationMs','distanceMm'];
const STRUCTURE=['add_slot','retire_slot','replace_slot','reorder_slots','change_targets'];
const HOST=['invite','start','cancel','grant_editor','revoke_editor','remove_member','close'];
const SELF=['finish_self','leave_self','set_consent','publish_summary','withdraw_summary'];
const TYPES=[...STRUCTURE,...HOST,...SELF,'accept_invite','decline_invite'];
const has=(o,k)=>Object.hasOwn(o,k);
function obj(o,keys){
 if(!o||Object.getPrototypeOf(o)!==Object.prototype||Object.keys(o).length!==keys.length||keys.some(k=>!has(o,k)))throw Error('Invalid object fields');
}
function id(s){if(typeof s!=='string'||!/^[A-Za-z0-9_:-]{1,180}$/.test(s))throw Error('Invalid ID');}
function int(n,min=0,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('Invalid integer');}
function list(a,max){if(!Array.isArray(a)||a.length>max)throw Error('Invalid list');}
function slot(s){validatePlanSlot(s);id(s.slotId);id(s.exerciseId);}
export function validateCommand(c){
 obj(c,['version','sessionId','operationId','expectedRevision','type','payload']);
 if(c.version!==1||!TYPES.includes(c.type))throw Error('Unknown command');
 id(c.sessionId);id(c.operationId);int(c.expectedRevision,0,Number.MAX_SAFE_INTEGER-1);
 const p=c.payload;
 switch(c.type){
 case 'add_slot':obj(p,['slot']);slot(p.slot);break;
 case 'retire_slot':obj(p,['slotId']);id(p.slotId);break;
 case 'replace_slot':obj(p,['oldSlotId','slot']);id(p.oldSlotId);slot(p.slot);if(p.oldSlotId===p.slot.slotId)throw Error('Replacement requires new slot');break;
 case 'reorder_slots':obj(p,['slotIds']);list(p.slotIds,80);p.slotIds.forEach(id);if(new Set(p.slotIds).size!==p.slotIds.length)throw Error('Duplicate slot');break;
 case 'change_targets':obj(p,['slotId','workingSets','min','max']);id(p.slotId);int(p.workingSets,1,20);int(p.min,1);int(p.max,p.min);break;
 case 'invite':obj(p,['recipientId']);id(p.recipientId);break;
 case 'accept_invite':case 'decline_invite':obj(p,['inviteId']);id(p.inviteId);break;
 case 'grant_editor':case 'revoke_editor':case 'remove_member':obj(p,['participantId']);id(p.participantId);break;
 case 'finish_self':obj(p,['workoutId']);id(p.workoutId);break;
 case 'set_consent':obj(p,['enabled','metrics','consentRevision']);if(typeof p.enabled!=='boolean')throw Error('Invalid consent');list(p.metrics,METRICS.length);if(new Set(p.metrics).size!==p.metrics.length||p.metrics.some(x=>!METRICS.includes(x))||(!p.enabled&&p.metrics.length))throw Error('Invalid metrics');int(p.consentRevision);break;
 case 'publish_summary':
  obj(p,['workoutId','consentRevision','metrics']);id(p.workoutId);int(p.consentRevision);
  if(!p.metrics||Object.getPrototypeOf(p.metrics)!==Object.prototype)throw Error('Invalid summary');
  for(const [k,v] of Object.entries(p.metrics)){if(!METRICS.includes(k))throw Error('Unknown metric');int(v);}break;
 case 'withdraw_summary':obj(p,['workoutId']);id(p.workoutId);break;
 default:obj(p,[]);
 }
 if(new TextEncoder().encode(JSON.stringify(c)).length>32768)throw Error('Command too large');
 return c;
}
// Stable canonical JSON for exact retry comparisons. Server computes digest,
// scopes receipt by verified actor/session/operation and reauthorizes replay.
export function canonicalCommand(c){
 validateCommand(c);
 const sort=v=>Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;
 return JSON.stringify(sort(c));
}
// Synthetic reference policy ONLY. Real server must read current membership,
// target, invitation, consent and auth under the shared transaction fence.
// No receipt replay, mutation or snapshot projection implemented here.
export function authorizeCommand(command,state){
 validateCommand(command);
 const c=command,p=c.payload,s=state;
 if(!s||s.authenticated!==true||s.sessionId!==c.sessionId||s.accountCurrent!==true)return false;
 // Self privacy/exit escape hatches never return other members' data.
 if(c.type==='withdraw_summary')return s.ownAssociation===true&&s.ownWorkoutId===p.workoutId;
 if(c.type==='leave_self')return s.ownAssociation===true;
 if(c.type==='set_consent'&&!p.enabled)return s.ownAssociation===true&&s.consentRevision===p.consentRevision;
 if(s.entitled!==true||s.optedIn!==true||s.blocked!==false)return false;
 if(c.type==='accept_invite'||c.type==='decline_invite')return s.sessionStatus==='lobby'&&s.actorStatus==='invited'&&s.inviteId===p.inviteId&&s.inviteCurrent===true&&s.friendAccepted===true;
 if(s.member!==true||!['host','editor','participant'].includes(s.actorRole)||!['accepted','active','finished'].includes(s.actorStatus))return false;
 if(s.sessionStatus==='cancelled')return false;
 const host=s.actorRole==='host',active=s.actorStatus==='active',lobby=s.sessionStatus==='lobby',running=s.sessionStatus==='active';
 if(STRUCTURE.includes(c.type))return running&&active&&s.hostActive===true&&(host||s.actorRole==='editor');
 if(c.type==='invite')return host&&lobby&&s.actorStatus==='accepted'&&s.targetIsSelf===false&&s.targetOwnerId===p.recipientId&&s.friendAccepted===true&&s.targetEligible===true;
 if(c.type==='start')return host&&lobby&&s.actorStatus==='accepted'&&s.partnerAccepted===true;
 if(c.type==='cancel')return host&&lobby&&s.actorStatus==='accepted';
 if(c.type==='close')return host&&running&&s.actorStatus==='finished'&&s.allTerminal===true;
 if(['grant_editor','revoke_editor','remove_member'].includes(c.type)){
  if(!host||!running||!active||s.targetParticipantId!==p.participantId||s.targetIsSelf!==false||s.targetRole==='host'||s.targetStatus!=='active')return false;
  if(c.type==='grant_editor')return s.targetRole==='participant';
  if(c.type==='revoke_editor')return s.targetRole==='editor';
  return ['editor','participant'].includes(s.targetRole);
 }
 if(c.type==='finish_self')return running&&active&&s.ownWorkoutId===p.workoutId;
 if(c.type==='set_consent')return (running||s.sessionStatus==='closed')&&['active','finished'].includes(s.actorStatus)&&s.consentRevision===p.consentRevision;
 if(c.type==='publish_summary')return (running||s.sessionStatus==='closed')&&s.actorStatus==='finished'&&s.ownWorkoutId===p.workoutId&&s.shareEnabled===true&&s.consentRevision===p.consentRevision&&Array.isArray(s.allowedMetrics)&&Object.keys(p.metrics).every(k=>s.allowedMetrics.includes(k));
 return false;
}
