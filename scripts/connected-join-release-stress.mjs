import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createGuestInvitation} from '../src/connected/guest-invitation.mjs';
let serial=0;
async function fixture(){
 let t={ownerId:'owner-a',generation:'g1'},active=false,lose=false,foreign=false;
 const getIdentity=()=>structuredClone(t),name='join-release-'+(++serial),open=()=>openConnectedJournal({indexedDB,name,getIdentity});
 let journal=await open();await journal.bind(t);
 const op='join-op',lobbyId='session-a',receipt={ownerId:t.ownerId,operationId:op,sessionId:lobbyId,participantId:'member-a',remoteWorkoutId:'remote-a'};
 await journal.prepare(t,{kind:'join',operationId:op,lobbyId,revision:1});
 await journal.markSending(t,op);
 const attempts=[],tombstones=new Set();
 const transport={async cancelJoin(_t,p){
  attempts.push(structuredClone(p));assert.deepEqual(p,{lobbyId,operationId:op});tombstones.add(op);
  if(lose){lose=false;throw Error('Lost release response')}
  return {ownerId:t.ownerId,operationId:op,sessionId:foreign?'other':lobbyId,terminal:true};
 },async join(){throw Error('Unexpected acceptance')},async structureSnapshot(){throw Error('Unexpected snapshot')}};
 const guest={recover(){throw Error('Unexpected recovery')},launch(){throw Error('Unexpected launch')}};
 const flow=()=>createGuestInvitation({getIdentity,hasActiveWorkout:()=>active,journal,guest,transport,makeOperationId:()=> 'next-op'});
 return {op,lobbyId,getIdentity,flow,attempts,tombstones,active:()=>{active=true},lose:()=>{lose=true},foreign:x=>{foreign=x},inspect:()=>journal.inspect(t),record:()=>journal.recordReceipt(t,op,receipt),prepare:()=>journal.prepare(t,{kind:'join',operationId:'next-op',lobbyId:'next-lobby',revision:1}),reopen:async()=>{const old=t;journal.close();t={...t,generation:'g2'};journal=await open();await journal.bind(t,old)},close:()=>journal.close()};
}
const a=await fixture();
try{
 let flow=a.flow();a.active();a.lose();
 await assert.rejects(flow.release(a.getIdentity(),a.op),/Lost release response/);
 assert.equal((await flow.inspect(a.getIdentity())).status,'join-release-pending');
 await assert.rejects(a.record(),/Join release pending/);
 await assert.rejects(flow.retry(a.getIdentity(),a.op),/Recover pending departure or join release first/);
 await a.reopen();flow=a.flow();
 assert.equal((await flow.release(a.getIdentity(),a.op)).status,'released');
 assert.deepEqual(a.attempts[0],a.attempts[1]);assert.equal(a.tombstones.size,1);
 assert.equal((await flow.inspect(a.getIdentity())).status,'ready');
 assert.equal((await flow.release(a.getIdentity(),a.op)).status,'released');assert.equal(a.attempts.length,2);
 await a.prepare();
 console.log('CONNECTED_JOIN_RELEASE_RESTART_PASS');
}finally{a.close()}
const b=await fixture();
try{
 let flow=b.flow();b.foreign(true);
 await assert.rejects(flow.release(b.getIdentity(),b.op),/Join release evidence required/);
 assert.equal((await b.inspect()).operations[0].status,'sending');
 b.foreign(false);assert.equal((await flow.release(b.getIdentity(),b.op)).status,'released');
 console.log('CONNECTED_JOIN_RELEASE_FOREIGN_PROOF_PASS');
}finally{b.close()}
const c=await fixture();
try{
 await c.record();
 await assert.rejects(c.flow().release(c.getIdentity(),c.op),/Join release unavailable/);
 assert.equal(c.attempts.length,0);
 assert.equal((await c.inspect()).operations[0].status,'received');
 console.log('CONNECTED_JOIN_RELEASE_RECEIPT_WINS_PASS');
}finally{c.close()}
