// Phase 03b functional lobby controller. No network, core mutation or auth.
// Transport must bind each request to verified captured owner/generation.
import {validatePlanSlot} from './measurement.mjs';
import {normalizeHandle,normalizeDisplayName} from './identity-contract.mjs';
const copy=structuredClone;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const bad=()=>{throw Error('Invalid lobby data');};
function peer(p){
 if(!exact(p,['publicId','handle','displayName'])||!id(p.publicId)||normalizeHandle(p.handle)!==p.handle||normalizeDisplayName(p.displayName)!==p.displayName)bad();
 return p;
}
function slots(p){
 if(!Array.isArray(p)||p.length<1||p.length>80)bad();
 p.forEach(validatePlanSlot);
 if(new Set(p.map(s=>s.slotId)).size!==p.length)bad();
 return copy(p);
}
function lobbyRows(raw){
 if(!Array.isArray(raw)||raw.length>1)bad();
 for(const l of raw){
  if(!exact(l,['lobbyId','revision','status','direction','expiresAt','peer'])||!id(l.lobbyId)||!integer(l.revision)||l.revision<1||!['pending','accepted','started'].includes(l.status)||!['outgoing','incoming'].includes(l.direction)||typeof l.expiresAt!=='string'||!Number.isFinite(Date.parse(l.expiresAt)))bad();
  peer(l.peer);
 }
 return copy(raw);
}
function snapshot(raw,sessionId,ownerId){
 // Normalized transport projection, not direct SQL wire shape. Adapter must
 // derive owner from verified request context, never from caller data.
 if(!exact(raw,['sessionId','revision','planRevision','status','slots','viewer'])||raw.sessionId!==sessionId||raw.status!=='active'||!integer(raw.revision)||!integer(raw.planRevision)||raw.planRevision>raw.revision)bad();
 const v=raw.viewer;
 if(!exact(v,['ownerId','participantId','workoutId','role','status','authorityRevision'])||v.ownerId!==ownerId||!id(v.participantId)||!id(v.workoutId)||v.status!=='active'||!['host','editor','participant'].includes(v.role)||!integer(v.authorityRevision)||v.authorityRevision>raw.revision)bad();
 return {...copy(raw),slots:slots(raw.slots)};
}
const initial=phase=>({phase,busy:false,error:null,lobbies:[],friends:[],handoff:null,view:0,canRetryInvite:false});
const messages={'42501':'Invitation or access is unavailable. Refresh to continue.','40001':'The lobby changed. Refresh and review.','55000':'A workout invitation or shared workout is already active.'};
export function createLobbyFlow({getIdentity,transport,makeOperationId,hasActiveWorkout,now=Date.now}){
 if([getIdentity,makeOperationId,hasActiveWorkout,now].some(f=>typeof f!=='function')||!transport||['list','friends','invite','respond','start','snapshot'].some(k=>typeof transport[k]!=='function'))throw Error('Adapters required');
 let current=null,sequence=0,state=initial('signed-out'),pending=null;
 const listeners=new Set();
 const same=(a,b)=>a===null?b===null:!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 function identity(){const t=getIdentity();if(t===null)return null;if(!id(t?.ownerId)||!id(t?.generation))bad();return {ownerId:t.ownerId,generation:t.generation};}
 function emit(){for(const fn of listeners)fn(copy(state));}
 function reset(){const t=identity();if(!same(t,current)){current=t;pending=null;state={...initial(t?'idle':'signed-out'),view:++sequence};emit();}}
 function set(s){state={...s,view:sequence};emit();}
 function valid(t,n){reset();return same(t,current)&&n===sequence;}
 function ready(view){reset();return current&&state.phase==='ready'&&!state.busy&&state.view===view;}
 const fresh=l=>l.status==='started'||Date.parse(l.expiresAt)>now();
 function localFree(t){return hasActiveWorkout(copy(t))===false;}
 async function run(kind,payload){
  const t=copy(current),n=++sequence;
  set({...state,busy:true,error:null,handoff:null,canRetryInvite:false});
  try{
   if(!valid(t,n))return false;
   if(kind==='handoff'){
    if(!localFree(t))throw Error('Finish or preserve your current personal workout first.');
    const snap=snapshot(await transport.snapshot(copy(t),payload),payload,t.ownerId);
    if(!valid(t,n))return false;
    if(!localFree(t))throw Error('Finish or preserve your current personal workout first.');
    // No local workout created here. Explicit handoff only; core adapter
    // must revalidate identity and CAS the association before launching.
    set({...state,busy:false,handoff:{context:t,snapshot:snap}});return true;
   }
   if(kind!=='refresh'){
    await transport[kind](copy(t),copy(payload));
    if(!valid(t,n))return false;
    if(kind==='invite')pending=null;
   }
   const lobbies=lobbyRows(await transport.list(copy(t))).filter(fresh);
   if(!valid(t,n))return false;
   const raw=await transport.friends(copy(t));
   if(!valid(t,n))return false;
   if(!Array.isArray(raw)||raw.length>100)bad();
   const friends=raw.map(peer);
   if(new Set(friends.map(p=>p.publicId)).size!==friends.length)bad();
   // A returned lobby is authoritative; never replay a new invite when
   // some lobby exists. If empty after uncertainty, exact retry is explicit.
   if(lobbies.length)pending=null;
   set({...initial('ready'),lobbies,friends:copy(friends),canRetryInvite:!!pending});return true;
  }catch(e){
   if(!valid(t,n))return false;
   if(kind==='invite'&&['42501','22023','55000'].includes(e?.code))pending=null;
   set({...initial('refresh-required'),error:messages[e?.code]||'Could not confirm the action. Refresh before continuing.'});return false;
  }
 }
 const find=lobbyId=>state.lobbies.find(l=>l.lobbyId===lobbyId&&fresh(l));
 return Object.freeze({
  getState(){reset();return copy(state);},identityChanged:reset,
  subscribe(fn){listeners.add(fn);fn(this.getState());return()=>listeners.delete(fn);},
  refresh(){reset();if(!current||state.busy)return Promise.resolve(false);return run('refresh',null);},
  invite(publicId,plan,view){
   if(!ready(view)||pending||state.lobbies.length||!state.friends.some(p=>p.publicId===publicId)||!localFree(current))return Promise.resolve(false);
   try{const operationId=makeOperationId();if(!id(operationId))bad();pending={publicId,operationId,slots:slots(plan)};return run('invite',pending);}catch{return Promise.resolve(false);}
  },
  retryInvite(view){
   if(!ready(view)||!pending||state.lobbies.length||!localFree(current))return Promise.resolve(false);
   return run('invite',pending);
  },
  discardUnconfirmed(view){if(!ready(view)||!pending)return false;pending=null;sequence++;set({...state,canRetryInvite:false});return true;},
  respond(lobbyId,action,view){
   if(!ready(view))return Promise.resolve(false);
   const l=find(lobbyId);
   if(!l||!(l.direction==='incoming'?(l.status==='pending'&&action==='accept'&&localFree(current)||['pending','accepted'].includes(l.status)&&action==='decline'):['pending','accepted'].includes(l.status)&&action==='cancel'))return Promise.resolve(false);
   return run('respond',{lobbyId,revision:l.revision,action});
  },
  start(lobbyId,view){
   if(!ready(view)||!localFree(current))return Promise.resolve(false);
   const l=find(lobbyId);if(!l||l.direction!=='outgoing'||l.status!=='accepted')return Promise.resolve(false);
   return run('start',{lobbyId,revision:l.revision});
  },
  prepareHandoff(lobbyId,view){
   if(!ready(view)||!localFree(current)||find(lobbyId)?.status!=='started')return Promise.resolve(false);
   return run('handoff',lobbyId);
  }
 });
}
