// Developer-only command authoring for the shared workout panel.
// Pure, no local workout mutation, network I/O or implicit revision rebasing.
// The authenticated server remains the authority for all commands.
import {validateCommand} from './command-contract.mjs';
import {validatePlanSlot,MEASUREMENT_FORMAT,MEASUREMENT_VERSION} from './measurement.mjs';
const clone=structuredClone;
const exact=(o,ks)=>!!o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const fail=m=>{throw Error(m)};
export function createSharedEditDraft({context,full,roster,catalog}){
 const t=clone(context),s=clone(full?.snapshot),r=clone(roster),choices=clone(catalog);
 if(!id(t?.ownerId)||!id(t?.generation)||!id(t?.workoutId)||!id(t?.sessionId)||!id(t?.participantId)||!id(t?.remoteWorkoutId))fail('Invalid workout context');
 if(full.version!==2||s?.version!==1||s.sessionId!==t.sessionId||s.status!=='active'||s.viewer?.ownerId!==t.ownerId||s.viewer.participantId!==t.participantId||s.viewer.workoutId!==t.remoteWorkoutId||s.viewer.status!=='active'||!['host','editor'].includes(s.viewer.role))fail('Shared editing unavailable');
 if(!Number.isSafeInteger(s.revision)||s.revision<0||s.revision>=Number.MAX_SAFE_INTEGER||r?.sessionId!==s.sessionId||r.revision!==s.revision||r.status!=='active'||r.selfParticipantId!==s.viewer.participantId||!Array.isArray(r.roster))fail('Refresh shared editing permissions');
 const self=r.roster.find(x=>x.participantId===r.selfParticipantId);
 if(!self||self.role!==s.viewer.role||self.status!=='active'||r.roster.filter(x=>x.role==='host'&&x.status==='active').length!==1)fail('Shared editing unavailable');
 if(!Array.isArray(s.slots)||s.slots.length<1||s.slots.length>80||!Array.isArray(s.retired))fail('Invalid shared slots');
 for(const slot of s.slots){validatePlanSlot(slot);if(!id(slot.slotId)||!id(slot.exerciseId))fail('Invalid slot identity')}
 const used=new Set([...s.slots,...s.retired.map(x=>x.slot)].map(x=>x.slotId));
 if(used.size!==s.slots.length+s.retired.length)fail('Duplicate shared slot');
 if(!Array.isArray(choices)||choices.length>10000||choices.some(x=>!exact(x,['exerciseId','measurement','loadType'])||!id(x.exerciseId)||!['reps','duration','distance'].includes(x.measurement)||!['external','assistance','bodyweight'].includes(x.loadType))||new Set(choices.map(x=>x.exerciseId)).size!==choices.length)fail('Invalid replacement catalog');
 const slotFor=k=>{const x=s.slots.find(x=>x.slotId===k);if(!x)fail('Unknown shared slot');return x};
 function build(change,operationId){
  if(!id(operationId))fail('Invalid operation ID');
  let type,payload;
  if(change?.type==='reorder'){
   if(!exact(change,['type','slotIds'])||!Array.isArray(change.slotIds)||change.slotIds.length!==s.slots.length||new Set(change.slotIds).size!==s.slots.length||change.slotIds.some(k=>!s.slots.some(x=>x.slotId===k)))fail('Invalid shared order');
   if(change.slotIds.every((k,i)=>k===s.slots[i].slotId))fail('Order unchanged');
   type='reorder_slots';payload={slotIds:clone(change.slotIds)};
  }else if(change?.type==='targets'){
   if(!exact(change,['type','slotId','workingSets','min','max']))fail('Invalid target draft');
   const old=slotFor(change.slotId),{workingSets,min,max}=change;
   if(old.measurement!=='reps')fail('Shared target measurement unsupported');
   validatePlanSlot({...old,workingSets,min,max});
   if(old.workingSets===workingSets&&old.min===min&&old.max===max)fail('Targets unchanged');
   type='change_targets';payload={slotId:old.slotId,workingSets,min,max};
  }else if(change?.type==='replace'){
   if(!exact(change,['type','slotId','newSlotId','exerciseId','workingSets','min','max']))fail('Invalid replacement draft');
   const old=slotFor(change.slotId),ex=choices.find(x=>x.exerciseId===change.exerciseId);
   if(!ex||!id(change.newSlotId)||used.has(change.newSlotId)||ex.exerciseId===old.exerciseId)fail('Invalid replacement identity');
   // First UI slice deliberately limits substitutions to rep-based slots.
   if(old.measurement!=='reps'||ex.measurement!=='reps')fail('Replacement measurement unsupported');
   const slot=validatePlanSlot({format:MEASUREMENT_FORMAT,version:MEASUREMENT_VERSION,slotId:change.newSlotId,...ex,workingSets:change.workingSets,min:change.min,max:change.max});
   type='replace_slot';payload={oldSlotId:old.slotId,slot};
  }else fail('Unknown shared edit');
  return clone(validateCommand({version:1,sessionId:s.sessionId,operationId,expectedRevision:s.revision,type,payload}));
 }
 return Object.freeze({revision:s.revision,build});
}
