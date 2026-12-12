// Explicit guarded development mount. Never invoked by the standard build.
import {installGuardedConnectedOnboarding} from '../../src/connected/guarded-onboarding.mjs';
import {mountConnectedSessionHub} from '../../src/connected/session-hub-ui.mjs';
import {mountConnectedOnboarding} from '../../src/connected/onboarding-ui.mjs';
export function mountGuardedProfilePreview({providerUrl,publishableKey,environmentId,isEnabled,isFriendsEnabled=()=>false,isSessionsEnabled=()=>false,sessionAdapters=null,fetchImpl,now}){
 const runtime=window.SwoleCatRuntime,guard=window.SwoleCatCoreWriterGuard;
 if(window.guardedCoreStatus!=='ready'||!runtime||!guard||typeof isEnabled!=='function')throw Error('Guarded core required');
 guard.assertHeld();
 const app=installGuardedConnectedOnboarding({runtime,environmentId,providerUrl,publishableKey,isEnabled,isFriendsEnabled,isSessionsEnabled,sessionAdapters,assertWriter:()=>guard.assertHeld(),fetchImpl,now,
  confirmOwnership:async()=>window.confirm('Do the saved workouts on this device belong to the cloud account you are currently signed into? Connected will compare existing records without uploading or replacing your workouts.')});
 let ui,hub;
 try{
  ui=mountConnectedOnboarding({runtime,app,onSignIn:()=>window.openCloudAccount?.(),onSessions:async(stillCurrent)=>{
   if(!await app.sessions?.activate()||!stillCurrent())return false;
   hub?.refreshView();return hub?.open()===true;
  }});
  if(app.sessions){
   const events=['identity:changed','connectedWorkspace:changed','connectedWorkspace:invalidated','state:saved'];
   const pause=document.getElementById('resumeWorkoutBtn'),settings=document.querySelector('.settings-header-control');
   const workoutHeader=pause&&settings&&pause.parentElement===settings.parentElement?{parent:pause.parentElement,before:settings}:null;
   hub=mountConnectedSessionHub({document,entryParent:document.getElementById('home'),workoutHeader,getIdentity:app.sessions.getIdentity,getLifecycle:app.sessions.getLifecycle,canUse:app.sessions.available,hasActiveWorkout:sessionAdapters.hasActiveWorkout,readPlans:sessionAdapters.readPlans,exerciseName:sessionAdapters.exerciseName,
    subscribe(fn){for(const e of events)runtime.events.addEventListener(e,fn);return()=>{for(const e of events)runtime.events.removeEventListener(e,fn)}},onFriends:()=>ui.open()});
  }
 }catch(error){hub?.close();ui?.close();app.close();throw error}
 return Object.freeze({app,ui,hub,flagChanged(){app.flagChanged();ui.refreshView();hub?.refreshView()},close(){hub?.close();ui.close();app.close()}});
}
