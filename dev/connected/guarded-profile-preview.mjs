// Explicit guarded development mount. Never invoked by the standard build.
import {installGuardedConnectedOnboarding} from '../../src/connected/guarded-onboarding.mjs';
import {mountConnectedOnboarding} from '../../src/connected/onboarding-ui.mjs';
export function mountGuardedProfilePreview({providerUrl,publishableKey,environmentId,isEnabled,isFriendsEnabled=()=>false,fetchImpl,now}){
 const runtime=window.SwoleCatRuntime,guard=window.SwoleCatCoreWriterGuard;
 if(window.guardedCoreStatus!=='ready'||!runtime||!guard||typeof isEnabled!=='function')throw Error('Guarded core required');
 guard.assertHeld();
 const app=installGuardedConnectedOnboarding({runtime,environmentId,providerUrl,publishableKey,isEnabled,isFriendsEnabled,assertWriter:()=>guard.assertHeld(),fetchImpl,now,
  confirmOwnership:async()=>window.confirm('Do the saved workouts on this device belong to the cloud account you are currently signed into? Connected will compare existing records without uploading or replacing your workouts.')});
 let ui;
 try{ui=mountConnectedOnboarding({runtime,app,onSignIn:()=>window.openCloudAccount?.()})}
 catch(error){app.close();throw error}
 return Object.freeze({app,ui,flagChanged(){app.flagChanged();ui.refreshView()},close(){ui.close();app.close()}});
}
