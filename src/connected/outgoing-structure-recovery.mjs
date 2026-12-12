// Guarded outgoing shared structure edits. No implicit rebasing, local
// application, network retry or role claims from the user interface.
import {createSharedEditDraft} from './shared-edit-draft.mjs';
import {deriveStructureChanges} from './structure-history.mjs';
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const stable=x=>JSON.stringify(x,(_,v)=>v&&Object.getPrototypeOf(v)===Object.prototype?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export function createOutgoingStructureRecovery({getIdentity,getWorkoutId,journal,core,read,transport,makeOperationId}){
 let epoch=0,sequence=0,proposal=null;
 function invalidate(){epoch++;proposal=null}
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 function local(t){
  guard(t);const w=getWorkoutId(),m=core.inspect(t),a=m?.association;
  if(!w||m?.ownerId!==t.ownerId||m.workoutId!==w||m.localProofInvalid||!a||a.detached)throw Error('Active shared workout required');
  const context={...t,workoutId:w,sessionId:a.sessionId,participantId:a.participantId,remoteWorkoutId:a.remoteWorkoutId};
  return {context,operationId:a.operationId,stamp:stable({structureRevision:m.structureRevision,shape:m.shape,association:a}),a};
 }
 async function attached(t,op){
  const before=local(t),row=await journal.inspect(t),after=local(t);
  if(before.stamp!==after.stamp||stable(before.context)!==stable(after.context)||before.operationId!==after.operationId)throw Error('Local shared workout changed');
  const e=row.operations.find(x=>x.operationId===after.operationId),c=after.context;
  if(!e||op&&op!==e.operationId||e.status!=='attached'||e.cancelRequested||e.departureRequested||e.joinCancelRequested||e.localWorkoutId!==c.workoutId||e.receipt?.ownerId!==t.ownerId||e.receipt.sessionId!==c.sessionId||e.receipt.participantId!==c.participantId||e.receipt.remoteWorkoutId!==c.remoteWorkoutId)throw Error('Confirmed attached membership required');
  return {...after,e};
 }
 async function fresh(t,op){
  const before=await attached(t,op),{context:c,a,e}=before;
  if(e.structureCommand||e.permissionCommand)throw Error('Recover pending shared command first');
  if(a.needsReconcile||a.pendingBatch||a.pendingReplacement)throw Error('Review local workout first');
  const [full,roster]=await Promise.all([read.structure(t,c.sessionId),transport.participants(t,c.sessionId)]);
  const after=await attached(t,e.operationId);
  if(after.stamp!==before.stamp||stable(after.context)!==stable(c)||after.e.structureCommand||after.e.permissionCommand)throw Error('Shared workout changed');
  if(full.snapshot.planRevision!==a.planRevision)throw Error('Review the latest shared plan first');
  deriveStructureChanges(a,full.snapshot,full.planEvents,{allowReplacement:true});
  // Only actual built-in exercise semantics are used for replacements.
  const catalog=typeof core.sharedEditCatalog==='function'?core.sharedEditCatalog(t):[];
  const normalized={...full,snapshot:{...full.snapshot,version:1}};
  const draft=createSharedEditDraft({context:c,full:normalized,roster,catalog});
  return {context:c,stamp:before.stamp,operationId:e.operationId,draft,full:normalized,roster,catalog,
   fingerprint:stable({context:c,stamp:before.stamp,full:normalized,roster,catalog})};
 }
 async function send(t,op,c){
  await attached(t,op);await journal.reserveStructure(t,op,c);guard(t);
  const after=await attached(t,op);
  if(stable(after.e.structureCommand)!==stable(c))throw Error('Shared command reservation changed');
  let receipt;
  try{receipt=await transport.command(t,structuredClone(c));guard(t)}
  catch(err){
   guard(t);
   if(err?.code==='40001'){await journal.rejectStaleStructure(t,op,c);guard(t);return {status:'refresh-required'}}
   // A denial may be a reauthorization failure after commit. Keep exact intent.
   throw err;
  }
  await journal.confirmStructure(t,op,c,receipt);guard(t);
  return {status:'shared-edit-confirmed',planRevision:receipt.planRevision};
 }
 return Object.freeze({
  invalidate,
  async pending(t){
   guard(t);const row=await journal.inspect(t);guard(t);
   return row.operations.filter(e=>e.status==='attached'&&!e.cancelRequested&&!e.departureRequested&&!e.joinCancelRequested&&e.structureCommand&&e.localWorkoutId===getWorkoutId()).map(e=>({operationId:e.operationId,type:e.structureCommand.type}));
  },
  async observe(t){
   invalidate();const ticket=epoch;
   const p=await fresh(t);guard(t);
   if(ticket!==epoch)throw Error('Shared edit view changed');
   const draftId=String(++sequence);
   proposal={...p,t:{...t},draftId,ticket};
   return {draftId,revision:p.draft.revision,slots:structuredClone(p.full.snapshot.slots),catalog:structuredClone(p.catalog)};
  },
  async submit(t,draftId,change){
   const p=proposal;
   if(!p||p.draftId!==draftId||!same(t,p.t)||p.ticket!==epoch)throw Error('Observe the current shared plan first');
   proposal=null;const captured=structuredClone(change);
   const next=await fresh(t,p.operationId);guard(t);
   if(p.ticket!==epoch||next.fingerprint!==p.fingerprint)throw Error('Shared edit changed; observe again');
   const command=next.draft.build(captured,makeOperationId());
   // From this point the explicit command is in flight, and durable
   // recovery, rather than closing the view, determines its outcome.
   return send(t,p.operationId,command);
  },
  async retry(t,op){
   invalidate();const p=await attached(t,op);
   if(!p.e.structureCommand)throw Error('No pending shared edit');
   // Do not rebase or demand old role/revision: server reauthorizes replay.
   return send(t,op,p.e.structureCommand);
  }
 });
}
