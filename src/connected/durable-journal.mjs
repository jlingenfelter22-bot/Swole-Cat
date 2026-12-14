// Phase 04c.2b isolated IndexedDB operation journal. No network or core
// integration. Durable records are owner scoped; one selected workspace
// per installation. All writes serialize in a single readwrite transaction.
import {validatePlanSlot} from './measurement.mjs';
import {validateCommand} from './command-contract.mjs';
const clone=structuredClone;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const exact=(o,ks)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const valid=t=>exact(t,['ownerId','generation'])&&id(t.ownerId)&&id(t.generation);
const stable=x=>JSON.stringify(x,(_,v)=>v&&Object.getPrototypeOf(v)===Object.prototype?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const fail=m=>{throw Error(m)};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const hostIntent=p=>p.kind==='promote'||(p.kind==='prestart'&&p.role==='host');
function request(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
export async function openConnectedJournal({indexedDB,name='swolecat-connected-proof-v1',getIdentity,workspace=null}){
 if(!indexedDB||typeof getIdentity!=='function')fail('Storage and identity required');
 const scope=workspace===null?null:clone(workspace);
 const validScope=x=>exact(x,['ownerId','deviceId','lineageId'])&&Object.values(x).every(id);
 if(scope!==null&&!validScope(scope))fail('Invalid workspace lineage');
 const opening=indexedDB.open(name,1);
 opening.onupgradeneeded=()=>opening.result.createObjectStore('journal');
 const db=await request(opening);
 db.onversionchange=()=>db.close();
 const guard=t=>{if(!valid(t)||!same(t,getIdentity())||scope&&scope.ownerId!==t.ownerId)fail('Stale owner context')};
 // All reads and writes use the same transaction scope. Selection changes
 // fence other connections, including A/B/A. No await external work inside.
 async function transact(t,fn,{bind=false,expectedSelection=null}={}){
  t=clone(t);guard(t);
  const tx=db.transaction('journal','readwrite');
  const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Journal transaction aborted'));tx.onerror=()=>{}});
  // Attach rejection handler immediately even if request itself fails first.
  done.catch(()=>{});
  const store=tx.objectStore('journal');
  let result;
  try{
   const selected=await request(store.get('selection'));guard(t);
   if(!bind&&!same(t,selected))fail('Workspace selection changed');
   const key='owner:'+t.ownerId;
   const row=await request(store.get(key))||{ownerId:t.ownerId,revision:0,operations:[]};
   guard(t);
   if(row.ownerId!==t.ownerId||!Array.isArray(row.operations)||!Number.isSafeInteger(row.revision)||row.revision<0||row.revision>=Number.MAX_SAFE_INTEGER)fail('Invalid journal');
   const priorScope=row.workspace??null;
   if(priorScope!==null&&(!validScope(priorScope)||priorScope.ownerId!==t.ownerId))fail('Invalid journal workspace lineage');
   if(!scope&&priorScope)fail('Verified workspace lineage required');
   if(scope&&stable(priorScope)!==stable(scope)){
    if(!bind)fail('Journal workspace lineage changed');
    // Never adopt unresolved operations from a replaced workspace, even
    // for the same authenticated owner. Preserve all old evidence.
    if(row.prestartInvite||row.prestartCancelRequested||row.operations.some(e=>e.status!=='closed'))fail('Previous workspace has unresolved shared operations');
   }
   if(bind){
    if(!same(t,selected)&&!(selected==null&&expectedSelection===null)&&!same(selected,expectedSelection))fail('Workspace binding conflict');
    // Explicit user/account lifecycle bind. Never automatic on retry.
    if(scope&&stable(priorScope)!==stable(scope)){
     row.workspace=clone(scope);row.revision++;guard(t);await request(store.put(row,key));
    }
    await request(store.put(t,'selection'));result=clone(row);
   }else{
    const before=stable(row);result=fn(row);
    if(stable(row)!==before){row.revision++;guard(t);await request(store.put(row,key))}
   }
   guard(t);
  }catch(e){try{tx.abort()}catch{}await done.catch(()=>{});throw e}
  await done;guard(t);return clone(result);
 }
 function operation(row,op){if(!id(op))fail('Invalid operation');const p=row.operations.find(x=>x.operationId===op);if(!p)fail('Unknown operation');return p}
 function validateIntent(p){
  if(!p||!id(p.operationId))fail('Invalid intent');
  if(p.kind==='promote'){
   if(!exact(p,['kind','operationId','workoutId','structureRevision','peerId','slots'])||!id(p.workoutId)||!id(p.peerId)||!Number.isSafeInteger(p.structureRevision)||p.structureRevision<0||!Array.isArray(p.slots)||p.slots.length<1||p.slots.length>80)fail('Invalid promotion intent');
   p.slots.forEach(validatePlanSlot);
   if(new Set(p.slots.map(x=>x.slotId)).size!==p.slots.length)fail('Duplicate slot');
  }else if(p.kind==='join'){
   if(!exact(p,['kind','operationId','lobbyId','revision'])||!id(p.lobbyId)||!Number.isSafeInteger(p.revision)||p.revision<1)fail('Invalid join intent');
  }else if(p.kind==='prestart'){
   if(!exact(p,['kind','operationId','lobbyId','role'])||!id(p.lobbyId)||p.operationId!==p.lobbyId||!['host','participant'].includes(p.role))fail('Invalid prestart intent');
  }else fail('Invalid intent kind');
  return clone(p);
 }
 return Object.freeze({
  bind:(t,expectedSelection=null)=>transact(t,()=>{}, {bind:true,expectedSelection:clone(expectedSelection)}),
  // Selection only, never another owner's journal. Used for explicit
  // reviewed workspace activation under the common exclusive writer.
  async selected(t){
   guard(t);const tx=db.transaction('journal','readonly');
   const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Journal selection aborted'));tx.onerror=()=>{}});
   done.catch(()=>{});
   const value=await request(tx.objectStore('journal').get('selection'));
   await done;guard(t);
   if(value!=null&&!valid(value))fail('Invalid workspace selection');
   return value==null?null:clone(value);
  },
  inspect:t=>transact(t,r=>r),
  // Store the exact prestart create intent independently of a started
  // membership. A missing lobby is NOT evidence that creation failed.
  reservePrestartInvite(t,raw){
   const p=clone(raw);
   if(!exact(p,['peerId','operationId','slots'])||!uuid(p.peerId)||!uuid(p.operationId)||!Array.isArray(p.slots)||p.slots.length<1||p.slots.length>80)fail('Invalid prestart invitation');
   p.slots.forEach(s=>{validatePlanSlot(s);if(!id(s.slotId)||!id(s.exerciseId))fail('Invalid plan identity')});
   if(new Set(p.slots.map(s=>s.slotId)).size!==p.slots.length)fail('Duplicate slot');
   return transact(t,row=>{
    if(row.prestartInvite){if(row.prestartCancelRequested||stable(row.prestartInvite)!==stable(p))fail('Reconcile existing invitation first');return row.prestartInvite}
    if(row.operations.some(e=>e.status!=='closed'))fail('Reconcile existing operation first');
    row.prestartInvite=p;return p;
   });
  },
  confirmPrestartInvite(t,intent,proof){
   const p=clone(intent),l=clone(proof);
   return transact(t,row=>{
    if(row.prestartCancelRequested||!row.prestartInvite||stable(row.prestartInvite)!==stable(p)||!uuid(l?.lobbyId)||l.direction!=='outgoing'||l.peer?.publicId!==p.peerId||!['pending','accepted','started'].includes(l.status)||!Number.isSafeInteger(l.revision)||l.revision<1)fail('Prestart invitation proof mismatch');
    delete row.prestartInvite;return l;
   });
  },
  reservePrestartCancel(t,op){
   return transact(t,row=>{
    if(!uuid(op)||row.prestartInvite?.operationId!==op)fail('No matching pending invitation');
    row.prestartCancelRequested=true;return row.prestartInvite;
   });
  },
  confirmPrestartCancelled(t,op,raw){
   const p=clone(raw);
   return transact(t,row=>{
    if(!row.prestartCancelRequested||row.prestartInvite?.operationId!==op||!exact(p,['ownerId','operationId','terminal'])||p.ownerId!==t.ownerId||p.operationId!==op||p.terminal!==true)fail('Prestart cancellation evidence required');
    delete row.prestartInvite;delete row.prestartCancelRequested;return {status:'cancelled'};
   });
  },
  // A definitive refusal of cancellation does not prove the create absent.
  // Allow exact create reconciliation again, but retain its original intent.
  rejectPrestartCancel(t,op){
   return transact(t,row=>{
    if(!row.prestartCancelRequested||row.prestartInvite?.operationId!==op)fail('Prestart cancellation reservation changed');
    delete row.prestartCancelRequested;return row.prestartInvite;
   });
  },
  async prepare(t,input){
   const p=validateIntent(input);
   if(p.kind==='prestart')fail('Prestart requires confirmed membership');
   return transact(t,row=>{
    if(row.prestartInvite)fail('Reconcile existing prestart invitation first');
    const prior=row.operations.find(x=>x.operationId===p.operationId);
    if(prior){if(stable(prior.intent)!==stable(p))fail('Operation ID reused');return prior}
    if(row.operations.some(x=>!['closed'].includes(x.status)))fail('Reconcile existing operation first');
    if(row.operations.length>=1000)fail('Journal retention limit');
    const entry={operationId:p.operationId,intent:p,status:'prepared',receipt:null,localWorkoutId:null};row.operations.push(entry);return entry;
   });
  },
  // Prestart membership already exists server-side. Persist the verified
  // receipt and intent together, before attempting a new local workout.
  async preparePrestart(t,input,raw){
   const p=validateIntent(input),receipt=clone(raw);
   if(p.kind!=='prestart'||!exact(receipt,['ownerId','operationId','sessionId','participantId','remoteWorkoutId'])||receipt.ownerId!==t.ownerId||receipt.operationId!==p.operationId||receipt.sessionId!==p.lobbyId||!id(receipt.participantId)||!id(receipt.remoteWorkoutId))fail('Invalid prestart membership');
   return transact(t,row=>{
    if(row.prestartInvite)fail('Reconcile existing prestart invitation first');
    const prior=row.operations.find(e=>e.operationId===p.operationId);
    if(prior){if(stable(prior.intent)!==stable(p)||stable(prior.receipt)!==stable(receipt))fail('Conflicting prestart membership');return prior}
    if(row.operations.some(e=>e.status!=='closed'))fail('Reconcile existing operation first');
    if(row.operations.some(e=>e.receipt?.sessionId===receipt.sessionId||e.receipt?.remoteWorkoutId===receipt.remoteWorkoutId))fail('Membership already journaled');
    if(row.operations.length>=1000)fail('Journal retention limit');
    const entry={operationId:p.operationId,intent:p,status:'received',receipt,localWorkoutId:null};row.operations.push(entry);return entry;
   });
  },
  // Mark BEFORE network request. On lost response retry exact intent only.
  markSending:(t,op)=>transact(t,row=>{const p=operation(row,op);if(p.joinCancelRequested||p.cancelRequested||p.departureRequested||!['prepared','sending'].includes(p.status))fail('Operation not sendable');p.status='sending';return p.intent}),
  async recordReceipt(t,op,raw){
   const receipt=clone(raw);
   if(!exact(receipt,['ownerId','operationId','sessionId','participantId','remoteWorkoutId'])||receipt.ownerId!==t.ownerId||receipt.operationId!==op||!['sessionId','participantId','remoteWorkoutId'].every(k=>id(receipt[k])))fail('Invalid receipt');
   return transact(t,row=>{
    const p=operation(row,op);
    if(p.joinCancelRequested)fail('Join release pending');
    if(p.intent.kind==='join'&&p.intent.lobbyId!==receipt.sessionId)fail('Wrong session');
    if(p.receipt&&stable(p.receipt)!==stable(receipt))fail('Conflicting receipt');
    if(!['sending','received','cleanup'].includes(p.status))fail('Unexpected receipt');
    p.receipt=receipt;if(p.status!=='cleanup')p.status='received';return p;
   });
  },
  // Reserve exactly one local commit attempt. If interrupted, recovery must
  // inspect durable core evidence; never automatically launch a second time.
  beginLocalCommit:(t,op)=>transact(t,row=>{
   const p=operation(row,op);if(p.cancelRequested||p.departureRequested||p.status!=='received'||!p.receipt)fail('Local commit not available');
   p.status='committing';return p;
  }),
  // This records confirmation of a separately committed core association.
  // Caller must verify actual durable core evidence, never infer from receipt.
  async confirmLocal(t,op,evidence){
   const e=clone(evidence);
   if(!exact(e,['ownerId','operationId','sessionId','remoteWorkoutId','localWorkoutId'])||e.ownerId!==t.ownerId||e.operationId!==op||!id(e.localWorkoutId))fail('Invalid local evidence');
   return transact(t,row=>{
    const p=operation(row,op);
    if(p.cancelRequested||p.departureRequested||!['received','committing','attached'].includes(p.status)||!p.receipt||e.sessionId!==p.receipt.sessionId||e.remoteWorkoutId!==p.receipt.remoteWorkoutId||(p.intent.kind==='promote'&&e.localWorkoutId!==p.intent.workoutId)||(p.localWorkoutId&&p.localWorkoutId!==e.localWorkoutId))fail('Local association mismatch');
    p.localWorkoutId=e.localWorkoutId;p.status='attached';return p;
   });
  },
  // Permission commands are scoped to an attached original host membership.
  // An uncertain permission edit never blocks personal completion or exit;
  // after a terminal reservation it is retained for audit, not replayed.
  reservePermission:(t,op,command)=>{
   const c=clone(command);
   return transact(t,row=>{
    const p=operation(row,op);
    if(p.status!=='attached'||!hostIntent(p.intent)||p.cancelRequested||p.departureRequested||!p.localWorkoutId||!p.receipt||!exact(c,['version','sessionId','operationId','expectedRevision','type','payload'])||c.version!==1||!['grant_editor','revoke_editor'].includes(c.type)||c.sessionId!==p.receipt.sessionId||!uuid(c.operationId)||!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<1||c.expectedRevision>=Number.MAX_SAFE_INTEGER-1||!exact(c.payload,['participantId'])||!uuid(c.payload.participantId)||c.payload.participantId===p.receipt.participantId)fail('Invalid permission reservation');
    if(p.structureCommand)fail('Recover existing shared edit first');
    if(p.permissionCommand&&stable(p.permissionCommand)!==stable(c))fail('Permission command already reserved');
    p.permissionCommand=c;return p;
   });
  },
  confirmPermission:(t,op,command,receipt)=>transact(t,row=>{
   const p=operation(row,op),c=p.permissionCommand;
   if(p.status!=='attached'||p.cancelRequested||p.departureRequested||!c||stable(c)!==stable(command)||!exact(receipt,['operationId','acceptedRevision','planRevision','resultCode'])||receipt.operationId!==c.operationId||receipt.acceptedRevision!==c.expectedRevision+1||!Number.isSafeInteger(receipt.planRevision)||receipt.planRevision<0||receipt.planRevision>=receipt.acceptedRevision||receipt.resultCode!=='accepted')fail('Permission receipt mismatch');
   delete p.permissionCommand;return p;
  }),
  rejectStalePermission:(t,op,command)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.status!=='attached'||p.cancelRequested||p.departureRequested||!p.permissionCommand||stable(p.permissionCommand)!==stable(command))fail('Permission reservation changed');
   delete p.permissionCommand;return p;
  }),
  // Durable outgoing shared structure commands. Role authorization belongs
  // to fresh authenticated reads and server transaction, not journal claims.
  // A pending structure or permission edit blocks a second shared edit,
  // but never blocks ordinary local save, completion, cancellation or exit.
  reserveStructure:(t,op,command)=>{
   const c=clone(command);
   validateCommand(c);
   return transact(t,row=>{
    const p=operation(row,op);
    if(p.status!=='attached'||p.cancelRequested||p.departureRequested||p.joinCancelRequested||!p.localWorkoutId||!p.receipt||!['replace_slot','reorder_slots','change_targets'].includes(c.type)||c.sessionId!==p.receipt.sessionId||!uuid(c.operationId)||c.expectedRevision<1||c.expectedRevision>=Number.MAX_SAFE_INTEGER-1)fail('Invalid shared edit reservation');
    if(p.permissionCommand)fail('Recover existing permission command first');
    if(p.structureCommand&&stable(p.structureCommand)!==stable(c))fail('Shared edit already reserved');
    p.structureCommand=c;return p;
   });
  },
  confirmStructure:(t,op,command,receipt)=>transact(t,row=>{
   const p=operation(row,op),c=p.structureCommand;
   if(p.status!=='attached'||p.cancelRequested||p.departureRequested||p.joinCancelRequested||!c||stable(c)!==stable(command)||!exact(receipt,['operationId','acceptedRevision','planRevision','resultCode'])||receipt.operationId!==c.operationId||receipt.acceptedRevision!==c.expectedRevision+1||!Number.isSafeInteger(receipt.planRevision)||receipt.planRevision<1||receipt.planRevision>=receipt.acceptedRevision||receipt.resultCode!=='accepted')fail('Shared edit receipt mismatch');
   delete p.structureCommand;return p;
  }),
  rejectStaleStructure:(t,op,command)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.status!=='attached'||p.cancelRequested||p.departureRequested||p.joinCancelRequested||!p.structureCommand||stable(p.structureCommand)!==stable(command))fail('Shared edit reservation changed');
   delete p.structureCommand;return p;
  }),
  // Completion is separate from promotion/join. Persist exact finish
  // command before sending; only authenticated terminal evidence closes it.
  async reserveFinish(t,op,command){
   const c=clone(command);
   return transact(t,row=>{
    const p=operation(row,op);
    if(p.cancelRequested||p.departureRequested||!['attached','finishing'].includes(p.status)||!p.receipt||!p.localWorkoutId||!exact(c,['version','sessionId','operationId','expectedRevision','type','payload'])||c.version!==1||c.type!=='finish_self'||c.sessionId!==p.receipt.sessionId||!id(c.operationId)||!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<0||c.expectedRevision>=Number.MAX_SAFE_INTEGER||!exact(c.payload,['workoutId'])||c.payload.workoutId!==p.receipt.remoteWorkoutId)fail('Invalid finish reservation');
    if(p.finishCommand&&stable(p.finishCommand)!==stable(c))fail('Finish command already reserved');
    p.finishCommand=c;p.status='finishing';return p;
   });
  },
  // Only a definitive stale-revision rejection of the exact command
  // permits a future explicit attempt at a new revision.
  rejectStaleFinish:(t,op,command)=>transact(t,row=>{
   const p=operation(row,op);if(p.departureRequested||p.cancelRequested||p.status!=='finishing'||stable(p.finishCommand)!==stable(command))fail('Finish reservation changed');
   delete p.finishCommand;p.status='attached';return p;
  }),
  confirmFinished:(t,op,evidence)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.cancelRequested||p.departureRequested||!['attached','finishing','closed'].includes(p.status)||!p.receipt||!p.localWorkoutId||!exact(evidence,['ownerId','sessionId','participantId','remoteWorkoutId','status'])||evidence.ownerId!==t.ownerId||evidence.sessionId!==p.receipt.sessionId||evidence.participantId!==p.receipt.participantId||evidence.remoteWorkoutId!==p.receipt.remoteWorkoutId||evidence.status!=='finished')fail('Invalid finish evidence');
   p.status='closed';return p;
  }),
  // No receipt exists yet; exact join cancellation permanently fences
  // the original operation. If a receipt wins first, use departure instead.
  reserveJoinCancel:(t,op)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.intent.kind!=='join'||p.receipt||p.localWorkoutId||!['prepared','sending'].includes(p.status))fail('Join release unavailable');
   p.joinCancelRequested=true;return p;
  }),
  confirmJoinCancelled:(t,op,evidence)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.intent.kind!=='join'||!p.joinCancelRequested||p.receipt||p.localWorkoutId||!exact(evidence,['ownerId','operationId','sessionId','terminal'])||evidence.ownerId!==t.ownerId||evidence.operationId!==op||evidence.sessionId!==p.intent.lobbyId||evidence.terminal!==true)fail('Join release evidence required');
   p.joinCancelProof=clone(evidence);p.status='closed';return p;
  }),
  // A self departure is monotonic for the immutable receipt membership.
  // Reserve before sending; only a confirmed own terminal proof permits
  // local detach. Keep an uncertain finish command for audit, not replay.
  reserveDeparture:(t,op)=>transact(t,row=>{
   const p=operation(row,op);
   const closedHost=p.status==='closed'&&hostIntent(p.intent)&&p.localWorkoutId&&p.sessionClosed!==true&&!p.departureCompleted&&!p.cancelConfirmed;
   if(p.cancelRequested||(!closedHost&&!['received','committing','attached','finishing'].includes(p.status))||!p.receipt||(['attached','finishing'].includes(p.status)&&!p.localWorkoutId))fail('Departure unavailable');
   // A confirmed personal completion remains closed while relinquishing
   // host authority. Do not reopen it or disturb a newer active journal.
   if(closedHost)p.departureFromClosed=true;
   p.departureRequested=true;return p;
  }),
  confirmDeparture:(t,op,evidence)=>transact(t,row=>{
   const p=operation(row,op),r=p.receipt;
   if(!p.departureRequested||!r||!exact(evidence,['ownerId','sessionId','participantId','remoteWorkoutId','status'])||evidence.ownerId!==t.ownerId||evidence.sessionId!==r.sessionId||evidence.participantId!==r.participantId||evidence.remoteWorkoutId!==r.remoteWorkoutId||!['removed','finished'].includes(evidence.status))fail('Departure evidence required');
   if(p.departureProof&&stable(p.departureProof)!==stable(evidence))fail('Conflicting departure evidence');
   p.departureProof=clone(evidence);return p;
  }),
  completeDeparture:(t,op)=>transact(t,row=>{
   const p=operation(row,op);
   if(!p.departureRequested||!p.departureProof)fail('Confirmed departure required');
   p.status='closed';p.departureCompleted=true;return p;
  }),
  // Session-wide closure is independent of the owner's finished journal.
  // Retain the exact command without reopening or overwriting personal history.
  reserveClose:(t,op,command)=>{
   const c=clone(command);
   return transact(t,row=>{
    const p=operation(row,op);
    if(p.departureRequested||p.status!=='closed'||!hostIntent(p.intent)||!p.receipt||!p.localWorkoutId||p.sessionClosed===true||!exact(c,['version','sessionId','operationId','expectedRevision','type','payload'])||c.version!==1||c.type!=='close'||c.sessionId!==p.receipt.sessionId||!id(c.operationId)||!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<0||c.expectedRevision>=Number.MAX_SAFE_INTEGER||!exact(c.payload,[]))fail('Invalid close reservation');
    if(p.closeCommand&&stable(p.closeCommand)!==stable(c))fail('Close command already reserved');
    p.closeCommand=c;return p;
   });
  },
  rejectStaleClose:(t,op,command)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.departureRequested||p.status!=='closed'||p.sessionClosed===true||!p.closeCommand||stable(p.closeCommand)!==stable(command))fail('Close reservation changed');
   delete p.closeCommand;return p;
  }),
  confirmSessionClosed:(t,op,evidence)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.departureRequested||p.status!=='closed'||!hostIntent(p.intent)||!p.receipt||!p.localWorkoutId||!exact(evidence,['ownerId','sessionId','participantId','remoteWorkoutId','status'])||evidence.ownerId!==t.ownerId||evidence.sessionId!==p.receipt.sessionId||evidence.participantId!==p.receipt.participantId||evidence.remoteWorkoutId!==p.receipt.remoteWorkoutId||evidence.status!=='closed')fail('Invalid session close evidence');
   p.sessionClosed=true;return p;
  }),
  // Reserve cancellation without marking the association detached. The
  // server may reject cancellation if a guest joined concurrently.
  reservePromotionCancel:(t,op)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.departureRequested||p.intent.kind!=='promote'||!['prepared','sending','received','committing','attached'].includes(p.status))fail('Promotion cancellation unavailable');
   p.cancelRequested=true;return p;
  }),
  confirmPromotionCancelled:(t,op,evidence)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.intent.kind!=='promote'||p.cancelRequested!==true||!exact(evidence,['ownerId','operationId','terminal'])||evidence.ownerId!==t.ownerId||evidence.operationId!==op||evidence.terminal!==true)fail('Cancellation evidence required');
   p.cancelConfirmed=true;return p;
  }),
  rejectPromotionCancel:(t,op)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.cancelRequested!==true||p.cancelConfirmed===true)fail('Cancellation reservation changed');
   delete p.cancelRequested;return p;
  }),
  completePromotionCancel:(t,op)=>transact(t,row=>{
   const p=operation(row,op);
   if(p.intent.kind!=='promote'||p.cancelRequested!==true||p.cancelConfirmed!==true)fail('Confirmed cancellation required');
   p.status='closed';return p;
  }),
  cancel:(t,op)=>transact(t,row=>{const p=operation(row,op);if(p.status==='closed')return p;if(p.joinCancelRequested||p.cancelRequested||p.departureRequested||p.status==='finishing')fail('Resolve pending lifecycle operation first');p.status='cleanup';return p}),
  // Terminal evidence must come from trusted authenticated transport and
  // prevent delayed create/join. Missing snapshot is not terminal evidence.
  async confirmTerminal(t,op,evidence){
   const e=clone(evidence);
   if(!exact(e,['ownerId','operationId','terminal'])||e.ownerId!==t.ownerId||e.operationId!==op||e.terminal!==true)fail('Terminal evidence required');
   return transact(t,row=>{const p=operation(row,op);if(!['cleanup','closed'].includes(p.status))fail('Cleanup not requested');p.status='closed';return p});
  },
  close:()=>db.close()
 });
}
