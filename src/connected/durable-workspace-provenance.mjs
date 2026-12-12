// Durable review receipt for one private workspace snapshot. Local safety
// boundary only, not server auth. No adoption from a sync owner field.
// Requires a trusted snapshot digest, independent verifier, and exclusive
// writer coordination across every cooperating core/Connected writer.
// Unbundled until those real runtime adapters and transition hooks exist.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const digest=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const same=(a,b)=>!!a&&!!b&&['ownerId','deviceId','environmentId','snapshotDigest','lineageId'].every(k=>a[k]===b[k]);
const receiptKeys=['version','ownerId','deviceId','environmentId','snapshotDigest','lineageId','bindingId','evidenceId'];
const valid=r=>(exact(r,receiptKeys)||(exact(r,[...receiptKeys,'continuity'])&&r.continuity===true))&&r.version===1&&['ownerId','deviceId','environmentId','lineageId','bindingId','evidenceId'].every(k=>id(r[k]))&&digest(r.snapshotDigest);
const unavailable=()=>Error('Workspace provenance is not confirmed');
export function createDurableWorkspaceProvenance({storage,storageKey='swolecat-connected-workspace-review-v1',assertWriter,readFacts,readActor,verifySnapshot,readLocalFacts=null,verifyContinuation=null,environmentId,events,makeBinding=()=>globalThis.crypto.randomUUID(),makeEvent=name=>new Event(name)}){
 if(!id(environmentId)||typeof storageKey!=='string'||!storageKey||!storage||['getItem','setItem','removeItem'].some(k=>typeof storage[k]!=='function')||[assertWriter,readFacts,readActor,verifySnapshot,makeBinding].some(x=>typeof x!=='function')||!events?.addEventListener||!events?.dispatchEvent)throw Error('Trusted provenance adapters required');
 let epoch=0,closed=false,blocked=false,activeBinding=null,reviewing=false,saving=false;
 const signal=()=>events.dispatchEvent(makeEvent('connectedWorkspace:changed'));
 function facts(){
  try{
   assertWriter();
   const f=readFacts(),a=readActor();
   if(closed||blocked||!f||!id(a)||a!==f.ownerId||!id(f.deviceId)||!id(f.lineageId)||!digest(f.snapshotDigest)||f.environmentId!==environmentId||f.storageHealthy!==true||f.transitioning!==false||f.pausedAfterErase!==false)return null;
   return {ownerId:a,deviceId:f.deviceId,environmentId,snapshotDigest:f.snapshotDigest,lineageId:f.lineageId};
  }catch{return null}
 }
 // Local continuity is not remote authorization. A trusted ordinary
 // writer can maintain an already-reviewed digest while auth is absent.
 function localFacts(){
  if(typeof readLocalFacts!=='function'||typeof verifyContinuation!=='function')return null;
  try{
   assertWriter();const f=readLocalFacts(),a=readActor();
   if(closed||blocked||!f||!id(f.ownerId)||(a!==null&&a!==f.ownerId)||!id(f.deviceId)||!id(f.lineageId)||!digest(f.snapshotDigest)||f.environmentId!==environmentId||f.storageHealthy!==true||f.transitioning!==false||f.pausedAfterErase!==false)return null;
   return {ownerId:f.ownerId,deviceId:f.deviceId,environmentId,lineageId:f.lineageId,snapshotDigest:f.snapshotDigest};
  }catch{return null}
 }
 function stored(){
  assertWriter();
  const raw=storage.getItem(storageKey);
  if(raw===null)return null;
  const r=JSON.parse(raw);
  if(!valid(r))throw unavailable();
  return r;
 }
 function drop(){
  epoch++;activeBinding=null;
 }
 // Persistently remove prior evidence BEFORE a destructive or foreign
 // workspace transition. If removal fails, this instance remains closed;
 // caller must not proceed with the transition until the failure is resolved.
 function invalidate(){
  drop();blocked=true;
  try{
   assertWriter();storage.removeItem(storageKey);
   if(storage.getItem(storageKey)!==null)throw unavailable();
   blocked=false;
  }finally{signal()}
 }
 function read(){
  if(closed||blocked||reviewing||saving||!activeBinding)return null;
  try{
   const f=facts(),r=stored();
   if(!f||!same(f,r)||r.bindingId!==activeBinding){drop();return null}
   return {ownerId:r.ownerId,bindingId:r.bindingId,environmentId,verified:true,transitioning:false};
  }catch{drop();return null}
 }
 // A new-format interrupted ordinary write contains the already-reviewed
 // root and both possible committed digests. Never replay the private write.
 // Recover metadata only, and never activate a binding here.
 function recoverInterruptedSave(){
  if(closed||blocked||reviewing||saving)return false;
  try{
   assertWriter();const raw=storage.getItem(storageKey);if(raw===null)return false;
   const pending=JSON.parse(raw);
   if(!exact(pending,['version','status','prior','nextDigest'])||pending.version!==2||pending.status!=='pending-ordinary-save'||!valid(pending.prior)||!digest(pending.nextDigest))return false;
   const f=localFacts(),prior=pending.prior;
   if(!f||!['ownerId','deviceId','environmentId','lineageId'].every(k=>f[k]===prior[k])||![prior.snapshotDigest,pending.nextDigest].includes(f.snapshotDigest))return false;
   drop();const ticket=epoch,next={...prior,snapshotDigest:f.snapshotDigest,continuity:true};
   if(storage.getItem(storageKey)!==raw||ticket!==epoch||!same(f,localFacts()))return false;
   storage.setItem(storageKey,JSON.stringify(next));
   return ticket===epoch&&same(f,localFacts())&&JSON.stringify(stored())===JSON.stringify(next);
  }catch{return false}
 }
 // Startup restore is explicit and independently rechecks persisted
 // evidence; a matching receipt alone cannot open the gate.
 async function confirm(mode){
  if(closed||blocked||reviewing||saving)throw unavailable();
  if(mode==='resume')recoverInterruptedSave();
  const f=facts();if(!f)throw unavailable();
  drop();const ticket=epoch;reviewing=true;signal();
  try{
   const prior=stored();
   if(mode==='resume'&&(!prior||!same(prior,f)))throw unavailable();
   const continuation=mode==='resume'&&prior.continuity===true;
   if(continuation&&(!same(f,localFacts())||typeof verifyContinuation!=='function'))throw unavailable();
   const review=await (continuation?verifyContinuation:verifySnapshot)({...f,mode,evidenceId:mode==='resume'?prior.evidenceId:null});
   if(closed||blocked||ticket!==epoch||!same(f,facts())||
     !exact(review,['verified','ownerId','deviceId','environmentId','snapshotDigest','lineageId','evidenceId'])||
     review.verified!==true||!same(f,review)||!id(review.evidenceId)||
     (mode==='resume'&&review.evidenceId!==prior.evidenceId))throw unavailable();
   assertWriter();
   const latest=stored();
   if(JSON.stringify(latest)!==JSON.stringify(prior))throw unavailable();
   const bindingId=makeBinding();if(!id(bindingId))throw unavailable();
   const next={version:1,...f,bindingId,evidenceId:review.evidenceId,...(continuation?{continuity:true}:{})};
   storage.setItem(storageKey,JSON.stringify(next));
   if(JSON.stringify(stored())!==JSON.stringify(next)||!same(f,facts())||ticket!==epoch)throw unavailable();
   activeBinding=bindingId;
  }catch(e){drop();throw e}
  finally{reviewing=false;signal()}
  const result=read();if(!result)throw unavailable();return result;
 }
 // Ordinary saves can preserve reviewed lineage without a fresh account
 // verification. Only the trusted core writer may call this: never use
 // it for restore, import, erase, account adoption or remote replacements.
 // Pending marker precedes the private write; a crash at any stage leaves
 // startup resume blocked until independently reviewed again.
 function canContinueOrdinary(){
  if(closed||blocked||reviewing||saving)return false;
  try{recoverInterruptedSave();const f=localFacts(),r=stored();return !!f&&!!r&&same(f,r)}catch{return false}
 }
 function saveOrdinary(nextSnapshotDigest,write){
  if(!digest(nextSnapshotDigest)||typeof write!=='function'||saving||reviewing)throw unavailable();
  const verified=!!read(),continuing=canContinueOrdinary();
  if(!verified&&!continuing)throw unavailable();
  const getFacts=continuing?localFacts:facts;
  const before=getFacts(),prior=stored(),ticket=epoch;
  if(!before||!same(before,prior))throw unavailable();
  const next={...prior,snapshotDigest:nextSnapshotDigest,...(continuing?{continuity:true}:{})};
  const pending=JSON.stringify(continuing?{version:2,status:'pending-ordinary-save',prior,nextDigest:nextSnapshotDigest}:{version:1,status:'pending-ordinary-save',bindingId:prior.bindingId,previousDigest:prior.snapshotDigest,nextDigest:nextSnapshotDigest});
  saving=true;
  try{
   assertWriter();
   storage.setItem(storageKey,pending);
   if(storage.getItem(storageKey)!==pending||ticket!==epoch||!same(before,getFacts()))throw unavailable();
   // Exactly one synchronous private write. Never retry it automatically.
   if(write()!==true)throw unavailable();
   assertWriter();
   if(ticket!==epoch||!same(next,getFacts())||storage.getItem(storageKey)!==pending)throw unavailable();
   storage.setItem(storageKey,JSON.stringify(next));
   if(JSON.stringify(stored())!==JSON.stringify(next)||ticket!==epoch||!same(next,getFacts()))throw unavailable();
   // No new generation for a verified same-lineage ordinary save.
   return true;
  }catch(e){
   drop();
   // A prior receipt might remain after a failed marker write, or a new
   // receipt might exist after a lost acknowledgement. No in-memory
   // access survives; startup must independently verify again.
   throw e;
  }finally{
   saving=false;
   if(!activeBinding)signal();
  }
 }
 let lastActor=readActor();
 function identityChanged(){
  let current=null;try{current=readActor()}catch{}
  if(current!==lastActor){lastActor=current;drop();signal()}
 }
 function transitionChanged(){
  // Even a failed transition that returns to the same snapshot must not
  // resurrect an in-flight review. Durable invalidation is a separate
  // synchronous pre-mutation responsibility of the core orchestrator.
  if(!facts()){drop();signal()}
 }
 // Do not listen to our own changed notification: it is consumed by
 // the profile identity bridge. Lifecycle events originate from core.
 events.addEventListener('identity:changed',identityChanged);
 events.addEventListener('connectedWorkspace:invalidated',invalidate);
 events.addEventListener('connectedWorkspace:transition',transitionChanged);
 return Object.freeze({
  read,review:()=>confirm('review'),resume:()=>confirm('resume'),invalidate,recoverInterruptedSave,canContinueOrdinary,saveOrdinary,
  close(){if(closed)return;closed=true;drop();events.removeEventListener('identity:changed',identityChanged);events.removeEventListener('connectedWorkspace:invalidated',invalidate);events.removeEventListener('connectedWorkspace:transition',transitionChanged);signal()}
 });
}
