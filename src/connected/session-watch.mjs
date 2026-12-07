// Isolated, read-only foreground watcher. Does not reconcile, save, render
// the workout, replay mutations or change any participant's authority.
const same=(a,b)=>!!a&&!!b&&['ownerId','generation','workoutId','sessionId','participantId','remoteWorkoutId'].every(k=>a[k]===b[k]);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
export function createSessionWatch({getContext,canRead,read,publish,intervalMs=5000,maxIntervalMs=30000,schedule=setTimeout,cancel=clearTimeout}){
 if(![getContext,canRead,read,publish,schedule,cancel].every(f=>typeof f==='function')||!integer(intervalMs)||intervalMs<250||!integer(maxIntervalMs)||maxIntervalMs<intervalMs)throw Error('Invalid watch adapters');
 let running=false,epoch=0,timer=null,inflight=false,failures=0,baseline=null;
 const clear=()=>{if(timer!==null){cancel(timer);timer=null}};
 function queue(delay){clear();if(running)timer=schedule(()=>{timer=null;void tick()},delay)}
 function valid(t,n){return running&&epoch===n&&same(t,getContext())&&canRead()}
 function reset(){epoch++;baseline=null;failures=0;clear()}
 async function tick(){
  if(!running||inflight)return;
  const t=getContext();
  if(!t?.sessionId||!canRead()){queue(intervalMs);return}
  if(baseline&&!same(t,baseline.context)){baseline=null;failures=0}
  const n=epoch;inflight=true;
  try{
   const raw=await read({ownerId:t.ownerId,generation:t.generation},t.sessionId);
   if(!valid(t,n))return;
   if(raw?.sessionId!==t.sessionId||raw.selfParticipantId!==t.participantId||!integer(raw.revision)||!integer(raw.planRevision)||raw.planRevision>raw.revision||!['active','closed'].includes(raw.status)||!Array.isArray(raw.roster)||raw.roster.length>80)throw Error('Invalid watch projection');
   const self=raw.roster.find(x=>x.participantId===t.participantId);
   if(!self||!['host','editor','participant'].includes(self.role)||!['active','finished'].includes(self.status))throw Error('Invalid watch member');
   if(baseline&&(raw.revision<baseline.revision||raw.planRevision<baseline.planRevision))return;
   const peers=raw.roster.filter(x=>x.participantId!==t.participantId);
   const activePeers=peers.filter(x=>x.status==='active').length,finishedPeers=peers.filter(x=>x.status==='finished').length;
   const peerStatus=raw.peerStatus??(activePeers?'active':finishedPeers?'finished':'unknown');
   if(!['active','finished','left','removed','pending','declined','expired','ended','unknown'].includes(peerStatus)||(peerStatus==='active'?!activePeers:peerStatus==='finished'?!finishedPeers:peerStatus!=='unknown'&&peers.length>0))throw Error('Invalid peer status');
   baseline={context:structuredClone(t),revision:raw.revision,planRevision:raw.planRevision};
   failures=0;
   publish({context:structuredClone(t),status:'confirmed',revision:raw.revision,planRevision:raw.planRevision,sessionStatus:raw.status,selfRole:self.role,selfStatus:self.status,activePeers,finishedPeers,peerStatus});
  }catch(e){
   if(!valid(t,n))return;
   failures=Math.min(failures+1,16);
   publish({context:structuredClone(t),status:e?.code==='42501'?'unavailable':'unconfirmed'});
  }finally{
   inflight=false;
   if(running)queue(Math.min(maxIntervalMs,intervalMs*2**failures));
  }
 }
 return Object.freeze({
  start(){if(running)return;running=true;reset();queue(0)},
  stop(){running=false;reset()},
  wake(){if(!running)return;reset();if(!inflight)queue(0)},
  isRunning:()=>running
 });
}
