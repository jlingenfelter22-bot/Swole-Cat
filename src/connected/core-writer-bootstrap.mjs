// Shared lock for cooperating guarded Swole Cat core documents. Not an
// account lock, not cross-device, and not a replacement for server authorization.
import {acquireBrowserWriter} from './browser-writer.mjs';
export const CORE_WRITER_LOCK='swolecat-primary-workspace-writer-v1';
export function createGuardedCoreBoot({locks,installGuard,startCore}){
 if(typeof installGuard!=='function'||typeof startCore!=='function')throw Error('Core boot adapters required');
 let status='idle',lease=null;
 async function boot(){
  if(status!=='idle')throw Error('Core boot already attempted');
  status='acquiring';
  if(typeof locks?.request!=='function'){status='unsupported';return status}
  try{lease=await acquireBrowserWriter({locks,name:CORE_WRITER_LOCK})}
  catch{status='unsupported';return status}
  if(!lease){status='writer-busy';return status}
  try{
   lease.assertHeld();
   // No release method escapes to the app. Lease held until document dies;
   // pagehide may flush private data and BFCache may later resume this page.
   installGuard(Object.freeze({assertHeld:()=>lease.assertHeld()}));
  }catch(error){
   // Installation may have exposed the guard. Retain the lease even if an
   // adapter partially failed, rather than allowing a second core to start.
   status='failed';throw error;
  }
  status='starting';
  try{await startCore();lease.assertHeld();status='ready';return status}
  catch(error){status='failed';throw error}
 }
 return Object.freeze({boot,status:()=>status});
}
