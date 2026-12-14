// Actual Chromium fixture, never bundled. Hold exclusive writer lease for
// the entire document lifetime; don't boot a second cooperating core.
import {acquireBrowserWriter} from '../../src/connected/browser-writer.mjs';
import {openConnectedJournal} from '../../src/connected/durable-journal.mjs';
import {createHostRecovery} from '../../src/connected/host-recovery.mjs';
import {createGuestRecovery} from '../../src/connected/guest-recovery.mjs';
import {encodePlanSlot,validatePlanSlot} from '../../src/connected/measurement.mjs';
import {deriveReplacementLineages} from '../../src/connected/replacement-lineages.mjs';
import {deriveStructureChanges,deriveUnifiedStructure} from '../../src/connected/structure-history.mjs';
const key='connected-browser-proof-owner-v1',dbName='connected-browser-proof-v1';
let lease=null,journal=null,selected=null;
const identity=()=>selected&&structuredClone(selected);
function script(src){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.body.append(s)})}
async function boot(t){
 if(lease)throw Error('Already booted');
 const acquired=await acquireBrowserWriter({locks:navigator.locks});
 if(!acquired)return 'writer-busy';
 let coreStarted=false;
 try{
  const previous=JSON.parse(localStorage.getItem(key)||'null');
  if(previous&&previous.ownerId!==t.ownerId)throw Error('Foreign local workspace; explicit migration required');
  if(!previous&&localStorage.getItem('overload_v3'))throw Error('Unbound existing workspace');
  selected=structuredClone(t);
  journal=await openConnectedJournal({indexedDB,name:dbName,getIdentity:identity});
  // A crash between the journal bind and marker write fails closed on
  // next boot. No automatic adoption or account rebinding.
  await journal.bind(t,previous);
  localStorage.setItem(key,JSON.stringify(t));
  if(!localStorage.getItem('overload_v3'))localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
  lease=acquired;coreStarted=true;
  await script('/www/app.js');await script('/scripts/test-runtime-fixture.js');await script('/dev/connected/core-local-proof.js');
  window.proofIdentity=()=>{lease.assertHeld();return identity()};
  window.bridge=installConnectedLocalProof(window.proofIdentity,validatePlanSlot,encodePlanSlot,deriveReplacementLineages,deriveStructureChanges,deriveUnifiedStructure);
  window.journal=journal;window.identity=identity;
  window.host=createHostRecovery({journal,core:window.bridge,getIdentity:window.proofIdentity});
  window.guest=createGuestRecovery({journal,core:window.bridge,getIdentity:window.proofIdentity});
  window.hostWithLostConfirmation=()=>createHostRecovery({journal:{...journal,async confirmLocal(){throw Error('Interrupted after core commit')}},core:window.bridge,getIdentity:window.proofIdentity});
  window.guestWithLostConfirmation=()=>createGuestRecovery({journal:{...journal,async confirmLocal(){throw Error('Interrupted after core commit')}},core:window.bridge,getIdentity:window.proofIdentity});
  return 'ready';
 }catch(e){
  // Once core is loaded, do not release lease while this document lives.
  if(!coreStarted){journal?.close();journal=null;selected=null;acquired.release()}
  throw e;
 }
}
window.browserProof={boot,acquireBrowserWriter};
