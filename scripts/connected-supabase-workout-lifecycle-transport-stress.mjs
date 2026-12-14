import assert from 'node:assert/strict';
import {createSupabaseWorkoutLifecycleTransport} from '../src/connected/supabase-profile-transport.mjs';
import {joinDropin} from '../src/connected/dropin-handoff.mjs';
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',auth='33333333-3333-4333-8333-333333333333',member='44444444-4444-4444-8444-444444444444',remote='55555555-5555-4555-8555-555555555555',peer='66666666-6666-4666-8666-666666666666',op='77777777-7777-4777-8777-777777777777';
const origin='https://lifecycle.invalid',now=1700000000000;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:auth,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
const t={ownerId:owner,generation:'g1'};
let identity={...t},enabled=true,calls=[],mode='ok',hold=null,active=false;
const lobby={lobbyId:session,revision:1,status:'pending',direction:'outgoing',expiresAt:'2026-12-11T20:10:00+00:00',peer:{publicId:peer,handle:'training_buddy'}};
const dropin={...lobby,revision:2,status:'started',direction:'incoming',joinState:'pending'};
const joined={sessionId:session,participantId:member,remoteWorkoutId:remote};
const proof={ownerId:owner,operationId:op,...joined,role:'host',status:'active',revision:1,planRevision:1,slots:[slot]};
const transport=createSupabaseWorkoutLifecycleTransport({providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity:()=>identity,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>enabled,now:()=>now,fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1),body=JSON.parse(o.body);calls.push({route,body});
 assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer '+token);
 assert.equal(o.headers['Content-Profile'],'connected_identity_api');
 if(hold)await hold;
 if(mode==='lost')throw Error('response lost');
 if(mode==='denied')return Response.json({code:'42501'},{status:403});
 if(mode==='stale')return Response.json({code:'PT409'},{status:409});
 const replies={invite_workout:lobby,workout_lobbies:[lobby],preview_workout_invite:{lobbyId:session,revision:1,slots:[slot]},
 respond_workout:body.p_action==='accept'?{...lobby,revision:2,status:'accepted',direction:'incoming'}:{status:body.p_action==='cancel'?'cancelled':'declined'},
 start_workout:{sessionId:session,status:'started'},promote_workout:proof,dropin_invites:[dropin],join_dropin:joined,
 decline_dropin:true,promotion_status:{ownerId:owner,operationId:op,sessionId:session,status:'pending'},
 cancel_promotion:{ownerId:owner,operationId:op,terminal:true},cancel_join:{ownerId:owner,operationId:op,sessionId:session,terminal:true},
 leave_session:{ownerId:owner,...joined,status:'removed'},
 structure_snapshot:{version:2,snapshot:{sessionId:session,revision:2,planRevision:1,status:'active',slots:[slot],retired:[],viewer:{participantId:member,workoutId:remote,role:'participant',status:'active',authorityRevision:2}},planEvents:[]}};
 assert(Object.hasOwn(replies,route));
 let result=structuredClone(replies[route]);
 if(mode==='foreign')result.ownerId=peer;
 if(mode==='extra')result.privateWeight=100;
 if(mode==='wrongJoin')result.sessionId=peer;
 if(mode==='wrongTerminal')result.terminal=false;
 return Response.json(result);
}});
const intent={kind:'promote',operationId:op,workoutId:'local-private-workout',structureRevision:3,peerId:peer,slots:[slot]};
const join={lobbyId:session,revision:2,operationId:op};
const expected=(route,body)=>assert.deepEqual(calls.at(-1),{route,body});
assert.deepEqual(await transport.invite(t,{peerId:peer,operationId:op,slots:[slot]}),lobby);
expected('invite_workout',{p_peer:peer,p_operation:op,p_slots:[slot]});
assert.deepEqual(await transport.lobbies(t),[lobby]);expected('workout_lobbies',{});
assert.deepEqual(await transport.preview(t,session),{lobbyId:session,revision:1,slots:[slot]});
expected('preview_workout_invite',{p_lobby:session});
assert.equal((await transport.respond(t,{lobbyId:session,revision:1,action:'accept'})).status,'accepted');
expected('respond_workout',{p_lobby:session,p_revision:1,p_action:'accept'});
assert.deepEqual(await transport.respond(t,{lobbyId:session,revision:1,action:'decline'}),{status:'declined'});
assert.deepEqual(await transport.respond(t,{lobbyId:session,revision:1,action:'cancel'}),{status:'cancelled'});
assert.deepEqual(await transport.start(t,{lobbyId:session,revision:2}),{sessionId:session,status:'started'});
expected('start_workout',{p_lobby:session,p_revision:2});
assert.deepEqual(await transport.promote(t,intent),{...proof,planRevision:0});
expected('promote_workout',{p_peer:peer,p_operation:op,p_slots:[slot]});
assert.deepEqual(await transport.dropinInvites(t),[dropin]);expected('dropin_invites',{});
assert.deepEqual(await transport.join(t,join),joined);expected('join_dropin',{p_lobby:session,p_revision:2,p_operation:op});
const handoff=await joinDropin({context:t,request:join,getIdentity:()=>identity,hasActiveWorkout:()=>active,transport});
assert.equal(handoff.status,'ready');assert.equal(handoff.handoff.snapshot.planRevision,0);
assert.equal(handoff.handoff.snapshot.viewer.ownerId,owner);
assert.equal((await transport.structure(t,session)).snapshot.planRevision,0);
active=true;const before=calls.length;
assert.equal((await joinDropin({context:t,request:join,getIdentity:()=>identity,hasActiveWorkout:()=>active,transport})).status,'active-workout');
assert.equal(calls.length,before);active=false;
assert.equal(await transport.declineDropin(t,{lobbyId:session,revision:2}),true);
expected('decline_dropin',{p_lobby:session,p_revision:2});
assert.equal((await transport.promotionStatus(t,op)).status,'pending');expected('promotion_status',{p_operation:op});
assert.deepEqual(await transport.cancelPromotion(t,op),{ownerId:owner,operationId:op,terminal:true});
expected('cancel_promotion',{p_operation:op});
assert.deepEqual(await transport.cancelJoin(t,{lobbyId:session,operationId:op}),{ownerId:owner,operationId:op,sessionId:session,terminal:true});
expected('cancel_join',{p_lobby:session,p_operation:op});
assert.deepEqual(await transport.leave(t,joined),{ownerId:owner,...joined,status:'removed'});
expected('leave_session',{p_session:session,p_participant:member,p_workout:remote});
const n=calls.length;
for(const invoke of [()=>transport.promote(t,{...intent,slots:[{...slot,weight:65}]}),()=>transport.join(t,{...join,operationId:'local-op'}),()=>transport.leave(t,{...joined,ownerId:owner}),()=>transport.invite(t,{peerId:peer,operationId:op,slots:[slot,slot]}),()=>transport.respond(t,{lobbyId:session,revision:0,action:'accept'})]){
 await assert.rejects(async()=>invoke(),{code:'22023'});
}
assert.equal(calls.length,n);
for(const [m,invoke] of [['foreign',()=>transport.promote(t,intent)],['wrongJoin',()=>transport.join(t,join)],['wrongTerminal',()=>transport.cancelPromotion(t,op)],['extra',()=>transport.leave(t,joined)]]){
 mode=m;await assert.rejects(invoke(),{code:'UNCONFIRMED'});
}
mode='stale';await assert.rejects(transport.join(t,join),{code:'40001'});
mode='denied';await assert.rejects(transport.leave(t,joined),{code:'42501'});
for(const invoke of [()=>transport.promote(t,intent),()=>transport.join(t,join),()=>transport.cancelPromotion(t,op),()=>transport.cancelJoin(t,{lobbyId:session,operationId:op}),()=>transport.leave(t,joined)]){
 mode='lost';const count=calls.length;await assert.rejects(invoke(),{code:'UNCONFIRMED'});assert.equal(calls.length,count+1);
 const sent=calls.at(-1);mode='ok';await invoke();assert.deepEqual(calls.at(-1),sent);
}
let release;hold=new Promise(r=>release=r);const pending=transport.leave(t,joined);
await new Promise(r=>setTimeout(r,10));identity={...t,generation:'g2'};release();hold=null;
await assert.rejects(pending,{code:'STALE_IDENTITY'});
enabled=false;const count=calls.length;await assert.rejects(transport.dropinInvites(identity),{code:'42501'});assert.equal(calls.length,count);
console.log('CONNECTED_AUTHENTICATED_WORKOUT_LIFECYCLE_TRANSPORT_PASS');
