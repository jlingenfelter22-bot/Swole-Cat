import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createHostInvitation} from '../src/connected/host-invitation.mjs';
import {createHostRecovery} from '../src/connected/host-recovery.mjs';
let serial=0;
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'slot-1',exerciseId:'bench',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
async function fixture(){
 let identity={ownerId:'A',generation:'one'},workout='workout-A',evidence=null,lose=false,delay=null,failAttach=false,attempts=[],remote=new Map(),next=0;
 const getIdentity=()=>structuredClone(identity),getWorkoutId=()=>workout;
 const journal=await openConnectedJournal({indexedDB,name:'host-invitation-'+(++serial),getIdentity});
 await journal.bind(getIdentity());
 const core={
  hostIntent(t,operationId,peerId){return {kind:'promote',operationId,peerId,workoutId:workout,structureRevision:0,slots:[slot]}},
  captureHostCommit(t,e,proof){return ()=>{if(failAttach)throw Error('Local commit failed');evidence={ownerId:t.ownerId,operationId:e.operationId,sessionId:proof.sessionId,remoteWorkoutId:proof.remoteWorkoutId,localWorkoutId:workout}}},
  hostEvidence(){return evidence}
 };
 const host=createHostRecovery({journal,core,getIdentity});
 const transport={async promote(t,intent){
  attempts.push(structuredClone(intent));
  let proof=remote.get(intent.operationId);
  if(!proof){proof={ownerId:t.ownerId,operationId:intent.operationId,sessionId:'session-'+intent.operationId,participantId:'member-A',remoteWorkoutId:'remote-A',role:'host',status:'active',revision:0,planRevision:0,slots:intent.slots};remote.set(intent.operationId,proof)}
  if(delay)await delay;
  if(lose){lose=false;throw Error('Lost response')}
  return structuredClone(proof);
 }};
 const flow=createHostInvitation({getIdentity,getWorkoutId,journal,host,transport,makeOperationId:()=> 'op-'+(++next)});
 return {flow,journal,getIdentity,attempts,remote,setLose:()=>{lose=true},setDelay:x=>{delay=x},setWorkout:x=>{workout=x},setIdentity:x=>{identity=x},setFailAttach:()=>{failAttach=true}};
}
const a=await fixture();
try{
 const t=a.getIdentity(),w='workout-A';
 assert.deepEqual(await a.flow.inspect(t,w),{status:'ready'});
 assert.equal(a.attempts.length,0);
 a.setLose();
 await assert.rejects(a.flow.invite(t,w,'peer-B'),/Lost response/);
 const pending=await a.flow.inspect(t,w);
 assert.equal(pending.status,'sending');
 await assert.rejects(a.flow.invite(t,w,'peer-C'),/Reconcile existing/);
 await assert.rejects(a.flow.retry(t,w,'wrong-op'),/No matching/);
 assert.equal(a.attempts.length,1);
 assert.deepEqual(await a.flow.retry(t,w,pending.operationId),{status:'attached',workoutId:w});
 assert.deepEqual(a.attempts[0],a.attempts[1]);assert.equal(a.remote.size,1);
 assert.deepEqual(await a.flow.retry(t,w,pending.operationId),{status:'attached',workoutId:w});
 assert.equal(a.attempts.length,2);
 console.log('CONNECTED_HOST_INVITATION_EXACT_RETRY_PASS');
}finally{a.journal.close()}
const b=await fixture();
try{
 const t=b.getIdentity(),w='workout-A';
 let release;const gate=new Promise(r=>{release=r});b.setDelay(gate);
 const first=b.flow.invite(t,w,'peer-B');
 await assert.rejects(b.flow.invite(t,w,'peer-B'),/already in progress/);
 // Wait only until the request has entered the transport.
 for(let i=0;i<200&&!b.attempts.length;i++)await new Promise(r=>setTimeout(r,2));
 assert.equal(b.attempts.length,1);
 b.setWorkout('new-workout');release();
 assert.deepEqual(await first,{status:'review-required'});
 assert.equal((await b.journal.inspect(t)).operations[0].status,'received');
 assert.deepEqual(await b.flow.inspect(t,'new-workout'),{status:'review-required'});
 await assert.rejects(b.flow.invite(t,'new-workout','peer-C'),/Reconcile existing/);
 assert.equal(b.remote.size,1);
 console.log('CONNECTED_HOST_INVITATION_WORKOUT_FENCE_PASS');
}finally{b.journal.close()}
const c=await fixture();
try{
 const t=c.getIdentity(),w='workout-A';c.setFailAttach();
 await assert.rejects(c.flow.invite(t,w,'peer-B'),/Local commit failed/);
 const e=await c.flow.inspect(t,w);assert.equal(e.status,'committing');
 assert.deepEqual(await c.flow.retry(t,w,e.operationId),{status:'review-required'});
 assert.equal(c.attempts.length,1);
 console.log('CONNECTED_HOST_INVITATION_COMMIT_FENCE_PASS');
}finally{c.journal.close()}
const d=await fixture();
try{
 const t=d.getIdentity(),w='workout-A';let release;d.setDelay(new Promise(r=>{release=r}));
 const first=d.flow.invite(t,w,'peer-B');const rejected=assert.rejects(first,/Stale identity/);
 for(let i=0;i<200&&!d.attempts.length;i++)await new Promise(r=>setTimeout(r,2));
 assert.equal(d.attempts.length,1);
 d.setIdentity({ownerId:'A',generation:'two'});release();await rejected;
 assert.equal(d.attempts.length,1);
 await assert.rejects(d.flow.retry(t,w,'op-1'),/Stale identity/);
 console.log('CONNECTED_HOST_INVITATION_IDENTITY_FENCE_PASS');
}finally{d.journal.close()}
