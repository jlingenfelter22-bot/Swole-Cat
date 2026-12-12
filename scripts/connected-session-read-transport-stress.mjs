import assert from 'node:assert/strict';
import {createSupabaseSessionReadTransport} from '../src/connected/supabase-profile-transport.mjs';
import {createSessionWatch} from '../src/connected/session-watch.mjs';
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',member='44444444-4444-4444-8444-444444444444',workout='55555555-5555-4555-8555-555555555555';
const origin='https://session-sync.invalid',now=1700000000000;
let context={ownerId:owner,generation:'g1',sessionId:session,participantId:member,remoteWorkoutId:workout,workoutId:'local'},enabled=true,calls=[],hold=null;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:sid,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
let p={sessionId:session,revision:2,planRevision:2,status:'active',selfParticipantId:member,roster:[{participantId:member,role:'host',status:'active'}],peerStatus:'pending'};
let s={version:2,snapshot:{sessionId:session,revision:2,planRevision:2,status:'active',slots:[{...slot,workingSets:4}],retired:[],viewer:{participantId:member,workoutId:workout,role:'host',status:'active',authorityRevision:1}},planEvents:[{planRevision:2,revision:2,type:'change_targets',payload:{slotId:'bench',workingSets:4,min:8,max:12},before:slot}]};
const t=createSupabaseSessionReadTransport({providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity:()=>context,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>enabled,now:()=>now,fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1);calls.push(route);assert.deepEqual(JSON.parse(o.body),{p_session:session});assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');
 if(hold)await hold;return Response.json(route==='participation_snapshot'?p:s);
}});
const read=await t.structure(context,session);
assert.equal(read.snapshot.planRevision,1);assert.equal(read.snapshot.viewer.ownerId,owner);assert.equal(read.planEvents[0].planRevision,1);
assert.equal((await t.participation(context,session)).planRevision,1);
s.planEvents[0].before={...slot,min:9}; // corrupt before still reconstructs a possible plan, so test wrong after instead
s.planEvents[0].payload.workingSets=5;
await assert.rejects(t.structure(context,session),{code:'UNCONFIRMED'});
s.planEvents[0].before=slot;s.planEvents[0].payload.workingSets=4;
p.roster[0].ownerId=owner;await assert.rejects(t.participation(context,session),{code:'UNCONFIRMED'});delete p.roster[0].ownerId;
let timers=new Map(),serial=0,seen=[];
const w=createSessionWatch({getContext:()=>structuredClone(context),canRead:()=>enabled,read:t.participation,publish:x=>seen.push(x),intervalMs:500,maxIntervalMs:2000,schedule:(f,d)=>{timers.set(++serial,{f,d});return serial},cancel:k=>timers.delete(k)});
async function fire(){const [k,v]=[...timers][0];timers.delete(k);v.f();await new Promise(r=>setTimeout(r,10))}
w.start();await fire();assert.equal(seen.at(-1).planRevision,1);
p={...p,revision:3,peerStatus:'expired'};await fire();assert.equal(seen.at(-1).peerStatus,'expired');
let resolve;hold=new Promise(r=>resolve=r);const old=seen.length;await fire();context={...context,generation:'g2'};resolve();hold=null;await new Promise(r=>setTimeout(r,10));assert.equal(seen.length,old);
w.stop();const n=calls.length;enabled=false;await assert.rejects(t.structure(context,session),{code:'42501'});assert.equal(calls.length,n);assert.equal(timers.size,0);
console.log('CONNECTED_SESSION_READ_TRANSPORT_PASS');
