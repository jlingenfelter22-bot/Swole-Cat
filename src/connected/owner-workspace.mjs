// Phase 00.2d isolated owner-bound workspace protocol. Not an auth service,
// production storage adapter or actual network sender. All mutators require an
// atomic compare-and-swap over the WHOLE owner namespace and selection pointer.
import {validateCompletedSet,summarizeCompletedSets,selectSharedMetrics} from './measurement.mjs';
const copy=structuredClone;
const id=x=>{if(typeof x!=='string'||!x.trim()||x.length>180)throw Error('Invalid identifier');return x};
const revision=x=>{if(!Number.isSafeInteger(x)||x<0||x===Number.MAX_SAFE_INTEGER)throw Error('Invalid revision');return x};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const empty=ownerId=>({ownerId,active:null,finished:[],associations:[],outbox:[]});
const locate=(list,key,value)=>list.find(row=>row[key]===value);
const requireFound=(row,label)=>{if(!row)throw Error('Missing '+label);return row};
const roles=['host','editor','participant'];
const statuses=['active','finished','removed','left'];
export function initialConnectedWorkspace(){
 return {format:'swole-cat-connected-workspace-draft',version:1,revision:0,epoch:0,selection:null,owners:[]};
}
// getSelection() is supplied by a TRUSTED local identity adapter. It returns
// an owner + opaque local generation (not a JWT or credential). Generation
// must change on real identity transitions, including A/B/A. Offline expiry
// alone must not change the selected local owner or prevent private logging.
// A separate authenticated transport is needed before remote publication.
export function createConnectedWorkspace(store,{getSelection}={}){
 if(typeof store?.read!=='function'||typeof store?.compareAndSwap!=='function'||typeof getSelection!=='function')throw Error('Atomic store and trusted identity adapter required');
 function selection(){
  const s=getSelection();
  if(s===null)return null;
  return {ownerId:id(s?.ownerId),generation:id(s?.generation)};
 }
 async function read(){
  const row=await store.read();
  if(row?.format!=='swole-cat-connected-workspace-draft'||row.version!==1||!Array.isArray(row.owners))throw Error('Invalid workspace store');
  revision(row.revision);revision(row.epoch);
  if(new Set(row.owners.map(o=>id(o.ownerId))).size!==row.owners.length)throw Error('Duplicate workspace owner');
  return row;
 }
 function token(row){return row.selection?{...row.selection,epoch:row.epoch}:null}
 function guard(row,t){
  if(!t||!equal(token(row),t)||!equal(selection(),row.selection))throw Error('Stale or foreign owner context');
  return requireFound(locate(row.owners,'ownerId',t.ownerId),'owner workspace');
 }
 async function write(row,next,expectedSelection){
  if(!equal(selection(),expectedSelection))throw Error('Identity changed before storage commit');
  next.revision=revision(row.revision)+1;
  if(!await store.compareAndSwap(row.revision,next))throw Error('Workspace changed concurrently; reopen and retry');
  if(!equal(selection(),expectedSelection))throw Error('Identity changed after storage commit; reopen correct workspace');
 }
 async function mutate(t,fn){
  const row=await read(),next=copy(row),w=guard(next,t);
  const result=fn(w);
  await write(row,next,row.selection);
  return copy(result);
 }
 async function inspect(t){
  const row=await read(),w=guard(row,t);
  return {token:copy(t),workspace:copy(w)};
 }
 function association(w,workoutId){return requireFound(locate(w.associations,'workoutId',id(workoutId)),'workout association')}
 function authorityMatches(a,proof,ownerId){
  if(!proof||proof.ownerId!==ownerId||proof.sessionId!==a.sessionId||proof.participantId!==a.participantId||!roles.includes(proof.role)||!statuses.includes(proof.status))throw Error('Mismatched membership evidence');
  revision(proof.revision);
  if(proof.revision<a.authorityRevision)throw Error('Stale membership evidence');
  if(a.revoked&& !['removed','left'].includes(proof.status))throw Error('Membership revoked; new association required');
  if(proof.revision===a.authorityRevision&&(proof.role!==a.role||proof.status!==a.status))throw Error('Contradictory membership evidence');
 }
 function cancelOutbox(w,a){
  for(const item of w.outbox)if(item.workoutId===a.workoutId&&item.status==='pending')item.status='cancelled';
 }
 function applyAuthority(w,a,proof){
  authorityMatches(a,proof,w.ownerId);
  a.authorityRevision=proof.revision;a.role=proof.role;a.status=proof.status;
  if(['removed','left'].includes(proof.status)){
   a.revoked=true;a.shareEnabled=false;a.allowed=[];
   cancelOutbox(w,a);
  }
 }
 return Object.freeze({
  // Rebind only to the trusted adapter's current selection. Existing drafts
  // stay in their owner's namespace if auth changes unexpectedly.
  async bind(){
   const row=await read(),s=selection();
   if(equal(row.selection,s))return token(row);
   const next=copy(row);
   next.selection=s;next.epoch=revision(row.epoch)+1;
   if(s&&!locate(next.owners,'ownerId',s.ownerId))next.owners.push(empty(s.ownerId));
   await write(row,next,s);
   return token(next);
  },
  inspect,
  async prepareExit(t){
   const {workspace:w}=await inspect(t);
   if(w.active)throw Error('Finish your active workout before switching accounts');
   // Non-destructive check only. Real exit needs a transaction/fence shared
   // with existing core writers and verified backup/sync; no provider action.
   return {ownerId:t.ownerId,pending:w.outbox.filter(x=>x.status==='pending').length};
  },
  async begin(t,{workoutId,proof,shareEnabled=false,allowed=[]}){
   id(workoutId);
   return mutate(t,w=>{
    if(w.active)throw Error('Active workout must be retained; cannot join another');
    if(locate(w.finished,'workoutId',workoutId)||locate(w.associations,'workoutId',workoutId))throw Error('Workout identity already used');
    if(!proof||proof.ownerId!==w.ownerId||proof.status!=='active'||!roles.includes(proof.role))throw Error('Authorized active membership required');
    id(proof.sessionId);id(proof.participantId);revision(proof.revision);
    if(w.associations.some(x=>x.sessionId===proof.sessionId&&x.participantId===proof.participantId))throw Error('Membership already used');
    if(typeof shareEnabled!=='boolean'||(!shareEnabled&&allowed.length))throw Error('Explicit sharing consent required');
    selectSharedMetrics(summarizeCompletedSets([]),allowed);
    const a={workoutId,sessionId:proof.sessionId,participantId:proof.participantId,authorityRevision:proof.revision,role:proof.role,status:proof.status,revoked:false,shareEnabled,allowed:[...allowed]};
    w.associations.push(a);w.active={workoutId,sets:[],detached:false};
    return w.active;
   });
  },
  async logSet(t,workoutId,set){
   const checked=copy(validateCompletedSet(set));
   return mutate(t,w=>{
    if(w.active?.workoutId!==workoutId)throw Error('No matching active personal workout');
    const prior=locate(w.active.sets,'setId',checked.setId);
    if(prior){if(!equal(prior,checked))throw Error('Set identity already used');return prior}
    w.active.sets.push(checked);
    // Validate count and arithmetic bounds before persist.
    summarizeCompletedSets(w.active.sets);
    return checked;
   });
  },
  async refreshAuthority(t,workoutId,proof){
   return mutate(t,w=>{
    const a=association(w,workoutId);
    applyAuthority(w,a,proof);
    if(a.revoked&&w.active?.workoutId===workoutId)w.active.detached=true;
    return {role:a.role,status:a.status,revoked:a.revoked};
   });
  },
  async leave(t,workoutId){
   return mutate(t,w=>{
    const a=association(w,workoutId);
    a.revoked=true;a.shareEnabled=false;a.allowed=[];
    cancelOutbox(w,a);
    if(w.active?.workoutId===workoutId)w.active.detached=true;
    return true;
   });
  },
  async revokeSharing(t,workoutId){
   return mutate(t,w=>{
    const a=association(w,workoutId);
    a.shareEnabled=false;a.allowed=[];cancelOutbox(w,a);
    // Already delivered or in-flight copies need SERVER-side revocation;
    // this does not claim to retract data from another device.
    return true;
   });
  },
  async canEditSharedPlan(t,workoutId,proof){
   return mutate(t,w=>{
    const a=association(w,workoutId);
    applyAuthority(w,a,proof);
    if(a.revoked&&w.active?.workoutId===workoutId)w.active.detached=true;
    return !a.revoked&&w.active?.workoutId===workoutId&&!w.active.detached&&a.status==='active'&&['host','editor'].includes(a.role);
   });
  },
  async finish(t,workoutId){
   id(workoutId);
   return mutate(t,w=>{
    const prior=locate(w.finished,'workoutId',workoutId);
    if(prior)return prior; // durable identity, including lost local commit ack
    if(w.active?.workoutId!==workoutId)throw Error('No matching active workout');
    const a=association(w,workoutId),completed={workoutId,sets:copy(w.active.sets),detached:w.active.detached};
    w.finished.push(completed);w.active=null;
    if(a.shareEnabled&&!a.revoked&&!completed.detached){
     const metrics=selectSharedMetrics(summarizeCompletedSets(completed.sets),a.allowed);
     // Explicit consent to existence/count is separate from metric consent.
     // Stable operation identity scoped by actor + session + workout.
     w.outbox.push({ownerId:w.ownerId,sessionId:a.sessionId,participantId:a.participantId,workoutId,operationId:'finish:'+workoutId,metrics,status:'pending'});
    }
    return completed;
   });
  },
  async preparePublication(t,workoutId,proof){
   // proof must come from a fresh authenticated server read, not user input.
   // This is a local check; actual server must reauthorize AT commit.
   return mutate(t,w=>{
    const a=association(w,workoutId);
    applyAuthority(w,a,proof);
    const item=locate(w.outbox,'workoutId',workoutId);
    if(!a.shareEnabled||a.revoked||!['active','finished'].includes(a.status)||item?.status!=='pending')return null;
    requireFound(locate(w.finished,'workoutId',workoutId),'durable completion');
    const {status,...payload}=item;
    return {context:copy(t),payload:copy(payload)};
   });
  },
  async acknowledgePublication(t,receipt){
   // Trusted transport must verify server receipt authenticity and actor scope.
   return mutate(t,w=>{
    const item=requireFound(locate(w.outbox,'workoutId',id(receipt?.workoutId)),'publication');
    if(receipt.ownerId!==w.ownerId||receipt.sessionId!==item.sessionId||receipt.participantId!==item.participantId||receipt.operationId!==item.operationId||receipt.accepted!==true)throw Error('Mismatched publication receipt');
    if(item.status==='cancelled')throw Error('Publication was cancelled; reconcile server-side revocation');
    item.status='acknowledged';return true;
   });
  }
 });
}
