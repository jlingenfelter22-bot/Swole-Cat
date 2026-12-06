import assert from 'node:assert/strict';
import {createFriendsFlow} from '../src/connected/friends-flow.mjs';
import {createMockFriendsTransport} from '../src/connected/mock-friends-transport.mjs';
let selected=null;
const getIdentity=()=>selected&&{...selected};
const mock=createMockFriendsTransport({getIdentity,accounts:[
 {ownerId:'A',publicId:'public-a',handle:'alpha',displayName:'Alpha',discoverable:true},
 {ownerId:'B',publicId:'public-b',handle:'bravo',displayName:'Bravo',discoverable:true},
 {ownerId:'C',publicId:'public-c',handle:'charlie',displayName:'Charlie',discoverable:false}
]});
let hold=null,loseAck=false,corrupt=false;
const transport={...mock,
 async list(t){const r=await mock.list(t);if(hold){const h=hold;hold=null;await h()}return corrupt?r.map(x=>({...x,ownerId:'private'})):r;},
 async request(t,p){const r=await mock.request(t,p);if(loseAck){loseAck=false;throw Error('Lost acknowledgement');}return r;}
};
const flow=createFriendsFlow({getIdentity,transport});
const view=()=>flow.getState().view;
const rows=()=>flow.getState().rows;
async function select(ownerId,generation){selected=ownerId?{ownerId,generation}:null;flow.identityChanged();if(selected)assert(await flow.refresh());}
const search=h=>flow.search(h,view());
const add=p=>flow.add(p,view());
const respond=(r,action)=>flow.respond(r.requestId,action,view());
assert.equal(flow.getState().phase,'signed-out');
await select('A','a1');
assert.equal(rows().length,0);
assert(await search(' @BRAVO '));
assert.equal(flow.getState().result.publicId,'public-b');
assert(await add('public-b'));
assert.equal(rows()[0].direction,'outgoing');
assert.equal(flow.invitationCandidates().length,0);
assert.equal(await respond(rows()[0],'accept'),false);
assert.equal(await add('public-b'),false);
const previousView=view();
await select('B','b1');
assert.equal(await flow.respond(rows()[0].requestId,'accept',previousView),false);
assert.equal(rows()[0].direction,'incoming');
assert(await respond(rows()[0],'accept'));
assert.deepEqual(flow.invitationCandidates().map(p=>p.publicId),['public-a']);
await select('A','a2');
assert.deepEqual(flow.invitationCandidates().map(p=>p.publicId),['public-b']);
mock.setDiscoverable('B',false);assert(await search('bravo'));
assert.equal(flow.getState().result,null);assert.equal(rows()[0].status,'accepted');
assert(await flow.block('public-b',view()));
assert.equal(rows().length,0);assert.deepEqual(flow.getState().blocked,[{publicId:'public-b',handle:'bravo'}]);
await select('B','b2');assert.deepEqual(flow.getState().blocked,[]);assert(await search('alpha'));assert.equal(flow.getState().result,null);
assert.equal(await flow.unblock('public-a',view()),false);
await select('A','a3');assert(await flow.unblock('public-b',view()));assert.equal(rows().length,0);
assert.equal(flow.getState().blocked.length,0);
console.log('CONNECTED_FRIENDS_FLOW_ACTIONS_PASS');
mock.setDiscoverable('B',true);
assert(await search('bravo'));
loseAck=true;assert.equal(await add('public-b'),false);assert.equal(flow.getState().phase,'refresh-required');
assert.deepEqual(flow.invitationCandidates(),[]);assert(await flow.refresh());assert.equal(rows()[0].status,'pending');
assert(await respond(rows()[0],'cancel'));assert.equal(rows().length,0);
await select('B','b3');assert(await search('alpha'));assert(await add('public-a'));
await select('A','a4');assert(await respond(rows()[0],'decline'));
assert.equal(rows().length,0);assert(await search('charlie'));assert.equal(flow.getState().result,null);
console.log('CONNECTED_FRIENDS_FLOW_RECOVERY_PASS');
let arrived,release;const entered=new Promise(r=>{arrived=r}),gate=new Promise(r=>{release=r});
hold=async()=>{arrived();await gate;};
const late=flow.refresh();await entered;
assert.equal(await search('bravo'),false);
await select('B','b4');await select('A','a5');release();assert.equal(await late,false);
assert.equal(flow.getState().phase,'ready');
await search('bravo');assert(await add('public-b'));
corrupt=true;assert.equal(await flow.refresh(),false);assert.equal(rows().length,0);assert.equal(flow.getState().phase,'refresh-required');
corrupt=false;assert(await flow.refresh());
mock.setEligible('A',false);assert.equal(await flow.refresh(),false);assert.deepEqual(flow.invitationCandidates(),[]);
await select(null,null);assert.equal(flow.getState().phase,'signed-out');assert.deepEqual(flow.getState().rows,[]);
console.log('CONNECTED_FRIENDS_FLOW_OWNER_PASS');
console.log('CONNECTED_FRIENDS_FLOW_PASS');
