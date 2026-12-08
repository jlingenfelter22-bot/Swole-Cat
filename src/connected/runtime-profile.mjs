// Composition boundary for the existing Swole Cat Google Auth client.
// Unbundled, default-off. No sign-in, new SDK client, or workspace adoption.
import {createConnectedRuntimeIdentityBridge} from './runtime-identity-bridge.mjs';
import {createSupabaseProfileTransport} from './supabase-profile-transport.mjs';
import {createProfileFlow} from './profile-flow.mjs';

const fail=code=>Object.assign(Error('Connected account or workspace unavailable'),{code});
const origin=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash?u.origin:null}catch{return null}};
export function createConnectedRuntimeProfile({runtime,environmentId,expectedProviderUrl,expectedPublishableKey,readVerifiedWorkspace,getExistingClient,isEnabled=()=>false,makeGeneration,fetchImpl=globalThis.fetch,now=()=>Date.now()}){
 if(typeof getExistingClient!=='function'||typeof isEnabled!=='function'||typeof readVerifiedWorkspace!=='function')throw Error('Trusted runtime adapters required');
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
  // Trusted callback returns the existing cached client only. Do not call
  // createClient, load an auth provider, or start a login here.
  const client=await getExistingClient();
  guard(t);verifyConfig();
  if(!client||origin(client.supabaseUrl)!==expected||client.supabaseKey!==expectedPublishableKey||typeof client.auth?.getSession!=='function')throw fail('42501');
  const result=await client.auth.getSession();
  guard(t);verifyConfig();
  const s=result?.data?.session;
  if(result?.error||s?.user?.id!==t.ownerId||typeof s.access_token!=='string')throw fail('42501');
  // Do not copy refresh token, private metadata, or email.
  return {user:{id:s.user.id},access_token:s.access_token};
 }
 const transport=createSupabaseProfileTransport({providerUrl:expected,publishableKey:expectedPublishableKey,getIdentity,readSession,isEnabled:active,fetchImpl,now});
 const flow=createProfileFlow({getIdentity,transport});
 const unsubscribe=bridge.subscribe(()=>flow.identityChanged());
 function notify(){flow.identityChanged()}
 return Object.freeze({
  flow,getIdentity,
  // Call synchronously when the trusted local enablement gate changes.
  flagChanged:notify,
  async find(handle){const t=getIdentity();if(!t)throw fail('42501');const value=await transport.find(t,handle);guard(t);return value},
  beginTransition(){return bridge.beginTransition()},
  settleTransition(ticket){bridge.settleTransition(ticket);return getIdentity()},
  close(){if(closed)return;closed=true;selection=null;unsubscribe();bridge.close();flow.identityChanged()}
 });
}
