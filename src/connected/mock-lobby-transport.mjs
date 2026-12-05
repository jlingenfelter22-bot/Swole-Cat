// Synthetic two-person lobby service. No network, persistence or credentials.
import {validatePlanSlot} from './measurement.mjs';
const copy=structuredClone;
const deny=code=>{throw Object.assign(Error('Fixture denied'),{code})};
export function createMockLobbyTransport({getIdentity,now=Date.now,accounts}){
 const users=new Map(accounts.map(a=>[a.ownerId,{...copy(a),eligible:true}])),lobbies=[],friends=new Set();let serial=0;
 const key=(a,b)=>JSON.stringify([a,b].sort());
 const user=(t)=>{const c=getIdentity();if(!c||c.ownerId!==t.ownerId||c.generation!==t.generation||!users.get(t.ownerId)?.eligible)deny('42501');return t.ownerId};
 const projection=a=>{const {publicId,handle,displayName}=users.get(a);return {publicId,handle,displayName}};
 const allowed=l=>['pending','accepted','started'].includes(l.status)&&(l.status==='started'||Date.parse(l.expiresAt)>now())&&users.get(l.host).eligible&&users.get(l.guest).eligible&&friends.has(key(l.host,l.guest));
 const row=(l,a)=>({lobbyId:l.id,revision:l.revision,status:l.status,direction:a===l.host?'outgoing':'incoming',expiresAt:l.expiresAt,peer:projection(a===l.host?l.guest:l.host)});
 const scoped=(a,id)=>{const l=lobbies.find(l=>l.id===id&&[l.host,l.guest].includes(a));if(!l||!allowed(l))deny('42501');return l};
 return {
  connect(a,b){friends.add(key(a,b));},
  revoke(a,b){friends.delete(key(a,b));for(const l of lobbies)if(key(l.host,l.guest)===key(a,b))l.status='revoked';},
  setEligible(a,v){users.get(a).eligible=v;if(!v)for(const l of lobbies)if([l.host,l.guest].includes(a))l.status='revoked';},
  async list(t){const a=user(t);return lobbies.filter(l=>[l.host,l.guest].includes(a)&&allowed(l)).map(l=>row(l,a));},
  async friends(t){const a=user(t);return [...users.keys()].filter(b=>b!==a&&users.get(b).eligible&&friends.has(key(a,b))).map(projection);},
  async invite(t,p){const a=user(t),b=[...users.keys()].find(x=>users.get(x).publicId===p.publicId);
   if(!b||a===b||!users.get(b).eligible||!friends.has(key(a,b)))deny('42501');
   p.slots.forEach(validatePlanSlot);
   const prior=lobbies.find(l=>l.host===a&&l.operationId===p.operationId);
   if(prior){if(prior.guest!==b||JSON.stringify(prior.slots)!==JSON.stringify(p.slots))deny('22023');if(!allowed(prior))deny('42501');return row(prior,a);}
   if(lobbies.some(l=>allowed(l)&&[a,b].some(x=>[l.host,l.guest].includes(x))))deny('55000');
   const l={id:'lobby-'+(++serial),host:a,guest:b,operationId:p.operationId,slots:copy(p.slots),status:'pending',revision:1,expiresAt:new Date(now()+600000).toISOString()};lobbies.push(l);return row(l,a);
  },
  async respond(t,p){const a=user(t),l=scoped(a,p.lobbyId);if(l.revision!==p.revision)deny('40001');
   if(a===l.guest&&l.status==='pending'&&p.action==='accept')l.status='accepted';
   else if(a===l.guest&&['pending','accepted'].includes(l.status)&&p.action==='decline')l.status='declined';
   else if(a===l.host&&['pending','accepted'].includes(l.status)&&p.action==='cancel')l.status='cancelled';
   else deny('42501');l.revision++;},
  async start(t,p){const a=user(t),l=scoped(a,p.lobbyId);if(a!==l.host)deny('42501');
   if(l.status==='started'&&p.revision===l.revision-1)return;
   if(l.status!=='accepted')deny('42501');if(l.revision!==p.revision)deny('40001');l.status='started';l.revision++;},
  async snapshot(t,sessionId){const a=user(t),l=scoped(a,sessionId);if(l.status!=='started')deny('42501');return {sessionId,revision:0,planRevision:0,status:'active',slots:copy(l.slots),viewer:{ownerId:a,participantId:'member-'+a+'-'+l.id,workoutId:'workout-'+a+'-'+l.id,role:a===l.host?'host':'participant',status:'active',authorityRevision:0}};}
 };
}
