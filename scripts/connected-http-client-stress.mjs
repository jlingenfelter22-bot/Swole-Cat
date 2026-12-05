// Invoked only by the disposable Python HTTP server. No live credentials.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createIsolatedHttpTransport} from '../src/connected/isolated-http-transport.mjs';
import {createProfileFlow} from '../src/connected/profile-flow.mjs';
import {createFriendsFlow} from '../src/connected/friends-flow.mjs';
import {createLobbyFlow} from '../src/connected/lobby-flow.mjs';
import {initializeLocalPlan,logLocalSet,setLocalDraft,reconcileLocalPlan,personalCompletedSets} from '../src/connected/plan-reconciliation.mjs';
import {encodeCompletedSet} from '../src/connected/measurement.mjs';
import {validateStructureHistory} from '../src/connected/structure-history.mjs';

let input='';for await(const chunk of process.stdin)input+=chunk;
const {baseUrl,accounts}=JSON.parse(input);
function client(account){
 let identity={ownerId:account.ownerId,generation:'first'};
 const getIdentity=()=>structuredClone(identity);
 const transport=createIsolatedHttpTransport({baseUrl,getIdentity,getCredential:async t=>({...t,token:account.token})});
 return {transport,getIdentity,changeIdentity(t){identity=t},
  profile:createProfileFlow({getIdentity,transport:transport.profile}),
  friends:createFriendsFlow({getIdentity,transport:transport.friends}),
  lobby:createLobbyFlow({getIdentity,transport:transport.lobby,makeOperationId:randomUUID,hasActiveWorkout:()=>false})};
}
const [a,b,c]=accounts.map(client);
for(const [i,x] of [a,b,c].entries()){
 assert.equal(await x.profile.refresh(),true);
 assert.equal(x.profile.getState().phase,'create');
 assert.equal(await x.profile.create({handle:'node_fixture_'+i,displayName:'Node Fixture '+i,optIn:true,discoverable:true}),true);
}
assert.equal(await a.profile.update({displayName:'Node Host',discoverable:true}),true);
const aid=a.profile.getState().profile.publicId,bid=b.profile.getState().profile.publicId;
assert.notEqual(aid,bid);
assert.equal(await a.friends.refresh(),true);
assert.equal(await a.friends.search('node_fixture_1',a.friends.getState().view),true);
assert.equal(await a.friends.add(bid,a.friends.getState().view),true);
assert.equal(await b.friends.refresh(),true);
const request=b.friends.getState().rows[0];
assert.equal(await b.friends.respond(request.requestId,'accept',b.friends.getState().view),true);
assert.equal(await a.friends.refresh(),true);
assert.equal(a.friends.invitationCandidates()[0].publicId,bid);
const slot=(slotId,exerciseId)=>({format:'swole-cat-connected-measurement',version:1,slotId,exerciseId,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12});
const plan=[slot('bench-1','bench'),slot('row-1','row')];
assert.equal(await a.lobby.refresh(),true);
assert.equal(await a.lobby.invite(bid,plan,a.lobby.getState().view),true);
assert.equal(await b.lobby.refresh(),true);
const sid=b.lobby.getState().lobbies[0].lobbyId;
assert.equal(await b.lobby.respond(sid,'accept',b.lobby.getState().view),true);
assert.equal(await a.lobby.refresh(),true);
assert.equal(await a.lobby.start(sid,a.lobby.getState().view),true);
assert.equal(await b.lobby.refresh(),true);
assert.equal(await b.lobby.prepareHandoff(sid,b.lobby.getState().view),true);
const handoff=b.lobby.getState().handoff;
assert.equal(handoff.snapshot.viewer.ownerId,accounts[1].ownerId);
const at=a.getIdentity(),bt=b.getIdentity(),ct=c.getIdentity();
const sa=await a.transport.session.snapshot(at,sid),sb=await b.transport.session.snapshot(bt,sid);
assert.notEqual(sa.viewer.workoutId,sb.viewer.workoutId);
assert.deepEqual(handoff.snapshot.slots,sb.slots);
await assert.rejects(c.transport.session.snapshot(ct,sid),{code:'42501'});
console.log('CONNECTED_JS_CONTROLLER_NETWORK_PASS');

