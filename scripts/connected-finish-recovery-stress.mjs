import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createFinishRecovery} from '../src/connected/finish-recovery.mjs';
let serial=0;
async function fixture({committing=false}={}){
 let t={ownerId:'owner-a',generation:'g1'},saved=false,revision=3,status='active',lose=false,stale=false,next=0;
 const getIdentity=()=>structuredClone(t),name='finish-proof-'+(++serial),open=()=>openConnectedJournal({indexedDB,name,getIdentity});
 let journal=await open();await journal.bind(t);
 const op='join-op',receipt={ownerId:t.ownerId,operationId:op,sessionId:'session-a',participantId:'member-a',remoteWorkoutId:'remote-a'},evidence={ownerId:t.ownerId,operationId:op,sessionId:receipt.sessionId,remoteWorkoutId:receipt.remoteWorkoutId,localWorkoutId:'local-a'};
 await journal.prepare(t,{kind:'join',operationId:op,lobbyId:receipt.sessionId,revision:1});
 await journal.markSending(t,op);await journal.recordReceipt(t,op,receipt);await journal.beginLocalCommit(t,op);if(!committing)await journal.confirmLocal(t,op,evidence);
 const attempts=[],accepted=new Map();
 const transport={
  async snapshot(){return {sessionId:receipt.sessionId,revision,status:'active',viewer:{ownerId:t.ownerId,participantId:receipt.participantId,workoutId:receipt.remoteWorkoutId,status}}},
  async command(_t,c){
   attempts.push(structuredClone(c));
   if(accepted.has(c.operationId)){assert.deepEqual(c,accepted.get(c.operationId));return}
   if(stale){stale=false;revision++;throw Object.assign(Error('Stale revision'),{code:'40001'})}
   assert.equal(c.expectedRevision,revision);assert.equal(c.payload.workoutId,receipt.remoteWorkoutId);
   accepted.set(c.operationId,structuredClone(c));revision++;status='finished';
   if(lose){lose=false;throw Error('Lost response')}
  }
 };
 const core={finishedEvidence:()=>saved?structuredClone(evidence):null};
 const flow=()=>createFinishRecovery({getIdentity,journal,core,transport,makeOperationId:()=> 'finish-'+(++next)});
 return {op,getIdentity,flow,attempts,accepted,save:()=>{saved=true},lose:()=>{lose=true},stale:()=>{stale=true},inspect:()=>journal.inspect(t),reopen:async()=>{const previous=t;journal.close();t={...t,generation:'g2'};journal=await open();await journal.bind(t,previous)},close:()=>journal.close()};
}
const a=await fixture();
try{
 let flow=a.flow();assert.deepEqual(await flow.pending(a.getIdentity()),[]);
 await assert.rejects(flow.reconcile(a.getIdentity(),a.op),/not saved/);assert.equal(a.attempts.length,0);
 a.save();assert.equal((await flow.pending(a.getIdentity())).length,1);a.lose();
 await assert.rejects(flow.reconcile(a.getIdentity(),a.op),/Lost response/);
 const pending=(await a.inspect()).operations[0];assert.equal(pending.status,'finishing');assert.deepEqual(pending.finishCommand,a.attempts[0]);
 await a.reopen();flow=a.flow();
 assert.equal((await flow.reconcile(a.getIdentity(),a.op)).status,'finished');
 assert.deepEqual(a.attempts[0],a.attempts[1]);assert.equal(a.accepted.size,1);
 assert.equal((await a.inspect()).operations[0].status,'closed');
 assert.deepEqual(await flow.pending(a.getIdentity()),[]);
 assert.equal((await flow.reconcile(a.getIdentity(),a.op)).status,'finished');assert.equal(a.attempts.length,2);
 console.log('CONNECTED_FINISH_EXACT_RETRY_PASS');
}finally{a.close()}
const b=await fixture();
try{
 const flow=b.flow();b.save();b.stale();
 assert.equal((await flow.reconcile(b.getIdentity(),b.op)).status,'refresh-required');
 const entry=(await b.inspect()).operations[0];assert.equal(entry.status,'attached');assert.equal(entry.finishCommand,undefined);
 assert.equal(b.attempts.length,1);
 assert.equal((await flow.reconcile(b.getIdentity(),b.op)).status,'finished');
 assert.notEqual(b.attempts[0].operationId,b.attempts[1].operationId);
 assert.equal(b.attempts[1].expectedRevision,b.attempts[0].expectedRevision+1);
 assert.equal(b.accepted.size,1);
 console.log('CONNECTED_FINISH_STALE_REJECTION_PASS');
}finally{b.close()}

const c=await fixture({committing:true});
try{
 let flow=c.flow();
 assert.deepEqual(await flow.pending(c.getIdentity()),[]);
 await assert.rejects(flow.reconcile(c.getIdentity(),c.op),/not saved/);
 assert.equal(c.attempts.length,0);
 assert.equal((await c.inspect()).operations[0].status,'committing');
 c.save();
 await c.reopen();flow=c.flow();
 assert.deepEqual(await flow.pending(c.getIdentity()),[{operationId:c.op,workoutId:'local-a',status:'committing'}]);
 assert.equal((await c.inspect()).operations[0].status,'committing'); // discovery is read-only
 assert.equal((await flow.reconcile(c.getIdentity(),c.op)).status,'finished');
 const closed=(await c.inspect()).operations[0];
 assert.equal(closed.localWorkoutId,'local-a');assert.equal(closed.status,'closed');
 assert.equal(c.accepted.size,1);assert.equal(c.attempts.length,1);
 console.log('CONNECTED_FINISH_INTERRUPTED_ATTACHMENT_PASS');
}finally{c.close()}
