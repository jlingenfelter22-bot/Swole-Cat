// Real Supabase Data API contract, unbundled and disabled unless explicitly enabled.
// Reuses a trusted existing Auth session reader. No second login or token storage.
import {createProfileInput,updateProfileInput,participationInput,normalizeHandle} from './identity-contract.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const generation=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const fail=code=>Object.assign(Error('Connected request rejected or unconfirmed'),{code});
const invalid=()=>fail('UNCONFIRMED');
function claims(token){
 try{
  if(typeof token!=='string'||token.length>16384||!/^[-_A-Za-z0-9]+[.][-_A-Za-z0-9]+[.][-_A-Za-z0-9]+$/.test(token))throw Error();
  const part=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part),c=>c.charCodeAt(0))));
 }catch{throw fail('42501')}
}
function profile(raw){
 if(!exact(raw,['publicId','handle','optedIn','discoverable','revision'])||!uuid(raw.publicId)||
 typeof raw.optedIn!=='boolean'||typeof raw.discoverable!=='boolean'||(!raw.optedIn&&raw.discoverable)||
 !Number.isSafeInteger(raw.revision)||raw.revision<1||raw.revision>=Number.MAX_SAFE_INTEGER)throw invalid();
 try{if(normalizeHandle(raw.handle)!==raw.handle)throw invalid()}catch{throw invalid()}
 return {publicId:raw.publicId,handle:raw.handle,optedIn:raw.optedIn,discoverable:raw.discoverable,revision:raw.revision};
}
function mine(raw){
 if(!exact(raw,['eligible','profile'])||typeof raw.eligible!=='boolean')throw invalid();
 return {eligible:raw.eligible,profile:raw.profile===null?null:profile(raw.profile)};
}
function found(raw,handle){
 if(raw===null)return null;
 if(!exact(raw,['publicId','handle'])||!uuid(raw.publicId)||raw.handle!==handle)throw invalid();
 return {publicId:raw.publicId,handle:raw.handle};
}
export function createSupabaseProfileTransport({providerUrl,publishableKey,getIdentity,readSession,isEnabled=()=>false,fetchImpl=globalThis.fetch,timeoutMs=10000,now=()=>Date.now()}){
 const base=new URL(providerUrl);
 if(base.protocol!=='https:'||base.username||base.password||base.port||base.pathname!=='/'||base.search||base.hash)throw Error('Expected HTTPS provider origin');
 if(typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))throw Error('Publishable key required');
 if([getIdentity,readSession,isEnabled,fetchImpl,now].some(x=>typeof x!=='function')||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('Invalid Connected adapters');
 const issuer=base.origin+'/auth/v1';
 function current(t){
  if(isEnabled()!==true)throw fail('42501');
  if(!uuid(t?.ownerId)||!generation(t?.generation)||!same(t,getIdentity()))throw fail('STALE_IDENTITY');
 }
 async function rpc(context,route,body,decode){
  const t=structuredClone(context);current(t);
  let session;
  try{session=await readSession({...t})}catch{current(t);throw fail('42501')}
  current(t);
  const token=session?.access_token;
  const c=claims(token);
  // This is an additional local binding check, not cryptographic verification.
  // The server verifies the JWT signature, session existence and authorization.
  if(session?.user?.id!==t.ownerId||c?.sub!==t.ownerId||c.iss!==issuer||!uuid(c.session_id)||
    c.role!=='authenticated'||c.is_anonymous!==false||
    !(c.aud==='authenticated'||Array.isArray(c.aud)&&c.aud.includes('authenticated'))||
    !Number.isFinite(c.exp)||c.exp<=now()/1000)throw fail('42501');
  const wire=JSON.stringify(body);
  current(t);
  let response,raw;
  try{
   response=await fetchImpl(new URL('/rest/v1/rpc/'+route,base),{method:'POST',
    headers:{apikey:publishableKey,Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Profile':'connected_identity_api','Accept-Profile':'connected_identity_api'},
    body:wire,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
   current(t);
   raw=await response.json();current(t);
  }catch(e){current(t);throw invalid()}
  if(!response.ok){
   if(response.status===409&&raw?.code==='PT409')throw fail('40001');
   if(response.status===401||response.status===403)throw fail('42501');
   if(response.status>=400&&response.status<500&&['P1001','P1002','23505','22023','54000'].includes(raw?.code))throw fail(raw.code);
   throw invalid();
  }
  if(response.status!==200)throw invalid();
  return decode(raw);
 }
 return Object.freeze({
  mine:t=>rpc(t,'mine',{},mine),
  create(t,raw){const p=createProfileInput(raw);return rpc(t,'create_profile',{p_handle:p.handle,p_opt_in:p.optIn,p_discoverable:p.discoverable},profile)},
  update(t,raw){const p=updateProfileInput(raw);return rpc(t,'update_profile',{p_revision:p.expectedRevision,p_discoverable:p.discoverable},profile)},
  participation(t,raw){const p=participationInput(raw);return rpc(t,'set_participation',{p_revision:p.expectedRevision,p_enabled:p.enabled},profile)},
  find(t,raw){const handle=normalizeHandle(raw);return rpc(t,'find_handle',{p_handle:handle},x=>found(x,handle))}
 });
}
