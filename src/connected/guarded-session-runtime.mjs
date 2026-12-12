// Guarded development runtime binding. No boot registration or automatic
// journal adoption. Core adapter supplied only by the guarded developer shell.
import {openConnectedJournal} from './durable-journal.mjs';
import {createAuthenticatedWorkoutLifecycle} from './authenticated-workout-lifecycle.mjs';
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const sameScope=(a,b)=>!!a&&!!b&&['ownerId','deviceId','lineageId'].every(k=>a[k]===b[k]);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
export function createGuardedSessionRuntime({profile,readWorkspaceLineage,assertWriter,isEnabled=()=>false,indexedDB,environmentId,providerUrl,publishableKey,core,getWorkoutId,hasActiveWorkout,fetchImpl,now,makeOperationId}){
 if(!profile?.getIdentity||!profile?.flow||!profile?.readSession||typeof assertWriter!=='function'||typeof readWorkspaceLineage!=='function'||!indexedDB||!core||typeof getWorkoutId!=='function'||typeof hasActiveWorkout!=='function'||!/^[A-Za-z0-9_:-]{1,80}$/.test(environmentId))throw Error('Guarded session adapters required');
 let closed=false,busy=false,bound=null,boundScope=null,journal=null,flow=null,epoch=0;
 function scope(){try{const s=readWorkspaceLineage();return s&&['ownerId','deviceId','lineageId'].every(k=>id(s[k]))?{ownerId:s.ownerId,deviceId:s.deviceId,lineageId:s.lineageId}:null}catch{return null}}
 function identity(){
  try{
   assertWriter();if(closed||isEnabled()!==true)return null;
   const t=profile.getIdentity(),p=profile.flow.getState();
   if(!t||scope()?.ownerId!==t.ownerId||p.busy||p.phase!=='profile'||p.eligible!==true||p.profile?.optedIn!==true)return null;
   return {...t,generation:t.generation+':session:'+epoch};
  }catch{return null}
 }
 function invalidate(){epoch++;bound=null;boundScope=null;flow=null;if(journal){journal.close();journal=null}}
 function current(){const t=identity();if(!same(bound,t)||!sameScope(boundScope,scope())){if(bound)invalidate();return null}return t}
 async function activate(){
  if(closed||busy)return false;
  busy=true;let candidate=null;const ticket=epoch;
  try{
   // Explicit activation must refresh server profile authority first.
   const before=profile.getIdentity(),beforeScope=scope();
   if(!before||beforeScope?.ownerId!==before.ownerId||isEnabled()!==true)return false;
   assertWriter();
   if(!await profile.flow.refresh()||ticket!==epoch||!same(before,profile.getIdentity())||!sameScope(beforeScope,scope()))return false;
   const t=identity();if(!t)return false;
   if(same(bound,t)&&sameScope(boundScope,beforeScope)&&flow)return true;
   if(bound)invalidate();
   const captured=identity();if(!captured)return false;
   const scopedIdentity=()=>sameScope(beforeScope,scope())?identity():null;
   const guard=t=>{if(!same(t,scopedIdentity()))throw Error('Session workspace changed')};
   candidate=await openConnectedJournal({indexedDB,name:'swolecat-connected-session-'+environmentId,getIdentity:scopedIdentity,workspace:beforeScope});
   guard(captured);
   const previous=await candidate.selected(captured);guard(captured);
   await candidate.bind(captured,previous);guard(captured);
   const next=createAuthenticatedWorkoutLifecycle({getIdentity:scopedIdentity,canUse:()=>same(bound,scopedIdentity())&&sameScope(boundScope,beforeScope),assertWriter,journal:candidate,core,getWorkoutId,hasActiveWorkout,providerUrl,publishableKey,fetchImpl,now,makeOperationId,
    async readSession(ctx){
     guard(ctx);const base=profile.getIdentity();if(!base||base.ownerId!==ctx.ownerId)throw Error('Session workspace changed');
     const s=await profile.readSession(base);guard(ctx);return s;
    }});
   journal=candidate;candidate=null;bound=captured;boundScope=beforeScope;flow=next;return true;
  }catch{return false}
  finally{candidate?.close();busy=false}
 }
 return Object.freeze({
  activate,getIdentity:current,getLifecycle(){return current()?flow:null},available:()=>!!current(),
  invalidate,flagChanged(){if(!identity()||!same(bound,identity())||!sameScope(boundScope,scope()))invalidate()},
  close(){if(closed)return;closed=true;invalidate()}
 });
}
