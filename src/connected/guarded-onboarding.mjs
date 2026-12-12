// Guarded development composition only. Caller owns the common preboot
// writer lease and must explicitly enable the feature. No production boot
// registration, new account, cloud upload, or auto-adoption.
import {createDurableWorkspaceProvenance} from './durable-workspace-provenance.mjs';
import {createConnectedWorkspaceLifecycle} from './workspace-lifecycle.mjs';
import {createLegacyWorkspaceVerifier} from './legacy-workspace-verifier.mjs';
import {createGuardedSessionRuntime} from './guarded-session-runtime.mjs';
import {createConnectedRuntimeProfile} from './runtime-profile.mjs';
import {createSupabaseProfileTransport} from './supabase-profile-transport.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const fail=()=>Error('Connected setup is unavailable or the workspace changed');
export function installGuardedConnectedOnboarding({runtime,assertWriter,environmentId,providerUrl,publishableKey,isEnabled=()=>false,isFriendsEnabled=()=>false,sessionAdapters=null,isSessionsEnabled=()=>false,confirmOwnership,fetchImpl,now,makeId=()=>globalThis.crypto.randomUUID(),makeEvent=name=>new Event(name)}){
 if(!runtime?.getService||!runtime?.registerService||typeof assertWriter!=='function'||typeof isEnabled!=='function'||typeof confirmOwnership!=='function'||!id(environmentId)||typeof makeId!=='function')throw fail();
 assertWriter();
 if(runtime.getService('connectedWorkspaceLifecycle'))throw fail();
 const storage=runtime.getService('storage'),sync=runtime.getService('cloudSync');
 if(!storage||typeof sync?.connectedDigestSerialized!=='function'||typeof sync?.readConnectedReviewCandidate!=='function')throw fail();
 const origin=new URL(providerUrl).origin;
 const lineageKey='swolecat-connected-lineage-v1',receiptKey='swolecat-connected-workspace-review-v1';
 let closed=false,busy=false,epoch=0;
 const actor=()=>{
  const a=runtime.getService('identity')?.snapshot?.();
  const c=runtime.getService('cloudConfig')?.read?.();
  if(!a?.signedIn||a.status!=='signed_in'||!a.providerReady||!a.configured||c?.provider!=='supabase'||!c.configured||new URL(c.supabaseUrl).origin!==origin||c.supabasePublishableKey!==publishableKey)return null;
  return a.user?.id??null;
 };
 function enabled(){try{assertWriter();return !closed&&isEnabled()===true}catch{return false}}
 function readLineage(){
  const raw=storage.getItem(lineageKey);if(raw===null)return null;
  const x=JSON.parse(raw);
  if(!x||Object.keys(x).length!==5||x.version!==1||!id(x.ownerId)||!id(x.deviceId)||x.environmentId!==environmentId||!id(x.lineageId))throw fail();
  return x;
 }
 function localFacts(){
  if(!enabled())return null;
  const config=runtime.getService('cloudConfig')?.read?.(),auth=runtime.getService('identity')?.snapshot?.();
  if(config?.configured!==true||config.provider!=='supabase'||new URL(config.supabaseUrl).origin!==origin||config.supabasePublishableKey!==publishableKey)return null;
  const f=sync.connectedWorkspaceFacts(),r=readLineage(),raw=storage.getItem('overload_v3');
  if(!f||!r||typeof raw!=='string'||r.ownerId!==f.ownerId||r.deviceId!==f.deviceId||(auth?.user?.id&&auth.user.id!==r.ownerId))return null;
  return {...f,environmentId,lineageId:r.lineageId,snapshotDigest:sync.connectedDigestSerialized(raw)};
 }
 function facts(){const f=localFacts();return f&&f.ownerId===actor()?f:null}
 // Continuation is never first-use adoption. The durable reviewed root
 // plus exact ordinary-write digest chain proves local continuity; a
 // fresh authenticated server read independently proves current authority.
 async function verifyContinuation(request){
  const ticket=epoch,ctx={ownerId:request.ownerId,generation:'continuation:'+makeId()};
  const current=()=>{
   try{
    const f=facts();
    return ticket===epoch&&f&&f.storageHealthy===true&&f.transitioning===false&&f.pausedAfterErase===false&&['ownerId','deviceId','environmentId','lineageId','snapshotDigest'].every(k=>f[k]===request[k])?ctx:null;
   }catch{return null}
  };
  if(request.mode!=='resume'||!id(request.evidenceId)||!current())throw fail();
  const transport=createSupabaseProfileTransport({providerUrl,publishableKey,getIdentity:current,isEnabled:()=>!!current(),fetchImpl,now,
   async readSession(){
    if(!current())throw fail();const loader=runtime.getService('identityProviderLoader');
    if(loader?.provider!=='supabase'||typeof loader.readConnectedSession!=='function')throw fail();
    const session=await loader.readConnectedSession({ownerId:ctx.ownerId,providerUrl:origin,publishableKey});
    if(!current())throw fail();return session;
   }});
  const result=await transport.mine(ctx);
  if(!current()||result.eligible!==true)throw fail();
  return {verified:true,ownerId:request.ownerId,deviceId:request.deviceId,environmentId,lineageId:request.lineageId,snapshotDigest:request.snapshotDigest,evidenceId:request.evidenceId};
 }
 function clearLineage(){storage.removeItem(lineageKey);if(storage.getItem(lineageKey)!==null)throw fail()}
 const verifier=createLegacyWorkspaceVerifier({runtime,environmentId,providerUrl,publishableKey,assertWriter,confirmOwnership,makeEvidence:makeId});
 const provenance=createDurableWorkspaceProvenance({storage,storageKey:receiptKey,assertWriter,readFacts:facts,readActor:()=>{try{return actor()}catch{return null}},verifySnapshot:verifier,readLocalFacts:localFacts,verifyContinuation,environmentId,events:runtime.events,makeBinding:makeId,makeEvent});
 const lifecycle=createConnectedWorkspaceLifecycle({provenance,digestSerialized:s=>sync.connectedDigestSerialized(s),assertWriter});
 const profile=createConnectedRuntimeProfile({runtime,environmentId,expectedProviderUrl:providerUrl,expectedPublishableKey:publishableKey,readVerifiedWorkspace:()=>lifecycle.read(),isEnabled:enabled,isFriendsEnabled,fetchImpl,now,makeGeneration:makeId});
 // Lineage is stable across receipt refresh/restart but changes before
 // workspace replacement. Only the verified owner may use this marker.
 function readWorkspaceLineage(){
  const receipt=lifecycle.read(),marker=readLineage();
  if(!receipt||receipt.verified!==true||!marker||marker.ownerId!==receipt.ownerId)return null;
  return {ownerId:marker.ownerId,deviceId:marker.deviceId,lineageId:marker.lineageId};
 }
 const sessions=sessionAdapters?createGuardedSessionRuntime({...sessionAdapters,profile,readWorkspaceLineage,assertWriter,environmentId,providerUrl,publishableKey,fetchImpl,now,isEnabled:()=>enabled()&&isSessionsEnabled()===true}):null;
 // A replacement invalidates both receipt and lineage before core mutation.
 // When invalidation cannot persist, propagate failure to the core.
 const service=Object.freeze({
  writeOrdinary:(raw,commit)=>lifecycle.writeOrdinary(raw,commit),
  beforeReplacement(reason){sessions?.invalidate();epoch++;lifecycle.beforeReplacement(reason);clearLineage();return true},
  suspend(){sessions?.invalidate();epoch++;lifecycle.suspend();clearLineage()}
 });
 runtime.registerService('connectedWorkspaceLifecycle',service);
 let lastActor=null;try{lastActor=actor()}catch{}
 function changed(){
  let next=null;try{next=actor()}catch{}
  if(next!==lastActor){lastActor=next;epoch++;sessions?.invalidate();
   // A foreign signed-in actor breaks the original local continuity even
   // if the account later returns. Ordinary auth loss alone does not.
   try{const marker=readLineage();if(next&&marker&&marker.ownerId!==next)service.beforeReplacement('foreign-auth')}catch{}
  }
 }
 runtime.events.addEventListener('identity:changed',changed);
 function status(){
  if(!enabled())return {phase:'unavailable',profile:null,busy};
  let a;try{a=actor()}catch{}
  if(!a)return {phase:'sign-in-required',profile:null,busy};
  if(!profile.getIdentity())return {phase:'workspace-review',profile:null,busy};
  return {phase:'profile',profile:profile.flow.getState(),busy};
 }
 async function open(){
  if(!enabled()||busy)return false;
  if(profile.getIdentity())return profile.flow.refresh();
  // Opening is read-only. A prior receipt is independently rechecked,
  // but a new review is never initiated without the explicit user action.
  try{if(!readLineage()||storage.getItem(receiptKey)===null)return false}
  catch{return false}
  busy=true;const ticket=epoch;
  try{await lifecycle.resume();if(ticket!==epoch||!enabled()||!profile.getIdentity())return false;return await profile.flow.refresh()}
  catch{return false}finally{busy=false}
 }
 async function verify(){
  if(!enabled()||busy)return false;
  busy=true;
  try{
   const a=actor(),f=facts();
   // A temporarily unavailable provider must not cause a new lineage or
   // delete a recoverable pending command. Explicit retry uses same root.
   provenance.recoverInterruptedSave();
   try{const prior=JSON.parse(storage.getItem(receiptKey)||'null');
    // Preserve unresolved crash evidence instead of allocating a new root.
    if(prior?.status==='pending-ordinary-save')return false;
    if(prior?.continuity===true&&f&&['ownerId','deviceId','lineageId','snapshotDigest','environmentId'].every(k=>prior[k]===f[k])){
    const ticket=epoch;await lifecycle.resume();if(ticket!==epoch||!enabled()||!profile.getIdentity())return false;return await profile.flow.refresh();
   }}catch{return false}
   const candidate=sync.readConnectedReviewCandidate();
   if(!a||candidate?.ownerId!==a||!id(candidate.deviceId))return false;
   // Explicit new review: clear old evidence before allocating lineage.
   service.beforeReplacement('explicit-workspace-review');
   const ticket=epoch,marker={version:1,ownerId:a,deviceId:candidate.deviceId,environmentId,lineageId:makeId()};
   if(!id(marker.lineageId))throw fail();
   storage.setItem(lineageKey,JSON.stringify(marker));
   if(JSON.stringify(readLineage())!==JSON.stringify(marker))throw fail();
   await lifecycle.review();
   if(ticket!==epoch||!enabled()||!profile.getIdentity())return false;
   return await profile.flow.refresh();
  }catch{return false}
  finally{busy=false}
 }
 return Object.freeze({
  status,open,verify,friends:profile.friends,sessions,
  viewContext(){const t=profile.getIdentity();return String(epoch)+':'+(t?.generation??'unverified')},
  create:input=>profile.flow.create(input),
  privacy:discoverable=>profile.flow.update({discoverable}),
  participation:enabled=>profile.flow.setParticipation(enabled),
  async find(handle){
   const current=profile.flow.getState();
   if(current.phase!=='profile'||!current.eligible||!current.profile?.optedIn)throw fail();
   return profile.find(handle)
  },
  flagChanged(){sessions?.flagChanged();epoch++;if(!enabled())try{service.suspend()}catch{}profile.flagChanged()},
  close(){if(closed)return;closed=true;epoch++;runtime.events.removeEventListener('identity:changed',changed);sessions?.close();profile.close();lifecycle.close();if(runtime.getService('connectedWorkspaceLifecycle')===service)runtime.registerService('connectedWorkspaceLifecycle',null)}
 });
}
