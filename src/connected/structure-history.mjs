// Version 2 structural history verifier, no network or local mutation.
// Reverse replay verifies the complete history and reconstructs the initial
// plan. This is not a replacement for authenticated transport.
import {validatePlanSlot} from './measurement.mjs';
const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const eq=(a,b)=>stable(a)===stable(b);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const int=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,ks)=>x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const fail=m=>{throw Error(m)};
function slot(s){validatePlanSlot(s);if(!id(s.slotId)||!id(s.exerciseId))fail('Invalid slot identity')}
function order(ids,active){
 if(!Array.isArray(ids)||ids.length!==active.length||ids.some(x=>!id(x))||new Set(ids).size!==ids.length||ids.some(x=>!active.some(s=>s.slotId===x)))fail('Invalid order permutation');
 return ids.map(x=>active.find(s=>s.slotId===x));
}
export function validateStructureHistory(snapshot,events){
 const s=structuredClone(snapshot),history=structuredClone(events);
 if(!int(s?.revision)||!int(s.planRevision)||s.planRevision>s.revision||!Array.isArray(history)||history.length!==s.planRevision||history.length>998||!Array.isArray(s.slots)||s.slots.length<1||s.slots.length>80||!Array.isArray(s.retired))fail('Invalid structure history');
 let active=s.slots.slice(),lastRevision=s.revision+1;
 active.forEach(slot);
 const seen=new Set(active.map(x=>x.slotId));
 if(seen.size!==active.length)fail('Duplicate slot');
 const retired=s.retired.slice();
 for(let i=history.length-1;i>=0;i--){
  const e=history[i],p=e?.payload;
  if(!exact(e,['planRevision','revision','type','payload','before'])||e.planRevision!==i+1||!int(e.revision)||e.revision<1||e.revision>=lastRevision)fail('Invalid structural event revision');
  lastRevision=e.revision;
  if(e.type==='reorder_slots'){
   if(!exact(p,['slotIds'])||!eq(p.slotIds,active.map(x=>x.slotId))||eq(p.slotIds,e.before))fail('Order event mismatch');
   active=order(e.before,active);
  }else if(e.type==='change_targets'){
   if(!exact(p,['slotId','workingSets','min','max'])||p.slotId!==e.before?.slotId)fail('Invalid target event');
   slot(e.before);
   const after={...e.before,workingSets:p.workingSets,min:p.min,max:p.max};
   slot(after);
   const j=active.findIndex(x=>x.slotId===p.slotId);
   if(j<0||eq(after,e.before)||!eq(active[j],after))fail('Target event mismatch');
   active[j]=e.before;
  }else if(e.type==='replace_slot'){
   if(!exact(p,['oldSlotId','slot'])||p.oldSlotId!==e.before?.slotId)fail('Invalid replacement event');
   slot(e.before);slot(p.slot);
   const j=active.findIndex(x=>x.slotId===p.slot.slotId);
   const r=retired.pop();
   if(j<0||!eq(active[j],p.slot)||seen.has(p.oldSlotId)||!eq(r,{slot:e.before,retiredRevision:e.revision,replacedBy:p.slot.slotId}))fail('Replacement event mismatch');
   seen.add(p.oldSlotId);active[j]=e.before;
  }else fail('Unknown structural event');
 }
 if(retired.length)fail('Unmatched retirement history');
 return {initialSlots:active,planRevision:s.planRevision};
}

// Reconstruct the exact applied baseline before accepting later edits.
// This also supports associations created by the earlier replacement-only
// bridge, provided the full v2 prefix reconstructs their stored state.
export function deriveStructureChanges(applied,snapshot,events,{allowReplacement=false}={}){
 const {initialSlots}=validateStructureHistory(snapshot,events);
 if(!int(applied?.planRevision)||applied.planRevision>snapshot.planRevision)fail('Stale structural baseline');
 let slots=structuredClone(initialSlots),retired=[];
 for(const e of events.slice(0,applied.planRevision)){
  const p=e.payload;
  if(e.type==='reorder_slots')slots=order(p.slotIds,slots);
  else if(e.type==='change_targets')slots=slots.map(s=>s.slotId===p.slotId?{...s,workingSets:p.workingSets,min:p.min,max:p.max}:s);
  else {slots=slots.map(s=>s.slotId===p.oldSlotId?structuredClone(p.slot):s);retired.push({slot:structuredClone(e.before),retiredRevision:e.revision,replacedBy:p.slot.slotId})}
 }
 if(!eq(slots,applied.slots)||!eq(retired,applied.retired||[])||(applied.planEvents&&!eq(applied.planEvents,events.slice(0,applied.planRevision))))fail('Structural baseline mismatch');
 const changes=events.slice(applied.planRevision);
 if(!allowReplacement&&changes.some(e=>e.type==='replace_slot'))fail('Mixed replacement requires separate review');
 return structuredClone(changes);
}

// Collapse interleaved replacements, orders and targets into terminal
// lineages. A retired intermediate slot never becomes a personal exercise.
export function deriveUnifiedStructure(applied,snapshot,events){
 const changes=deriveStructureChanges(applied,snapshot,events,{allowReplacement:true});
 const lines=applied.slots.map(s=>({originalSlotId:s.slotId,currentSlotId:s.slotId,replaced:false,targetsChanged:false}));
 for(const event of changes){
  const p=event.payload;
  if(event.type==='replace_slot'){
   const line=lines.find(l=>l.currentSlotId===p.oldSlotId);
   if(!line)fail('Unmapped replacement lineage');
   line.currentSlotId=p.slot.slotId;line.replaced=true;
  }else if(event.type==='change_targets'){
   const line=lines.find(l=>l.currentSlotId===p.slotId);
   if(!line)fail('Unmapped target lineage');
   line.targetsChanged=true;
  }
 }
 const ordered=snapshot.slots.map(s=>{
  const line=lines.find(l=>l.currentSlotId===s.slotId);
  if(!line)fail('Unmapped terminal slot');
  return {...line,slot:structuredClone(s)};
 });
 if(ordered.length!==lines.length||new Set(ordered.map(l=>l.originalSlotId)).size!==lines.length)fail('Invalid terminal lineages');
 return {events:changes,lines:ordered,reorder:changes.some(e=>e.type==='reorder_slots')};
}
