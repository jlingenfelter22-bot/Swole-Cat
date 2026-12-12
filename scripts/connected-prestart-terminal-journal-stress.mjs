import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createPrestartLobby} from '../src/connected/prestart-lobby.mjs';
import {encodePlanSlot} from '../src/connected/measurement.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
let t={ownerId:id(1),generation:'g1'},active=false,mode='loss',calls=[];
const getIdentity=()=>({...t}),open=()=>openConnectedJournal({indexedDB,name:'prestart-cancel-proof',getIdentity});
let journal=await open();await journal.bind(t);
const peerId=id(2),operationId=id(3),slots=[encodePlanSlot({slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'})];
const intent={peerId,operationId,slots};
const transport={async lobbies(){return []},async invite(){throw Error('Unexpected create')},async cancelPrestart(ctx,op){
 calls.push({ownerId:ctx.ownerId,op});
 if(mode==='loss')throw Object.assign(Error('lost reply'),{code:'UNCONFIRMED'});
 if(mode==='denied')throw Object.assign(Error('denied'),{code:'42501'});
 return {ownerId:mode==='foreign'?id(9):ctx.ownerId,operationId:op,terminal:true};
}};
const flow=()=>createPrestartLobby({getIdentity,hasActiveWorkout:()=>active,journal,transport,friends:{},makeOperationId:()=>id(4)});
try{
 await journal.reservePrestartInvite(t,intent);
 const h=flow();active=true;
 await assert.rejects(h.cancelUnconfirmed(t,operationId),{code:'UNCONFIRMED'});
 assert.equal((await h.inspect(t)).status,'invite-cancel-pending');
 await assert.rejects(journal.confirmPrestartInvite(t,intent,{lobbyId:id(5),direction:'outgoing',peer:{publicId:peerId},status:'pending',revision:1}),/proof mismatch/);
 const prior=t;journal.close();t={...t,generation:'g2'};journal=await open();await journal.bind(t,prior);
 const resumed=flow();active=false;
 await assert.rejects(resumed.retryInvite(t,operationId),/Recover pending/);
 mode='foreign';await assert.rejects(resumed.cancelUnconfirmed(t,operationId),/evidence required/);
 assert.equal((await resumed.inspect(t)).status,'invite-cancel-pending');
 mode='denied';await assert.rejects(resumed.cancelUnconfirmed(t,operationId),{code:'42501'});
 assert.equal((await resumed.inspect(t)).status,'invite-unconfirmed');
 assert.deepEqual((await journal.inspect(t)).prestartInvite,intent);
 mode='ok';active=true;
 assert.deepEqual(await resumed.cancelUnconfirmed(t,operationId),{status:'cancelled'});
 assert.equal((await resumed.inspect(t)).status,'ready');
 assert(calls.every(c=>c.ownerId===t.ownerId&&c.op===operationId));
 await journal.reservePrestartInvite(t,{...intent,operationId:id(4)});
 console.log('CONNECTED_PRESTART_TERMINAL_JOURNAL_PASS');
}finally{journal.close()}
