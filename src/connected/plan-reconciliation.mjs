// Phase 00.4a pure local plan reconciliation. All snapshots must come from
// authenticated transport and be fenced by the current owner/identity epoch.
// The runtime adapter must persist this together with the personal workout.
import {validatePlanSlot,validateCompletedSet} from './measurement.mjs';
const clone=structuredClone;
const fail=m=>{throw Error(m)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const semantics=(a,b)=>a.exerciseId===b.exerciseId&&a.loadType===b.loadType&&a.measurement===b.measurement;
function validateSnapshot(s){
 if(!s||s.version!==1||!['active','closed'].includes(s.status)||!Number.isSafeInteger(s.revision)||s.revision<0||!Number.isSafeInteger(s.planRevision)||s.planRevision<0||s.planRevision>s.revision||!Array.isArray(s.slots)||!s.slots.length||s.slots.length>80||!Array.isArray(s.retired)||s.retired.length+s.slots.length>1000)fail('Invalid snapshot');
 const all=[...s.slots,...s.retired.map(x=>x.slot)];
 all.forEach(validatePlanSlot);
 if(new Set(all.map(x=>x.slotId)).size!==all.length)fail('Duplicate slot identity');
 for(const item of s.retired){
  if(!Number.isSafeInteger(item.retiredRevision)||item.retiredRevision<1||item.retiredRevision>s.revision)fail('Invalid retired revision');
  if(item.replacedBy!==null){
   const next=all.find(x=>x.slotId===item.replacedBy),retiredNext=s.retired.find(x=>x.slot.slotId===item.replacedBy);
   if(!next||next.slotId===item.slot.slotId||(retiredNext&&retiredNext.retiredRevision<=item.retiredRevision))fail('Invalid replacement chain');
  }
 }
 return s;
}
function checkScope(local,s){
 if(local.ownerId!==s.viewer?.ownerId||local.sessionId!==s.sessionId||local.participantId!==s.viewer.participantId||local.workoutId!==s.viewer.workoutId||!['active','finished'].includes(s.viewer.status))fail('Foreign or inactive snapshot');
}
export function initializeLocalPlan(snapshot,ownerId){
 const s=validateSnapshot(snapshot);
 if(s.viewer?.ownerId!==ownerId||s.viewer?.status!=='active'||!s.viewer.workoutId)fail('Active owner membership required');
 return {ownerId,sessionId:s.sessionId,participantId:s.viewer.participantId,workoutId:s.viewer.workoutId,revision:s.revision,planRevision:s.planRevision,detached:false,
  order:s.slots.map(x=>x.slotId),entries:s.slots.map(slot=>({slot:clone(slot),retired:false,review:false,declined:false,sets:[],draft:null})),retired:clone(s.retired)};
}
export function logLocalSet(local,set){
 validateCompletedSet(set);
 const e=local.entries.find(x=>x.slot.slotId===set.slotId);
 if(!e||!semantics(e.slot,set))fail('Set does not match original slot');
 const prior=local.entries.flatMap(x=>x.sets).find(x=>x.setId===set.setId);
 if(prior){if(!same(prior,set))fail('Set identity reused');return local;}
 // Retired in-progress set can be completed, not start another retired set.
 if(e.review||e.declined||(e.retired&&e.draft?.setId!==set.setId))fail('Slot requires review or is retired');
 const next=clone(local),entry=next.entries.find(x=>x.slot.slotId===set.slotId);
 entry.sets.push(clone(set));if(entry.draft?.setId===set.setId)entry.draft=null;return next;
}
export function setLocalDraft(local,slotId,draft){
 const next=clone(local),e=next.entries.find(x=>x.slot.slotId===slotId);
 if(!e||e.retired||e.review||e.declined||e.draft)fail('Cannot start draft');
 if(!draft||typeof draft.setId!=='string'||!draft.setId||next.entries.some(x=>x.draft?.setId===draft.setId||x.sets.some(s=>s.setId===draft.setId)))fail('Invalid draft ID');
 // Private draft object never goes to server.
 e.draft=clone(draft);return next;
}
export function detachLocalPlan(local){return {...clone(local),detached:true};}
export function reconcileLocalPlan(local,snapshot){
 if(local.detached)fail('Detached workout cannot automatically rejoin');
 const s=validateSnapshot(snapshot);checkScope(local,s);
 if(s.revision<local.revision||s.planRevision<local.planRevision)fail('Stale snapshot');
 const previousActive=local.order.map(key=>local.entries.find(e=>e.slot.slotId===key).slot);
 if(s.planRevision===local.planRevision&&(!same(previousActive,s.slots)||!same(local.retired,s.retired)))fail('Contradictory plan revision');
 const next=clone(local);
 for(const retired of local.retired){
  if(!s.retired.some(r=>same(r,retired)))fail('Missing or rewritten retired slot');
 }
 for(const entry of next.entries){
  const active=s.slots.find(x=>x.slotId===entry.slot.slotId),retired=s.retired.find(x=>x.slot.slotId===entry.slot.slotId);
  if(active){
   if(entry.retired||!semantics(entry.slot,active))fail('Slot identity changed');
   entry.slot=clone(active); // only plan targets; completed sets/draft unchanged
  }else{
   if(!retired||!semantics(entry.slot,retired.slot))fail('Slot disappeared or changed without retirement');
   entry.retired=true;
  }
 }
 // Resolve missed replacements across multiple revisions; require explicit
 // review if a predecessor contains work, a draft or a pending review.
 for(const slot of s.slots){
  if(next.entries.some(e=>e.slot.slotId===slot.slotId))continue;
  const predecessors=new Set();let key=slot.slotId;
  while(key){
   const predecessor=s.retired.find(r=>r.replacedBy===key);
   if(!predecessor)break;
   key=predecessor.slot.slotId;if(predecessors.has(key))fail('Replacement cycle');predecessors.add(key);
  }
  const review=next.entries.some(e=>predecessors.has(e.slot.slotId)&&(e.sets.length||e.draft||e.review||e.declined));
  next.entries.push({slot:clone(slot),retired:false,review,declined:false,sets:[],draft:null});
 }
 next.order=s.slots.map(x=>x.slotId);next.retired=clone(s.retired);next.revision=s.revision;next.planRevision=s.planRevision;
 return next;
}
export function reviewReplacement(local,slotId,accept){
 if(typeof accept!=='boolean')fail('Explicit review required');
 const next=clone(local),e=next.entries.find(x=>x.slot.slotId===slotId);
 if(!e||e.retired||!e.review)fail('No pending replacement');
 e.review=false;e.declined=!accept;return next;
}
export function personalCompletedSets(local){return clone(local.entries.flatMap(x=>x.sets));}
export function copySharedPlan(local){
 // Explicit caller action only. New personal routine IDs/progression settings
 // are generated by future core adapter, not copied from other participants.
 return clone(local.order.map(key=>local.entries.find(e=>e.slot.slotId===key).slot));
}
