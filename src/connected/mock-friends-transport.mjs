// Synthetic transport for functional testing only. Mirrors Phase 02a pair
// semantics; production authority, rate limiting and retention are server gates.
import {normalizeHandle,publicProfile} from './identity-contract.mjs';
const copy=structuredClone;
const denied=()=>Object.assign(Error('Unavailable'),{code:'42501'});
const stale=()=>Object.assign(Error('Stale'),{code:'40001'});
export function createMockFriendsTransport({getIdentity,accounts}){
 const profiles=new Map(accounts.map(p=>[p.ownerId,{...copy(p),eligible:p.eligible!==false,optedIn:p.optedIn!==false}]));
 const pairs=new Map(),blocks=new Map();let next=0;
 const key=(a,b)=>JSON.stringify([a,b].sort());
 const active=p=>p?.eligible&&p.optedIn;
 const own=(t,requireActive=true)=>{const c=getIdentity();const p=profiles.get(t.ownerId);if(!c||c.ownerId!==t.ownerId||c.generation!==t.generation||!p||(requireActive&&!active(p)))throw denied();return p;};
 const peer=id=>[...profiles.values()].find(p=>p.publicId===id);
 const blocked=(a,b)=>blocks.get(a)?.has(b)||blocks.get(b)?.has(a);
 const row=(r,a)=>({requestId:r.requestId,revision:r.revision,status:r.status,direction:r.requester===a?'outgoing':'incoming',profile:publicProfile(profiles.get(r.a===a?r.b:r.a))});
 const relationship=(a,b)=>pairs.get(key(a,b));
 const isLive=r=>r&&['pending','accepted'].includes(r.status);
 return {
  setEligible(owner,value){profiles.get(owner).eligible=value;},
  setOptedIn(owner,value){const p=profiles.get(owner);p.optedIn=value;if(!value){p.discoverable=false;for(const r of pairs.values())if([r.a,r.b].includes(owner)&&r.status==='pending'){r.status='cancelled';r.revision++;}}},
  setDiscoverable(owner,value){profiles.get(owner).discoverable=value;},
  async list(t){const a=own(t).ownerId;return [...pairs.values()].filter(r=>[r.a,r.b].includes(a)&&isLive(r)&&active(profiles.get(r.a===a?r.b:r.a))&&!blocked(r.a,r.b)).map(r=>row(r,a));},
  async listBlocked(t){const a=own(t,false).ownerId;return [...(blocks.get(a)??[])].map(b=>{const p=profiles.get(b);return {publicId:p.publicId,handle:p.handle};});},
  async find(t,handle){const a=own(t).ownerId,h=normalizeHandle(handle);const p=[...profiles.values()].find(p=>p.handle===h);return active(p)&&p.discoverable&&!blocked(a,p.ownerId)&&a!==p.ownerId?publicProfile(p):null;},
  async request(t,publicId){
   const a=own(t).ownerId,p=peer(publicId),b=p?.ownerId;
   if(!active(p)||a===b||blocked(a,b))throw denied();
   const old=relationship(a,b);if(isLive(old))return row(old,a);
   if(!p.discoverable)throw denied();
   const r={a,b,requestId:'request-'+(++next),requester:a,status:'pending',revision:1};
   pairs.set(key(a,b),r);return row(r,a);
  },
  async respond(t,{requestId,revision,action}){
   const a=own(t,false).ownerId,r=[...pairs.values()].find(x=>x.requestId===requestId&&[x.a,x.b].includes(a));
   if(!r)throw denied();
   const b=r.a===a?r.b:r.a;
   let status;
   if(action==='accept'&&r.status==='pending'&&r.requester!==a&&active(profiles.get(a))&&active(profiles.get(b))&&!blocked(a,b))status='accepted';
   else if(action==='decline'&&r.status==='pending'&&r.requester!==a)status='declined';
   else if(action==='cancel'&&r.status==='pending'&&r.requester===a)status='cancelled';
   else if(action==='remove'&&r.status==='accepted')status='removed';
   else throw denied();
   if(r.revision!==revision)throw stale();
   r.status=status;r.revision++;
   return status==='accepted'?row(r,a):{status};
  },
  async block(t,publicId){
   const a=own(t,false).ownerId,p=peer(publicId),b=p?.ownerId,r=relationship(a,b);
   if(!p||a===b||(!r&&!blocks.get(a)?.has(b)&&!(active(profiles.get(a))&&active(p)&&p.discoverable&&!blocked(a,b))))throw denied();
   if(!blocks.has(a))blocks.set(a,new Set());blocks.get(a).add(b);
   if(isLive(r)){r.status='removed';r.revision++;}
   return true;
  },
  async unblock(t,publicId){const a=own(t,false).ownerId,p=peer(publicId);if(p)blocks.get(a)?.delete(p.ownerId);return true;}
 };
}
