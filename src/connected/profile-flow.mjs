// Phase 01b: isolated profile flow. No provider, network, billing or core
// runtime integration. Transport must bind requests to captured identity.
import {createProfileInput,updateProfileInput,participationInput,normalizeHandle,normalizeDisplayName} from './identity-contract.mjs';
const copy=structuredClone;
const blank=()=>({phase:'signed-out',eligible:false,profile:null,busy:false,error:null});
const exact=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function decodeMine(raw){
 if(!exact(raw,['eligible','profile'])||typeof raw.eligible!=='boolean')throw Error('Invalid identity response');
 const p=raw.profile;
 if(p!==null){
  if(!exact(p,['publicId','handle','displayName','optedIn','discoverable','revision'])||
   typeof p.publicId!=='string'||!p.publicId||p.publicId.length>180||
   normalizeHandle(p.handle)!==p.handle||normalizeDisplayName(p.displayName)!==p.displayName||
   typeof p.optedIn!=='boolean'||typeof p.discoverable!=='boolean'||(!p.optedIn&&p.discoverable)||
   !Number.isSafeInteger(p.revision)||p.revision<1)throw Error('Invalid profile response');
 }
 return copy(raw);
}
function phaseFor({eligible,profile}){
 if(!eligible)return 'unavailable';
 if(!profile)return 'create';
 return profile.optedIn?'profile':'disabled';
}
const errors={
 'P1001':'That username is already taken. Choose another username.',
 'P1002':'You already have a profile. Refresh to open it.',
 '23505':'That username is unavailable, or a profile already exists. Refresh your profile before trying again.',
 '40001':'Your profile changed elsewhere. Refresh and review your changes.',
 '42501':'Online access or account permissions changed. Refresh to continue.',
 '22023':'The profile details are invalid.',
 '54000':'Too many requests. Try again later.'
};
export function createProfileFlow({getIdentity,transport}){
 if(typeof getIdentity!=='function'||!transport||['mine','create','update','participation'].some(k=>typeof transport[k]!=='function'))throw Error('Identity and transport adapters required');
 let state=blank(),current=null,sequence=0;
 const listeners=new Set();
 function identity(){
  const v=getIdentity();
  if(v===null)return null;
  if(typeof v?.ownerId!=='string'||!v.ownerId||typeof v.generation!=='string'||!v.generation)throw Error('Invalid identity context');
  return {ownerId:v.ownerId,generation:v.generation};
 }
 const same=(a,b)=>a===null?b===null:b!==null&&a.ownerId===b.ownerId&&a.generation===b.generation;
 function emit(){for(const fn of listeners)fn(copy(state));}
 function reset(){
  const selected=identity();
  if(!same(selected,current)){
   sequence++;current=selected;
   state={...blank(),phase:selected?'idle':'signed-out'};emit();
  }
 }
 function getState(){reset();return copy(state);}
 function apply(raw){const next=decodeMine(raw);state={...next,phase:phaseFor(next),busy:false,error:null};}
 function valid(t,request){reset();return same(current,t)&&request===sequence;}
 async function run(kind,payload){
  const t=copy(current),request=++sequence;
  state={...state,busy:true,error:null};emit();
  try{
   if(!valid(t,request))return false;
   // No owner fields in payload. Trusted transport takes immutable context
   // separately and must reject if the current authenticated actor differs.
   if(kind!=='mine'){
    await transport[kind](copy(t),copy(payload));
    if(!valid(t,request))return false;
   }
   const result=await transport.mine(copy(t));
   if(!valid(t,request))return false;
   apply(result);emit();return true;
  }catch(e){
   if(!valid(t,request))return false;
   if(kind==='create'&&e?.code==='P1001'){
    // Definitive uniqueness denial, not an uncertain write. Confirm the
    // actor still has no profile and is eligible before allowing another try.
    try{
     const result=await transport.mine(copy(t));
     if(!valid(t,request))return false;
     apply(result);
     if(state.phase==='create')state.error=errors.P1001;
     emit();return false;
    }catch{if(!valid(t,request))return false;}
   }
   // An uncertain response may follow a successful remote commit. Do not
   // blindly retry or keep edit controls enabled on an unverified profile.
   state={...blank(),phase:'refresh-required',error:errors[e?.code]||'Could not confirm your profile. Refresh before making changes.'};
   emit();return false;
  }
 }
 function invalid(e){state={...state,error:e.message};emit();return Promise.resolve(false);}
 function available(phases){
  reset();return !!current&&!state.busy&&phases.includes(state.phase);
 }
 return Object.freeze({
  getState,
  subscribe(fn){listeners.add(fn);fn(getState());return ()=>listeners.delete(fn);},
  identityChanged(){reset();},
  async refresh(){reset();if(!current||state.busy)return false;return run('mine',null);},
  create(raw){
   if(!available(['create']))return Promise.resolve(false);
   try{return run('create',createProfileInput(raw));}catch(e){return invalid(e);}
  },
  update(raw){
   if(!available(['profile']))return Promise.resolve(false);
   try{if(!exact(raw,['displayName','discoverable']))throw Error('Unexpected profile fields');return run('update',updateProfileInput({...raw,expectedRevision:state.profile.revision}));}catch(e){return invalid(e);}
  },
  setParticipation(enabled){
   if(!available(['profile','disabled','unavailable'])||!state.profile||(!state.eligible&&enabled))return Promise.resolve(false);
   try{return run('participation',participationInput({expectedRevision:state.profile.revision,enabled}));}catch(e){return invalid(e);}
  }
 });
}
