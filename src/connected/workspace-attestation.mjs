// In-memory attestation for an independently reviewed workspace. This is
// an integration boundary, not a migration/adoption policy. Nothing here
// writes private storage, adopts legacy data or automatically attests a
// workspace merely because private sync assigned an owner.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
export function createWorkspaceAttestation({runtime,environmentId,verifyBinding,makeBinding=()=>globalThis.crypto.randomUUID(),makeEvent=name=>new Event(name)}){
 if(!id(environmentId)||typeof runtime?.getService!=='function'||!runtime.events?.addEventListener||typeof verifyBinding!=='function')throw Error('Trusted workspace verifier required');
 let binding=null,serial=0,closed=false;
 function facts(){try{return runtime.getService('cloudSync')?.connectedWorkspaceFacts?.()??null}catch{return null}}
 function actor(){try{const a=runtime.getService('identity')?.snapshot?.();return a?.signedIn&&a.status==='signed_in'?a.user?.id:null}catch{return null}}
 function eligible(f){return !!f&&id(f.ownerId)&&id(f.deviceId)&&f.storageHealthy===true&&f.transitioning===false&&f.pausedAfterErase===false&&typeof f.lastSyncAt==='string'&&Number.isFinite(Date.parse(f.lastSyncAt))}
 function signal(){runtime.events.dispatchEvent(makeEvent('connectedWorkspace:changed'))}
 function invalidate(){serial++;binding=null;signal()}
 let previousActor=actor();
 function identityChanged(){
  // Fence an in-flight verifier too, not only a published binding.
  // A/B/A must not resurrect evidence from a prior selected account.
  const next=actor();
  if(next!==previousActor){previousActor=next;invalidate()}
 }
 function read(){
  if(closed||!binding)return null;
  const f=facts();
  if(!f||f.ownerId!==binding.ownerId||f.deviceId!==binding.deviceId||actor()!==binding.ownerId||!f.storageHealthy||f.pausedAfterErase){
   invalidate();return null;
  }
  return {ownerId:binding.ownerId,bindingId:binding.bindingId,environmentId,verified:eligible(f),transitioning:f.transitioning!==false};
 }
 async function attest(){
  if(closed)throw Error('Workspace verifier closed');
  invalidate();const n=serial,f=facts(),owner=actor();
  if(!eligible(f)||owner!==f.ownerId)throw Error('Workspace is not ready for verification');
  // Evidence must originate from a trusted, independently reviewed
  // source (fixture provenance in tests; live adoption policy deferred).
  const evidence=await verifyBinding({ownerId:owner,deviceId:f.deviceId,environmentId});
  const now=facts();
  if(closed||n!==serial||!eligible(now)||actor()!==owner||now.ownerId!==owner||now.deviceId!==f.deviceId||now.lastSyncAt!==f.lastSyncAt||evidence?.verified!==true||evidence.ownerId!==owner||evidence.deviceId!==f.deviceId||evidence.environmentId!==environmentId)throw Error('Workspace verification changed or was not confirmed');
  const bindingId=makeBinding();if(!id(bindingId))throw Error('Invalid binding ID');
  binding={ownerId:owner,deviceId:f.deviceId,bindingId};signal();return read();
 }
 function workspaceChanged(){
  // Fence a verification still awaiting external review, even if an
  // account-exit attempt subsequently rolls back to the same owner.
  if(facts()?.transitioning!==false)serial++;
 }
 runtime.events.addEventListener('identity:changed',identityChanged);
 runtime.events.addEventListener('connectedWorkspace:invalidated',invalidate);
 runtime.events.addEventListener('connectedWorkspace:changed',workspaceChanged);
 return Object.freeze({read,attest,invalidate,close(){
  closed=true;invalidate();
  runtime.events.removeEventListener('identity:changed',identityChanged);
  runtime.events.removeEventListener('connectedWorkspace:invalidated',invalidate);
  runtime.events.removeEventListener('connectedWorkspace:changed',workspaceChanged);
 }});
}
