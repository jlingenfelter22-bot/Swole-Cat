import assert from 'node:assert/strict';
import {createProfileFlow} from '../src/connected/profile-flow.mjs';
import {createMockIdentityTransport} from '../src/connected/mock-identity-transport.mjs';
let selected=null;
const getIdentity=()=>selected&&{...selected};
const mock=createMockIdentityTransport({getIdentity,accounts:['A','B']});
let holdMine=null,holdCreate=null,loseAck=false;
const transport={...mock,
 async mine(t){const result=await mock.mine(t);if(holdMine){const wait=holdMine;holdMine=null;await wait()}return result;},
 async create(t,p){await mock.create(t,p);if(holdCreate){const wait=holdCreate;holdCreate=null;await wait()}if(loseAck){loseAck=false;throw Error('lost response');}}
};
const flow=createProfileFlow({getIdentity,transport});
const select=(ownerId,generation)=>{selected=ownerId?{ownerId,generation}:null;flow.identityChanged()};
const make=(handle,displayName,discoverable=false)=>({handle,displayName,optIn:true,discoverable});
assert.equal(flow.getState().phase,'signed-out');
assert.equal(await flow.create(make('name','Name')),false);
select('A','a1');assert.equal(flow.getState().phase,'idle');
assert(await flow.refresh());assert.equal(flow.getState().phase,'create');
assert.equal(await flow.create({...make('jakeswole','Jake'),optIn:false}),false);
assert.equal(flow.getState().phase,'create');
assert(await flow.create(make('@JakeSwole','Jake L')));
let p=flow.getState().profile;
assert.equal(p.handle,'jakeswole');assert.equal(p.discoverable,false);
assert.equal(await flow.update({displayName:'Other',discoverable:true,expectedRevision:77}),false);
assert(await flow.update({displayName:'Jake',discoverable:true}));
assert.equal(flow.getState().profile.revision,2);
assert(await flow.setParticipation(false));assert.equal(flow.getState().phase,'disabled');
assert(await flow.setParticipation(true));assert.equal(flow.getState().profile.discoverable,false);
select('B','b1');assert.equal(flow.getState().profile,null);
assert(await flow.refresh());
assert.equal(await flow.create(make(' @JAKEswole ','Partner')),false);
assert.equal(flow.getState().phase,'create');
assert.equal(flow.getState().error,'That username is already taken. Choose another username.');
assert.equal(flow.getState().profile,null);
loseAck=true;
assert.equal(await flow.create(make('partner','Partner')),false);
assert.equal(flow.getState().phase,'refresh-required');
assert(await flow.refresh());assert.equal(flow.getState().profile.handle,'partner');
console.log('CONNECTED_PROFILE_CREATE_RECOVERY_PASS');
mock.setEligible('B',false);assert(await flow.refresh());assert.equal(flow.getState().phase,'unavailable');
assert.equal(await flow.update({displayName:'Denied',discoverable:false}),false);
assert(await flow.setParticipation(false));
assert.equal(await flow.setParticipation(true),false);
mock.setEligible('B',true);assert(await flow.refresh());assert.equal(flow.getState().phase,'disabled');
assert(await flow.setParticipation(true));
console.log('CONNECTED_PROFILE_ENTITLEMENT_PASS');
let arrived,release;
const entered=new Promise(r=>{arrived=r}),gate=new Promise(r=>{release=r});
holdMine=async()=>{arrived();await gate};
const old=flow.refresh();await entered;
select('A','a2');assert(await flow.refresh());
assert.equal(flow.getState().profile.handle,'jakeswole');
select('B','b2');assert(await flow.refresh());
release();assert.equal(await old,false);
assert.equal(flow.getState().profile.handle,'partner');
assert.equal(flow.getState().busy,false);
select(null,null);assert.equal(flow.getState().profile,null);
console.log('CONNECTED_PROFILE_STALE_READ_PASS');
// A create can commit under the original owner before its response arrives.
// It must not populate the newly selected account, and transport rejects old
// generation contexts if request has not yet been accepted.
let now={ownerId:'C',generation:'c1'};
const m=createMockIdentityTransport({getIdentity:()=>now,accounts:['C','D']});
let seen,unblock;
const seenGate=new Promise(r=>{seen=r}),blocked=new Promise(r=>{unblock=r});
const flow2=createProfileFlow({getIdentity:()=>now,transport:{...m,async create(t,p){await m.create(t,p);seen();await blocked;}}});
await flow2.refresh();
const creating=flow2.create(make('first','First'));await seenGate;
assert.equal(await flow2.create(make('second','Second')),false);
now={ownerId:'D',generation:'d1'};flow2.identityChanged();await flow2.refresh();
unblock();assert.equal(await creating,false);assert.equal(flow2.getState().phase,'create');
await assert.rejects(m.create({ownerId:'C',generation:'c1'},make('wrong','Wrong')));
now={ownerId:'C',generation:'c2'};flow2.identityChanged();await flow2.refresh();
assert.equal(flow2.getState().profile.handle,'first');
// Concurrent update made by a second client: no blind overwrite.
await m.update(now,{expectedRevision:1,displayName:'Changed elsewhere',discoverable:false});
assert.equal(await flow2.update({displayName:'Old edit',discoverable:true}),false);
assert.equal(flow2.getState().phase,'refresh-required');await flow2.refresh();
assert.equal(flow2.getState().profile.displayName,'Changed elsewhere');
// Malformed server profile must fail closed, including accidental owner fields.
const bad=createProfileFlow({getIdentity:()=>now,transport:{...m,async mine(t){const v=await m.mine(t);return {...v,profile:{...v.profile,ownerId:'private'}};}}});
assert.equal(await bad.refresh(),false);assert.equal(bad.getState().profile,null);
assert.equal(bad.getState().phase,'refresh-required');
console.log('CONNECTED_PROFILE_STALE_WRITE_PASS');
console.log('CONNECTED_PROFILE_FLOW_PASS');
