import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createDepartureRecovery} from '../src/connected/departure-recovery.mjs';
let serial=0;
async function fixture(){
 let t={ownerId:'owner-a',generation:'g1'},lose=false,failSave=false,foreign=false,terminal=false;
 const getIdentity=()=>structuredClone(t),name='departure-proof-'+(++serial),open=()=>openConnectedJournal({indexedDB,name,getIdentity});
 let journal=await open();await journal.bind(t);
 const op='join-op',receipt={ownerId:t.ownerId,operationId:op,sessionId:'session-a',participantId:'member-a',remoteWorkoutId:'remote-a'};
 await journal.prepare(t,{kind:'join',operationId:op,lobbyId:receipt.sessionId,revision:1});
 await journal.markSending(t,op);await journal.recordReceipt(t,op,receipt);await journal.beginLocalCommit(t,op);
 await journal.confirmLocal(t,op,{ownerId:t.ownerId,operationId:op,sessionId:receipt.sessionId,remoteWorkoutId:receipt.remoteWorkoutId,localWorkoutId:'local-a'});
 const personal={id:'local-a',exercises:[{sets:[{weight:65,reps:11,done:true}],notes:'private'}],association:op};
 const sends=[];
 const transport={async leave(_t,request){
  sends.push(structuredClone(request));assert.deepEqual(request,{sessionId:receipt.sessionId,participantId:receipt.participantId,remoteWorkoutId:receipt.remoteWorkoutId});
  terminal=true;if(lose){lose=false;throw Error('Lost departure response')}
  return {ownerId:t.ownerId,...request,remoteWorkoutId:foreign?'foreign':request.remoteWorkoutId,status:'removed'};
 }};
 const core={clearDepartedAssociation(_t,e){assert.equal(terminal,true);assert.equal(e.departureProof.status,'removed');if(failSave){failSave=false;throw Error('Local save failed')}personal.association=null}};
 const flow=()=>createDepartureRecovery({getIdentity,journal,core,transport});
 return {op,getIdentity,flow,personal,sends,lose:()=>{lose=true},failSave:()=>{failSave=true},foreign:x=>{foreign=x},inspect:()=>journal.inspect(t),reserveFinish:()=>journal.reserveFinish(t,op,{version:1,sessionId:receipt.sessionId,operationId:'finish-1',expectedRevision:1,type:'finish_self',payload:{workoutId:receipt.remoteWorkoutId}}),reopen:async()=>{const old=t;journal.close();t={...t,generation:'g2'};journal=await open();await journal.bind(t,old)},close:()=>journal.close()};
}
const a=await fixture();
try{
 let flow=a.flow();const original=structuredClone(a.personal);
 assert.equal((await flow.pending(a.getIdentity())).length,1);
 a.lose();await assert.rejects(flow.leave(a.getIdentity(),a.op),/Lost departure response/);
 assert.deepEqual(a.personal,original);
 assert.equal((await a.inspect()).operations[0].departureRequested,true);
 await assert.rejects(a.reserveFinish(),/Invalid finish reservation/);
 await a.reopen();flow=a.flow();a.failSave();
 await assert.rejects(flow.leave(a.getIdentity(),a.op),/Local save failed/);
 assert.equal((await a.inspect()).operations[0].departureProof.status,'removed');
 assert.deepEqual(a.personal,original);
 assert.equal((await flow.leave(a.getIdentity(),a.op)).status,'departed');
 assert.equal(a.sends.length,2);assert.deepEqual(a.sends[0],a.sends[1]);
 assert.deepEqual(a.personal,{...original,association:null});
 assert.equal((await a.inspect()).operations[0].status,'closed');
 assert.deepEqual(await flow.pending(a.getIdentity()),[]);
 assert.equal((await flow.leave(a.getIdentity(),a.op)).status,'departed');assert.equal(a.sends.length,2);
 console.log('CONNECTED_DEPARTURE_EXACT_RETRY_PASS');
}finally{a.close()}
const b=await fixture();
try{
 const flow=b.flow(),original=structuredClone(b.personal);b.foreign(true);
 await assert.rejects(flow.leave(b.getIdentity(),b.op),/Departure evidence required/);
 assert.deepEqual(b.personal,original);
 assert.equal((await b.inspect()).operations[0].departureProof,undefined);
 b.foreign(false);assert.equal((await flow.leave(b.getIdentity(),b.op)).status,'departed');
 console.log('CONNECTED_DEPARTURE_FOREIGN_PROOF_FENCE_PASS');
}finally{b.close()}
