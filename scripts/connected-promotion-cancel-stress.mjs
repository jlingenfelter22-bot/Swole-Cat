import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createPromotionCancel} from '../src/connected/promotion-cancel.mjs';
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'slot-a',exerciseId:'bench',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
let count=0;
async function fixture(attached=true){
 let t={ownerId:'owner-a',generation:'g1'},joined=false,lose=false,failSave=false,terminal=false;
 const getIdentity=()=>structuredClone(t),name='cancel-proof-'+(++count),open=()=>openConnectedJournal({indexedDB,name,getIdentity});
 let journal=await open();await journal.bind(t);
 const op='host-op',receipt={ownerId:t.ownerId,operationId:op,sessionId:'session-a',participantId:'member-a',remoteWorkoutId:'remote-a'};
 await journal.prepare(t,{kind:'promote',operationId:op,workoutId:'local-a',structureRevision:0,peerId:'peer-b',slots:[slot]});
 if(attached){await journal.markSending(t,op);await journal.recordReceipt(t,op,receipt);await journal.beginLocalCommit(t,op);await journal.confirmLocal(t,op,{ownerId:t.ownerId,operationId:op,sessionId:receipt.sessionId,remoteWorkoutId:receipt.remoteWorkoutId,localWorkoutId:'local-a'})}
 const personal={id:'local-a',exercises:[{sets:[{weight:65,reps:11,done:true}]}],association:attached?op:null};
 const sends=[];
 const transport={async cancelPromotion(_t,id){sends.push(id);assert.equal(id,op);if(joined)throw Object.assign(Error('Joined'),{code:'42501'});terminal=true;if(lose){lose=false;throw Error('Lost response')}return {ownerId:t.ownerId,operationId:op,terminal:true}}};
 const core={clearCancelledHost(_t,e){assert.equal(terminal,true);assert.equal(e.cancelConfirmed,true);if(failSave){failSave=false;throw Error('Local save failed')}personal.association=null}};
 const flow=()=>createPromotionCancel({getIdentity,journal,core,transport});
 return {op,getIdentity,flow,personal,sends,join:()=>{joined=true},lose:()=>{lose=true},failSave:()=>{failSave=true},inspect:()=>journal.inspect(t),reopen:async()=>{const old=t;journal.close();t={...t,generation:'g2'};journal=await open();await journal.bind(t,old)},close:()=>journal.close()};
}
const a=await fixture();
try{
 let flow=a.flow();const original=structuredClone(a.personal);
 a.lose();await assert.rejects(flow.cancel(a.getIdentity(),a.op),/Lost response/);
 assert.deepEqual(a.personal,original);
 assert.equal((await a.inspect()).operations[0].cancelRequested,true);
 await a.reopen();flow=a.flow();a.failSave();
 await assert.rejects(flow.cancel(a.getIdentity(),a.op),/Local save failed/);
 assert.equal((await a.inspect()).operations[0].cancelConfirmed,true);
 assert.deepEqual(a.personal,original);
 assert.equal((await flow.cancel(a.getIdentity(),a.op)).status,'cancelled');
 assert.deepEqual(a.sends,[a.op,a.op]);
 assert.deepEqual(a.personal,{...original,association:null});
 assert.equal((await a.inspect()).operations[0].status,'closed');
 assert.deepEqual(await flow.inspect(a.getIdentity()),[]);
 assert.equal((await flow.cancel(a.getIdentity(),a.op)).status,'cancelled');
 assert.equal(a.sends.length,2);
 console.log('CONNECTED_PROMOTION_CANCEL_EXACT_RETRY_PASS');
}finally{a.close()}
const b=await fixture();
try{
 const flow=b.flow(),original=structuredClone(b.personal);b.join();
 assert.equal((await flow.cancel(b.getIdentity(),b.op)).status,'not-cancelled');
 assert.deepEqual(b.personal,original);
 const p=(await b.inspect()).operations[0];assert.equal(p.status,'attached');assert.equal(p.cancelRequested,undefined);
 console.log('CONNECTED_PROMOTION_CANCEL_JOIN_FENCE_PASS');
}finally{b.close()}
const c=await fixture(false);
try{
 assert.equal((await c.flow().cancel(c.getIdentity(),c.op)).status,'cancelled');
 assert.equal((await c.inspect()).operations[0].status,'closed');
 console.log('CONNECTED_PROMOTION_CANCEL_BEFORE_ATTACH_PASS');
}finally{c.close()}