let local=initializeLocalPlan(sb,bt.ownerId);
const completed=encodeCompletedSet({setId:'guest-set',slotId:'bench-1',exerciseId:'bench',loadType:'external',measurement:'reps',setType:'working',done:true,load:65,loadUnit:'lb',value:11,valueUnit:'reps'});
local=logLocalSet(local,completed);
local=setLocalDraft(local,'bench-1',{setId:'guest-draft',privateNote:'local only'});
const command={version:1,sessionId:sid,operationId:randomUUID(),expectedRevision:0,type:'replace_slot',payload:{oldSlotId:'bench-1',slot:slot('machine-1','machine')}};
await assert.rejects(b.transport.session.command(bt,command),{code:'42501'});
const receipt=await a.transport.session.command(at,command);
assert.deepEqual(await a.transport.session.command(at,command),receipt);
const fresh=await b.transport.session.snapshot(bt,sid);
const next=reconcileLocalPlan(local,fresh);
assert.deepEqual(personalCompletedSets(next),[completed]);
assert.equal(next.entries.find(e=>e.slot.slotId==='bench-1').draft.privateNote,'local only');
assert.equal(next.entries.find(e=>e.slot.slotId==='machine-1').review,true);
assert.equal(next.entries.find(e=>e.slot.slotId==='bench-1').retired,true);
assert.throws(()=>reconcileLocalPlan(next,sb),/Stale snapshot/);
assert.throws(()=>reconcileLocalPlan(next,{...fresh,viewer:{...fresh.viewer,ownerId:at.ownerId}}),/Foreign/);
assert(!JSON.stringify(fresh).includes('guest-draft'));
assert(!JSON.stringify(fresh).includes('guest-set'));
console.log('CONNECTED_JS_REMOTE_RECONCILIATION_PASS');
const reorder={version:1,sessionId:sid,operationId:randomUUID(),expectedRevision:fresh.revision,type:'reorder_slots',payload:{slotIds:['row-1','machine-1']}};
await assert.rejects(b.transport.session.command(bt,reorder),{code:'42501'});
const orderReceipt=await a.transport.session.command(at,reorder);
assert.deepEqual(await a.transport.session.command(at,reorder),orderReceipt);
const adjust={version:1,sessionId:sid,operationId:randomUUID(),expectedRevision:orderReceipt.acceptedRevision,type:'change_targets',payload:{slotId:'row-1',workingSets:2,min:6,max:10}};
await assert.rejects(b.transport.session.command(bt,adjust),{code:'42501'});
await a.transport.session.command(at,adjust);
const structure=await b.transport.session.structureSnapshot(bt,sid);
assert.equal(structure.version,2);
assert.deepEqual(structure.snapshot.slots.map(x=>x.slotId),['row-1','machine-1']);
assert.deepEqual(structure.snapshot.slots[0],{...plan[1],workingSets:2,min:6,max:10});
assert.deepEqual(structure.planEvents.map(x=>x.type),['replace_slot','reorder_slots','change_targets']);
assert.deepEqual(validateStructureHistory(structure.snapshot,structure.planEvents).initialSlots,plan);
await assert.rejects(c.transport.session.structureSnapshot(ct,sid),{code:'42501'});
const corrupt=structuredClone(structure.planEvents);corrupt[1].before=['row-1','row-1'];
assert.throws(()=>validateStructureHistory(structure.snapshot,corrupt),/permutation/);
const tampered=structuredClone(structure.planEvents);tampered[2].payload.min=7;
assert.throws(()=>validateStructureHistory(structure.snapshot,tampered),/Target event mismatch/);
assert.throws(()=>validateStructureHistory(structure.snapshot,structure.planEvents.slice(1)),/Invalid structure history/);
assert.deepEqual(personalCompletedSets(next),[completed]);
assert(!JSON.stringify(structure).includes('guest-draft'));
console.log('CONNECTED_JS_STRUCTURE_HISTORY_PASS');


// A request already sent may commit, but its response cannot update a newly
// selected account, including A -> B -> A with a new generation.
let release,arrived;
const gate=new Promise(resolve=>{release=resolve});
const received=new Promise(resolve=>{arrived=resolve});
const delayed=createIsolatedHttpTransport({baseUrl,getIdentity:a.getIdentity,
 getCredential:async t=>({...t,token:accounts[0].token}),
 fetchImpl:async(...args)=>{const r=await fetch(...args);arrived();await gate;return r}});
const pending=delayed.profile.mine(at);
await received;
a.changeIdentity({ownerId:bt.ownerId,generation:'second'});
a.changeIdentity({ownerId:at.ownerId,generation:'third'});
release();
await assert.rejects(pending,{code:'STALE_IDENTITY'});
await assert.rejects(delayed.profile.mine(at),{code:'STALE_IDENTITY'});
const newAt=a.getIdentity();
const wrongToken=createIsolatedHttpTransport({baseUrl,getIdentity:a.getIdentity,getCredential:async t=>({...t,token:accounts[1].token})});
await assert.rejects(wrongToken.profile.mine(newAt),{code:'STALE_IDENTITY'});
const staleCred=createIsolatedHttpTransport({baseUrl,getIdentity:a.getIdentity,getCredential:async()=>({...at,token:accounts[0].token})});
await assert.rejects(staleCred.profile.mine(newAt),{code:'STALE_IDENTITY'});
console.log('CONNECTED_JS_OWNER_GENERATION_FENCE_PASS');
await a.transport.friends.block(newAt,bid);
await assert.rejects(b.transport.session.snapshot(bt,sid),{code:'42501'});
await assert.rejects(b.transport.session.structureSnapshot(bt,sid),{code:'42501'});
await assert.rejects(a.transport.session.command(newAt,command),{code:'42501'});
console.log('CONNECTED_JS_HTTP_CLIENT_PASS');
