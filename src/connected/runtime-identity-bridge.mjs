// Read-only adapter for the existing classic-script runtime. Deliberately
// unbundled until a reviewed nonproduction environment and real workspace
// attestation/transition orchestrator exist. Never derives workspace
// ownership from the identity service or sync's newly assigned owner field.
import {createConnectedIdentityBridge} from './identity-bridge.mjs';
const canonicalUrl=value=>{
 try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||u.port)return null;return u.origin}catch{return null}
};
export function createConnectedRuntimeIdentityBridge({runtime,environmentId,expectedProviderUrl,expectedPublishableKey,readVerifiedWorkspace,makeGeneration}){
 const expected=canonicalUrl(expectedProviderUrl);
 if(!expected||typeof expectedPublishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(expectedPublishableKey)||typeof runtime?.getService!=='function'||typeof readVerifiedWorkspace!=='function')throw Error('Explicit isolated provider and workspace adapters required');
 function readIdentity(){
  const config=runtime.getService('cloudConfig')?.read?.();
  const matches=config?.configured===true&&config.provider==='supabase'&&canonicalUrl(config.supabaseUrl)===expected&&config.supabasePublishableKey===expectedPublishableKey;
  const auth=runtime.getService('identity')?.snapshot?.();
  // Never propagate private user metadata or any credential through a
  // Connected identity snapshot. The actual request adapter must still
  // verify the cached SDK client's issuer/subject before sending.
  if(!auth)return null;
  return {status:auth.status,signedIn:auth.signedIn,configured:auth.configured,providerReady:auth.providerReady,user:auth.user?{id:auth.user.id}:null,environmentId:matches?environmentId:null};
 }
 return createConnectedIdentityBridge({environmentId,events:runtime.events,readIdentity,readWorkspace:readVerifiedWorkspace,makeGeneration});
}
