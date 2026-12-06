import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createSessionClose} from '../src/connected/session-close.mjs';
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'slot-a',exerciseId:'bench',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
let serial=0;
async function fixture(){
 let t={ownerId:'owner-a',generation:'g1'},saved=true,revision=7,status='active',peerStatus='active',lose=false,stale=false,next=0,foreign=false;
 const getIdentity=()=>structuredClone(t),name='close-proof-'+(++serial),open=()=>openConnectedJournal({indexedDB,name,getIdentity});
 let journal=await open();await journal.bind(t);
 const op='host-op',receipt={ownerId:t.ownerId,operationId:op,sessionId:'session-a',participantId:'member-a',remoteWorkoutId:'remote-a'},evidence={ownerId:t.ownerId,operationId:op,sessionId:receipt.sessionId,remoteWorkoutId:receipt.remoteWorkoutId,localWorkoutId:'local-a'};
 await journal.prepare(t,{kind:'promote',operationId:op,workoutId:evidence.localWorkoutId,structureRevision:0,peerId:'peer-b',slots:[slot]});
 await journal.markSending(t,op);await journal.recordReceipt(t,op,receipt);await journal.beginLocalCommit(t,op);await journal.confirmLocal(t,op,evidence);
 await journal.confirmFinished(t,op,{ownerId:t.ownerId,sessionId:receipt.sessionId,participantId:receipt.participantId,remoteWorkoutId:receipt.remoteWorkoutId,status:'finished'});
 const attempts=[],accepted=new Map();
 const transport={
  async snapshot(){return {sessionId:receipt.sessionId,revision,status,viewer:{ownerId:t.ownerId,participantId:receipt.participantId,workoutId:foreign?'other':receipt.remoteWorkoutId,role:'host',status:'finished'}}},
  async participants(){return {sessionId:receipt.sessionId,revision,status,selfParticipantId:receipt.participantId,roster:[{participantId:receipt.participantId,role:'host',status:'finished'},{participantId:'member-b',role:'participant',status:peerStatus}]}},
  async command(_t,c){
   attempts.push(structuredClone(c));
   if(accepted.has(c.operationId)){assert.deepEqual(c,accepted.get(c.operationId));return}
   if(stale){stale=false;revision++;throw Object.assign(Error('Stale revision'),{code:'40001'})}
   assert.equal(c.expectedRevision,revision);assert.equal(c.type,'close');assert.deepEqual(c.payload,{});assert.equal(peerStatus,'finished');
   accepted.set(c.operationId,structuredClone(c));revision++;status='closed';
   if(lose){lose=false;throw Error('Lost close response')}
  }
 };
 const core={finishedEvidence:()=>saved?structuredClone(evidence):null};
 const flow=()=>createSessionClose({getIdentity,journal,core,transport,makeOperationId:()=> 'close-'+(++next)});
 return {op,getIdentity,flow,attempts,accepted,peerFinish:()=>{peerStatus='finished';revision++},lose:()=>{lose=true},stale:()=>{stale=true},foreign:x=>{foreign=x},saved:x=>{saved=x},inspect:()=>journal.inspect(t),reopen:async()=>{const previous=t;journal.close();t={...t,generation:'g2'};journal=await open();await journal.bind(t,previous)},close:()=>journal.close()};
}
const a=await fixture();
try{
 let flow=a.flow();assert.equal((await flow.pending(a.getIdentity())).length,1);
 a.saved(false);await assert.rejects(flow.reconcile(a.getIdentity(),a.op),/Saved host completion/);a.saved(true);
 a.foreign(true);await assert.rejects(flow.reconcile(a.getIdentity(),a.op),/identity mismatch/);a.foreign(false);
 assert.deepEqual(await flow.reconcile(a.getIdentity(),a.op),{status:'partner-active'});assert.equal(a.attempts.length,0);
 a.peerFinish();a.lose();
 await assert.rejects(flow.reconcile(a.getIdentity(),a.op),/Lost close response/);
 const p=(await a.inspect()).operations[0];assert.equal(p.status,'closed');assert.equal(p.sessionClosed,undefined);assert.deepEqual(p.closeCommand,a.attempts[0]);
 await a.reopen();flow=a.flow();
 assert.deepEqual(await flow.reconcile(a.getIdentity(),a.op),{status:'closed'});
 assert.deepEqual(a.attempts[0],a.attempts[1]);assert.equal(a.accepted.size,1);
 assert.equal((await a.inspect()).operations[0].sessionClosed,true);
 assert.deepEqual(await flow.pending(a.getIdentity()),[]);
 assert.deepEqual(await flow.reconcile(a.getIdentity(),a.op),{status:'closed'});assert.equal(a.attempts.length,2);
 console.log('CONNECTED_SESSION_CLOSE_EXACT_RETRY_PASS');
}finally{a.close()}
const b=await fixture();
try{
 const flow=b.flow();b.peerFinish();b.stale();
 assert.deepEqual(await flow.reconcile(b.getIdentity(),b.op),{status:'refresh-required'});
 assert.equal((await b.inspect()).operations[0].closeCommand,undefined);
 assert.deepEqual(await flow.reconcile(b.getIdentity(),b.op),{status:'closed'});
 assert.notEqual(b.attempts[0].operationId,b.attempts[1].operationId);assert.equal(b.attempts[1].expectedRevision,b.attempts[0].expectedRevision+1);
 assert.equal(b.accepted.size,1);
 console.log('CONNECTED_SESSION_CLOSE_STALE_REJECTION_PASS');
}finally{b.close()}
