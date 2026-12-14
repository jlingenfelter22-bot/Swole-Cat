// Explicit developer-only entry. Load core-local-proof.js on the guarded
// disposable page before calling this function. Never registered by app boot.
import {mountGuardedProfilePreview} from './guarded-profile-preview.mjs';
import {encodePlanSlot,validatePlanSlot} from '../../src/connected/measurement.mjs';
import {deriveReplacementLineages} from '../../src/connected/replacement-lineages.mjs';
import {deriveStructureChanges,deriveUnifiedStructure} from '../../src/connected/structure-history.mjs';
export function mountGuardedSessionCorePreview(options){
 const guard=window.SwoleCatCoreWriterGuard;
 if(window.guardedCoreStatus!=='ready'||!guard||typeof window.installConnectedLocalProof!=='function'||typeof options?.isSessionsEnabled!=='function'||!window.indexedDB)throw Error('Explicit guarded core preview required');
 guard.assertHeld();
 let preview=null;
 // This hook stays installed for the lifetime of this guarded document
 // so local saves continue tracking existing associations after flag loss.
 // Closing the preview removes authority, not local workout metadata.
 const core=window.installConnectedLocalProof(()=>preview?.app.sessions?.getIdentity()??null,validatePlanSlot,encodePlanSlot,deriveReplacementLineages,deriveStructureChanges,deriveUnifiedStructure,{offlineSafe:true});
 preview=mountGuardedProfilePreview({...options,sessionAdapters:{
  indexedDB:window.indexedDB,core,getWorkoutId:core.getWorkoutId,hasActiveWorkout:core.hasActiveWorkout,readPlans:core.readPlans,exerciseName:core.exerciseName
 }});
 return Object.freeze({app:preview.app,ui:preview.ui,hub:preview.hub,flagChanged:()=>preview?.flagChanged(),close(){const p=preview;preview=null;p?.close()}});
}
