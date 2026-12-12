// Explicit local attachment to an already started pre-workout lobby.
// No server mutation, auto-launch or speculative membership creation.
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function createPrestartHandoff({getIdentity,hasActiveWorkout,journal,core,transport}){
 let busy=false;
 const guard=t=>{if(!same(t,getIdentity()))throw Error('Stale identity')};
 const free=t=>{guard(t);if(hasActiveWorkout()!==false)throw Error('Existing workout must be preserved')};
 async function entry(t,id){guard(t);const row=await journal.inspect(t);guard(t);return row.operations.find(e=>e.operationId===id)||null}
 async function recover(t,e){
  if(e.intent.kind!=='prestart')throw Error('Membership identity mismatch');
  if(e.departureRequested||e.cancelRequested)return {status:'review-required'};
  if(e.status==='closed')return {status:'closed'};
  if(!['committing','attached'].includes(e.status))return {status:e.status};
  const proof=core.prestartEvidence(t,e);guard(t);
  if(!proof)return {status:'review-required'};
  await journal.confirmLocal(t,e.operationId,proof);guard(t);
  return {status:'attached',workoutId:proof.localWorkoutId};
 }
 return Object.freeze({
  async list(t){guard(t);const rows=await transport.lobbies(t);guard(t);return rows},
  async attach(t,lobbyId){
   if(busy)throw Error('Prestart attachment in progress');busy=true;
   try{
    guard(t);if(!uuid(lobbyId))throw Error('Invalid lobby identity');
    let e=await entry(t,lobbyId);
    if(e){if(e.intent.kind!=='prestart'||e.intent.lobbyId!==lobbyId)throw Error('Membership identity mismatch');if(e.status!=='received'||e.departureRequested||e.cancelRequested)return recover(t,e)}
    free(t);
    const rows=await transport.lobbies(t);free(t);
    const lobby=rows.find(x=>x.lobbyId===lobbyId&&x.status==='started');
    if(!lobby)throw Error('Started lobby unavailable');
    const role=lobby.direction==='outgoing'?'host':'participant';
    const full=await transport.structure(t,lobbyId);free(t);
    const s=full.snapshot,v=s.viewer;
    if(full.version!==2||s.sessionId!==lobbyId||s.status!=='active'||v.ownerId!==t.ownerId||v.role!==role||v.status!=='active'||!uuid(v.participantId)||!uuid(v.workoutId))throw Error('Prestart membership mismatch');
    e=await journal.preparePrestart(t,{kind:'prestart',operationId:lobbyId,lobbyId,role},{ownerId:t.ownerId,operationId:lobbyId,sessionId:lobbyId,participantId:v.participantId,remoteWorkoutId:v.workoutId});free(t);
    if(e.status!=='received'||e.departureRequested||e.cancelRequested)return recover(t,e);
    const handoff={context:t,snapshot:{...s,version:2,planEvents:full.planEvents}};
    const commit=core.capturePrestartCommit(t,e,handoff);
    await journal.beginLocalCommit(t,lobbyId);free(t);
    const reserved=await entry(t,lobbyId);
    if(reserved?.status!=='committing'||reserved.departureRequested||reserved.cancelRequested)throw Error('Local reservation changed');
    free(t);commit();guard(t);return recover(t,reserved);
   }finally{busy=false}
  }
 });
}
