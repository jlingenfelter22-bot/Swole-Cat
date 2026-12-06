import assert from 'node:assert/strict';
import {createLobbyFlow} from '../src/connected/lobby-flow.mjs';
import {createMockLobbyTransport} from '../src/connected/mock-lobby-transport.mjs';
import {encodePlanSlot} from '../src/connected/measurement.mjs';
let selected=null,clock=1000000,count=0,held=null,failBefore=false,failAfter=false,wrongOwner=false,active=false;
const getIdentity=()=>selected&&{...selected};
const mock=createMockLobbyTransport({getIdentity,now:()=>clock,accounts:[
 {ownerId:'A',publicId:'public-a',handle:'alpha',displayName:'Alpha'},
 {ownerId:'B',publicId:'public-b',handle:'bravo',displayName:'Bravo'},
 {ownerId:'C',publicId:'public-c',handle:'charlie',displayName:'Charlie'}
]});
mock.connect('A','B');
const operations=[];
const transport={...mock,async invite(t,p){
 operations.push(structuredClone(p));
 if(failBefore){failBefore=false;throw Error('network unavailable')}
 const r=await mock.invite(t,p);
 if(failAfter){failAfter=false;throw Error('lost response')}
 return r;
},async snapshot(t,id){const r=await mock.snapshot(t,id);if(held){const h=held;held=null;await h()}if(wrongOwner)r.viewer.ownerId='C';return r;}};
const flow=createLobbyFlow({getIdentity,transport,now:()=>clock,makeOperationId:()=> 'op-'+(++count),hasActiveWorkout:()=>active});
const view=()=>flow.getState().view;
const lobby=()=>flow.getState().lobbies[0];
const plan=[encodePlanSlot({slotId:'bench-1',exerciseId:'bench',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'})];
async function select(ownerId,generation){selected=ownerId?{ownerId,generation}:null;flow.identityChanged();if(selected)assert(await flow.refresh());}
await select('A','a1');
assert.deepEqual(flow.getState().friends.map(p=>p.publicId),['public-b']);
assert.equal(await flow.invite('public-c',plan,view()),false);
active=true;assert.equal(await flow.invite('public-b',plan,view()),false);active=false;
failBefore=true;assert.equal(await flow.invite('public-b',plan,view()),false);
assert.equal(flow.getState().phase,'refresh-required');
assert(await flow.refresh());assert(flow.getState().canRetryInvite);
assert(await flow.retryInvite(view()));
assert.deepEqual(operations[0],operations[1]);
assert.equal(lobby().status,'pending');
assert.equal(await flow.start(lobby().lobbyId,view()),false);
const oldView=view();
await select('B','b1');
assert.equal(await flow.respond(lobby().lobbyId,'accept',oldView),false);
active=true;assert.equal(await flow.respond(lobby().lobbyId,'accept',view()),false);active=false;
assert(await flow.respond(lobby().lobbyId,'accept',view()));
assert.equal(await flow.start(lobby().lobbyId,view()),false);
await select('A','a2');
assert(await flow.start(lobby().lobbyId,view()));
const sessionId=lobby().lobbyId;
assert(await flow.prepareHandoff(sessionId,view()));
const host=flow.getState().handoff;
assert.equal(host.snapshot.viewer.role,'host');
assert.deepEqual(host.snapshot.slots,plan);
await select('B','b2');
assert.equal(flow.getState().handoff,null);
assert(await flow.prepareHandoff(sessionId,view()));
assert.equal(flow.getState().handoff.snapshot.viewer.role,'participant');
assert.notEqual(flow.getState().handoff.snapshot.viewer.workoutId,host.snapshot.viewer.workoutId);
console.log('CONNECTED_LOBBY_FLOW_START_PASS');
wrongOwner=true;assert.equal(await flow.prepareHandoff(sessionId,view()),false);
assert.equal(flow.getState().handoff,null);wrongOwner=false;assert(await flow.refresh());
let arrived,release;const entered=new Promise(r=>arrived=r),gate=new Promise(r=>release=r);
held=async()=>{arrived();await gate;};
const late=flow.prepareHandoff(sessionId,view());await entered;
await select('A','a3');await select('B','b3');release();assert.equal(await late,false);assert.equal(flow.getState().handoff,null);
mock.revoke('A','B');assert(await flow.refresh());assert.equal(flow.getState().lobbies.length,0);
assert.equal(await flow.prepareHandoff(sessionId,view()),false);
mock.connect('A','B');
await select('A','a4');
failAfter=true;assert.equal(await flow.invite('public-b',plan,view()),false);
assert(await flow.refresh());assert.equal(lobby().status,'pending');assert.equal(flow.getState().canRetryInvite,false);
assert(await flow.respond(lobby().lobbyId,'cancel',view()));
assert.equal(flow.getState().lobbies.length,0);
assert(await flow.invite('public-b',plan,view()));
await select('B','b4');
assert(await flow.respond(lobby().lobbyId,'decline',view()));
await select('A','a5');
assert(await flow.invite('public-b',plan,view()));
await select('B','b5');
clock+=600001;
assert.equal(await flow.respond(lobby().lobbyId,'accept',view()),false);
assert(await flow.refresh());assert.equal(flow.getState().lobbies.length,0);
await select(null,null);assert.equal(flow.getState().phase,'signed-out');
console.log('CONNECTED_LOBBY_FLOW_RECOVERY_PASS');
console.log('CONNECTED_LOBBY_FLOW_PASS');
