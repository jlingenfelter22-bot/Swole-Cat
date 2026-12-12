// Composition boundary for the existing Swole Cat Google Auth client.
// Unbundled, default-off. No sign-in, new SDK client, or workspace adoption.
import {createConnectedRuntimeIdentityBridge} from './runtime-identity-bridge.mjs';
import {createSupabaseProfileTransport,createSupabaseFriendsTransport} from './supabase-profile-transport.mjs';
import {createFriendsFlow} from './friends-flow.mjs';
import {createProfileFlow} from './profile-flow.mjs';

const fail=code=>Object.assign(Error('Connected account or workspace unavailable'),{code});
const origin=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash?u.origin:null}catch{return null}};
export function createConnectedRuntimeProfile({runtime,environmentId,expectedProviderUrl,expectedPublishableKey,readVerifiedWorkspace,isEnabled=()=>false,isFriendsEnabled=()=>false,makeGeneration,fetchImpl=globalThis.fetch,now=()=>Date.now()}){
 if(typeof isEnabled!=='function'||typeof isFriendsEnabled!=='function'||typeof readVerifiedWorkspace!=='function')throw Error('Trusted runtime adapters required');
 const expected=origin(expectedProviderUrl);
 if(!expected)throw Error('Explicit provider origin required');
 let closed=false,wasEnabled=false,gateEpoch=0,selection=null;
 function active(){
  if(closed)return false;
  let on=false;
  try{on=isEnabled()===true}catch{}
  if(on!==wasEnabled){wasEnabled=on;gateEpoch++;selection=null}
  return on;
 }
 const bridge=createConnectedRuntimeIdentityBridge({runtime,environmentId,expectedProviderUrl,expectedPublishableKey,readVerifiedWorkspace:()=>active()?readVerifiedWorkspace():null,makeGeneration});
 // Include local flag epoch in the context so a disable/re-enable invalidates
 // older in-flight operations, even if the workspace and account are unchanged.
 function getIdentity(){
  if(!active()){bridge.getIdentity();selection=null;return null}
  const ctx=bridge.getIdentity();
  if(!ctx){selection=null;return null}
  const value={ownerId:ctx.ownerId,generation:ctx.generation+':'+gateEpoch};
  selection=value;
  return {...selection};
 }
 function guard(t){
  const c=getIdentity();
  if(!c||c.ownerId!==t?.ownerId||c.generation!==t?.generation)throw fail('STALE_IDENTITY');
 }
 function verifyConfig(){
  const c=runtime.getService('cloudConfig')?.read?.();
  if(c?.configured!==true||c.provider!=='supabase'||origin(c.supabaseUrl)!==expected||c.supabasePublishableKey!==expectedPublishableKey)throw fail('42501');
 }
 async function readSession(t){
  guard(t);verifyConfig();
  const loader=runtime.getService('identityProviderLoader');
  if(loader?.provider!=='supabase'||typeof loader.readConnectedSession!=='function')throw fail('42501');
  const s=await loader.readConnectedSession({ownerId:t.ownerId,providerUrl:expected,publishableKey:expectedPublishableKey});
  guard(t);verifyConfig();
  if(s?.user?.id!==t.ownerId||typeof s.access_token!=='string')throw fail('42501');
  return {user:{id:s.user.id},access_token:s.access_token};
 }
 const transport=createSupabaseProfileTransport({providerUrl:expected,publishableKey:expectedPublishableKey,getIdentity,readSession,isEnabled:active,fetchImpl,now});
 const flow=createProfileFlow({getIdentity,transport});
 // Friends is independently default-off, scoped to the current open panel.
 // Closing the panel or losing profile authority rotates the generation.
 let friendsOpen=false,friendsEpoch=0;
 function friendsAvailable(){
  try{
   if(isFriendsEnabled()!==true||!getIdentity())return false;
   const p=flow.getState();
   return p.phase==='profile'&&p.eligible===true&&p.profile?.optedIn===true&&!p.busy;
  }catch{return false}
 }
 function dropFriends(){if(friendsOpen){friendsOpen=false;friendsEpoch++}}
 function friendsIdentity(){
  if(!friendsOpen)return null;
  if(!friendsAvailable()){dropFriends();return null}
  const t=getIdentity();
  if(!friendsOpen||!t)return null;
  return {ownerId:t.ownerId,generation:t.generation+':friends:'+friendsEpoch};
 }
 function friendGuard(t){
  const c=friendsIdentity();
  if(!c||c.ownerId!==t?.ownerId||c.generation!==t?.generation)throw fail('STALE_IDENTITY');
 }
 const friendsTransport=createSupabaseFriendsTransport({
  providerUrl:expected,publishableKey:expectedPublishableKey,getIdentity:friendsIdentity,
  isEnabled:()=>friendsIdentity()!==null,fetchImpl,now,
  async readSession(t){friendGuard(t);const core=getIdentity();if(!core)throw fail('STALE_IDENTITY');const s=await readSession(core);friendGuard(t);return s}
 });
 const friendsFlow=createFriendsFlow({getIdentity:friendsIdentity,transport:friendsTransport});
 function closeFriends(){dropFriends();friendsFlow.identityChanged()}
 const unsubscribeProfile=flow.subscribe(()=>{if(friendsOpen&&!friendsAvailable())closeFriends()});
 function notify(){flow.identityChanged();if(!friendsAvailable())closeFriends();else friendsFlow.identityChanged()}
 const unsubscribe=bridge.subscribe(notify);
 const friends=Object.freeze({
  available:friendsAvailable,
  async open(){closeFriends();if(!friendsAvailable())return false;friendsOpen=true;friendsEpoch++;return friendsFlow.refresh()},
  close:closeFriends,getState:friendsFlow.getState,refresh:friendsFlow.refresh,
  search:friendsFlow.search,add:friendsFlow.add,respond:friendsFlow.respond,
  block:friendsFlow.block,unblock:friendsFlow.unblock
 });
 return Object.freeze({
  flow,getIdentity,friends,readSession,
  // Call synchronously when the trusted local enablement gate changes.
  flagChanged:notify,
  async find(handle){const t=getIdentity();if(!t)throw fail('42501');const value=await transport.find(t,handle);guard(t);return value},
  beginTransition(){return bridge.beginTransition()},
  settleTransition(ticket){bridge.settleTransition(ticket);return getIdentity()},
  close(){if(closed)return;closed=true;selection=null;closeFriends();unsubscribeProfile();unsubscribe();bridge.close();flow.identityChanged()}
 });
}
