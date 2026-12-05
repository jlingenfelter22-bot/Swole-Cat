// Replacement-only plan reconciliation. Pure: no identity, network, or
// persistence. The caller must first verify current authorized membership.
import {validatePlanSlot} from './measurement.mjs';
const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const eq=(a,b)=>stable(a)===stable(b);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const rev=x=>Number.isSafeInteger(x)&&x>=0;
const bad=m=>{throw Error(m)};
function slots(a){
 if(!Array.isArray(a)||a.length<1||a.length>80)bad('Invalid plan slots');
 a.forEach(x=>{validatePlanSlot(x);if(!id(x.slotId))bad('Invalid slot ID')});
 if(new Set(a.map(x=>x.slotId)).size!==a.length)bad('Duplicate active slot');
}
function retirements(a,active,maxRevision){
 if(!Array.isArray(a)||a.length+active.length>1000)bad('Invalid retirement history');
 const known=new Set(active.map(s=>s.slotId));
 let last=maxRevision+1;
 // Reverse replay proves every edge ends at a known, later occurrence,
 // and that no retired ID is reused or shared by two replacement edges.
 const destinations=new Set();
 for(let i=a.length-1;i>=0;i--){
  const r=a[i];
  if(!r||Object.getPrototypeOf(r)!==Object.prototype||Object.keys(r).length!==3||!['slot','retiredRevision','replacedBy'].every(k=>Object.hasOwn(r,k)))bad('Invalid retirement record');
  validatePlanSlot(r.slot);
  if(!id(r.slot.slotId)||!id(r.replacedBy)||!rev(r.retiredRevision)||r.retiredRevision<1||r.retiredRevision>=last||!known.has(r.replacedBy)||known.has(r.slot.slotId)||destinations.has(r.replacedBy))bad('Invalid retirement lineage');
  last=r.retiredRevision;known.add(r.slot.slotId);destinations.add(r.replacedBy);
 }
}
export function deriveReplacementLineages(applied,snapshot){
 const old=applied?.slots,next=snapshot?.slots,prior=applied?.retired??[],history=snapshot?.retired;
 if(!rev(applied?.planRevision)||!rev(snapshot?.planRevision)||!rev(snapshot?.revision)||snapshot.planRevision>snapshot.revision||snapshot.planRevision<applied.planRevision)bad('Stale or invalid plan revision');
 slots(old);slots(next);
 retirements(history,next,snapshot.revision);
 retirements(prior,old,snapshot.revision);
 const delta=snapshot.planRevision-applied.planRevision;
 if(history.length!==prior.length+delta||!eq(history.slice(0,prior.length),prior)||old.length!==next.length)bad('Unsupported plan change or history rewrite');
 const changes=history.slice(prior.length),byId=new Map();
 for(const slot of [...next,...history.map(r=>r.slot)])byId.set(slot.slotId,slot);
 const working=old.map((slot,index)=>({index,original:slot,current:slot,steps:[]}));
 const used=new Set([...old,...prior.map(r=>r.slot)].map(s=>s.slotId));
 let revision=prior.at(-1)?.retiredRevision??0;
 for(const r of changes){
  const line=working.find(x=>x.current.slotId===r.slot.slotId);
  const replacement=byId.get(r.replacedBy);
  if(!line||!eq(line.current,r.slot)||!replacement||used.has(r.replacedBy)||r.retiredRevision<=revision)bad('Invalid replacement chain');
  revision=r.retiredRevision;used.add(r.replacedBy);
  line.steps.push(structuredClone(r));line.current=replacement;
 }
 if(!eq(working.map(x=>x.current),next))bad('Unsupported reorder or target change');
 return structuredClone(working.filter(x=>x.steps.length).map(x=>({index:x.index,retiredSlotId:x.original.slotId,original:x.original,replacement:x.current,steps:x.steps})));
}
