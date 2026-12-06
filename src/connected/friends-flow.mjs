// Isolated Friends controller, Phase 02b. No live auth/network/runtime.
// Transport is responsible for binding each request to the captured actor.
import {normalizeHandle,normalizeDisplayName} from './identity-contract.mjs';
const copy=structuredClone;
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(v);
const bad=()=>{throw Error('Invalid social response');};
function profile(p){
 if(!exact(p,['publicId','handle','displayName'])||!id(p.publicId)||normalizeHandle(p.handle)!==p.handle||normalizeDisplayName(p.displayName)!==p.displayName)bad();
 return p;
}
function rows(raw){
 if(!Array.isArray(raw)||raw.length>100)bad();
 const ids=new Set(),peers=new Set();
 for(const r of raw){
  if(!exact(r,['requestId','revision','status','direction','profile'])||!id(r.requestId)||!Number.isSafeInteger(r.revision)||r.revision<1||!['pending','accepted'].includes(r.status)||!['incoming','outgoing'].includes(r.direction))bad();
  profile(r.profile);
  if(ids.has(r.requestId)||peers.has(r.profile.publicId))bad();
  ids.add(r.requestId);peers.add(r.profile.publicId);
 }
 return copy(raw);
}
function blockedRows(raw){
 if(!Array.isArray(raw)||raw.length>1000)bad();
 const ids=new Set();
 for(const p of raw){if(!exact(p,['publicId','handle'])||!id(p.publicId)||normalizeHandle(p.handle)!==p.handle||ids.has(p.publicId))bad();ids.add(p.publicId);}
 return copy(raw);
}
const messages={'42501':'This action is unavailable. Refresh to check your connections.','40001':'This request changed elsewhere. Refresh before continuing.','54000':'Please try again later.'};
const blank=phase=>({phase,busy:false,error:null,rows:[],blocked:[],result:null,searched:false,view:0});
export function createFriendsFlow({getIdentity,transport}){
 if(typeof getIdentity!=='function'||!transport||['list','listBlocked','find','request','respond','block','unblock'].some(k=>typeof transport[k]!=='function'))throw Error('Adapters required');
 let current=null,sequence=0,state=blank('signed-out');
 const listeners=new Set();
 function identity(){const t=getIdentity();if(t===null)return null;if(!id(t?.ownerId)||!id(t?.generation))throw Error('Invalid identity');return {ownerId:t.ownerId,generation:t.generation};}
 const same=(a,b)=>a===null?b===null:!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 function emit(){for(const fn of listeners)fn(copy(state));}
 function reset(){const t=identity();if(!same(t,current)){current=t;state={...blank(t?'idle':'signed-out'),view:++sequence};emit();}}
 const getState=()=>{reset();return copy(state)};
 function valid(t,n){reset();return same(current,t)&&sequence===n;}
 function available(view){reset();return current&&state.phase==='ready'&&!state.busy&&state.view===view;}
 function set(next){state={...next,view:sequence};emit();}
 async function run(kind,payload){
  const t=copy(current),n=++sequence;
  set({...state,busy:true,error:null,result:null,searched:false});
  try{
   if(!valid(t,n))return false;
   if(kind==='find'){
    const p=await transport.find(copy(t),payload);
    if(!valid(t,n))return false;
    if(p!==null){profile(p);if(p.handle!==payload)bad();}
    // Refresh relationship list too: a search may find an already-connected
    // peer. Server still checks current access on the subsequent mutation.
    const fresh=rows(await transport.list(copy(t)));
    if(!valid(t,n))return false;
    const blocked=blockedRows(await transport.listBlocked(copy(t)));
    if(!valid(t,n))return false;
    set({...blank('ready'),rows:fresh,blocked,result:copy(p),searched:true});
   }else{
    if(kind!=='list'){
     await transport[kind](copy(t),copy(payload));
     if(!valid(t,n))return false;
    }
    const fresh=rows(await transport.list(copy(t)));
    if(!valid(t,n))return false;
    const blocked=blockedRows(await transport.listBlocked(copy(t)));
    if(!valid(t,n))return false;
    set({...blank('ready'),rows:fresh,blocked});
   }
   return true;
  }catch(e){
   if(!valid(t,n))return false;
   // Uncertain commit, denial, malformed payload or lost read: clear old
   // projection and require a new authoritative read. Never replay a write.
   set({...blank('refresh-required'),error:messages[e?.code]||'Could not confirm connections. Refresh before making changes.'});
   return false;
  }
 }
 function target(publicId){return state.rows.some(r=>r.profile.publicId===publicId)||state.result?.publicId===publicId;}
 return Object.freeze({
  getState,identityChanged:reset,
  subscribe(fn){listeners.add(fn);fn(getState());return ()=>listeners.delete(fn);},
  refresh(){reset();if(!current||state.busy)return Promise.resolve(false);return run('list',null);},
  search(handle,view){
   if(!available(view))return Promise.resolve(false);
   try{return run('find',normalizeHandle(handle));}catch{set({...state,result:null,searched:false,error:'Enter a valid username.'});return Promise.resolve(false);}
  },
  add(publicId,view){if(!available(view)||!id(publicId)||state.result?.publicId!==publicId||state.rows.some(r=>r.profile.publicId===publicId))return Promise.resolve(false);return run('request',publicId);},
  respond(requestId,action,view){
   if(!available(view))return Promise.resolve(false);
   const r=state.rows.find(x=>x.requestId===requestId);
   if(!r||!(r.status==='accepted'?action==='remove':r.direction==='incoming'?['accept','decline'].includes(action):action==='cancel'))return Promise.resolve(false);
   return run('respond',{requestId,revision:r.revision,action});
  },
  block(publicId,view){if(!available(view)||!id(publicId)||!target(publicId))return Promise.resolve(false);return run('block',publicId);},
  unblock(publicId,view){if(!available(view)||!id(publicId)||!state.blocked.some(p=>p.publicId===publicId))return Promise.resolve(false);return run('unblock',publicId);},
  invitationCandidates(){reset();return state.phase==='ready'&&!state.busy?copy(state.rows.filter(r=>r.status==='accepted').map(r=>r.profile)):[];}
 });
}
