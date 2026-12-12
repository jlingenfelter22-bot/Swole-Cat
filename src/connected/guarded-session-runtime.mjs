// Guarded development runtime binding. No boot registration or automatic
// journal adoption. Core adapter supplied only by the guarded developer shell.
import {openConnectedJournal} from './durable-journal.mjs';
import {createAuthenticatedWorkoutLifecycle} from './authenticated-workout-lifecycle.mjs';
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
export function createGuardedSessionRuntime({profile,assertWriter,isEnabled=()=>false,indexedDB,environmentId,providerUrl,publishableKey,core,getWorkoutId,hasActiveWorkout,fetchImpl,now,makeOperationId}){
 if(!profile?.getIdentity||!profile?.flow||!profile?.readSession||typeof assertWriter!=='function'||!indexedDB||!core||typeof getWorkoutId!=='function'||typeof hasActiveWorkout!=='function'||!/^[A-Za-z0-9_:-]{1,80}$/.test(environmentId))throw Error('Guarded session adapters required');
 let closed=false,busy=false,bound=null,journal=null,flow=null,epoch=0;
 function identity(){
  try{
   assertWriter();if(closed||isEnabled()!==true)return null;
   const t=profile.getIdentity(),p=profile.flow.getState();
   if(!t||p.busy||p.phase!=='profile'||p.eligible!==true||p.profile?.optedIn!==true)return null;
   return {...t,generation:t.generation+':session:'+epoch};
  }catch{return null}
 }
 const guard=t=>{if(!same(t,identity()))throw Error('Session workspace changed')};
 function invalidate(){epoch++;bound=null;flow=null;if(journal){journal.close();journal=null}}
 function current(){const t=identity();if(!same(bound,t)){if(bound)invalidate();return null}return t}
 async function activate(){
  if(closed||busy)return false;
  busy=true;let candidate=null;const ticket=epoch;
  try{
   // Explicit activation must refresh server profile authority first.
   const before=profile.getIdentity();
   if(!before||isEnabled()!==true)return false;
   assertWriter();
   if(!await profile.flow.refresh()||ticket!==epoch||!same(before,profile.getIdentity()))return false;
   const t=identity();if(!t)return false;
   if(same(bound,t)&&flow)return true;
   if(bound)invalidate();
   const captured=identity();if(!captured)return false;
   candidate=await openConnectedJournal({indexedDB,name:'swolecat-connected-session-'+environmentId,getIdentity:identity});
   guard(captured);
   const previous=await candidate.selected(captured);guard(captured);
   await candidate.bind(captured,previous);guard(captured);
   const next=createAuthenticatedWorkoutLifecycle({getIdentity:identity,canUse:()=>same(bound,identity()),assertWriter,journal:candidate,core,getWorkoutId,hasActiveWorkout,providerUrl,publishableKey,fetchImpl,now,makeOperationId,
    async readSession(ctx){
     guard(ctx);const base=profile.getIdentity();if(!base||base.ownerId!==ctx.ownerId)throw Error('Session workspace changed');
     const s=await profile.readSession(base);guard(ctx);return s;
    }});
   journal=candidate;candidate=null;bound=captured;flow=next;return true;
  }catch{return false}
  finally{candidate?.close();busy=false}
 }
 return Object.freeze({
  activate,getIdentity:current,getLifecycle(){return current()?flow:null},available:()=>!!current(),
  invalidate,flagChanged(){if(!identity()||!same(bound,identity()))invalidate()},
  close(){if(closed)return;closed=true;invalidate()}
 });
}
