import assert from 'node:assert/strict';
import {createSupabaseWorkoutCommandTransport} from '../src/connected/supabase-profile-transport.mjs';
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',auth='33333333-3333-4333-8333-333333333333',member='44444444-4444-4444-8444-444444444444',remote='55555555-5555-4555-8555-555555555555',peer='66666666-6666-4666-8666-666666666666';
const origin='https://workout-command.invalid',now=1700000000000;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:auth,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
const t={ownerId:owner,generation:'g1'};
let current={...t},enabled=true,calls=[],mode='ok',hold=null;
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
const viewer={participantId:member,workoutId:remote,role:'host',status:'active',authorityRevision:1};
const transport=createSupabaseWorkoutCommandTransport({providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity:()=>current,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>enabled,now:()=>now,fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1),body=JSON.parse(o.body);calls.push({route,body});
 assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer '+token);
 assert.equal(o.headers['Content-Profile'],'connected_identity_api');
 if(hold)await hold;
 if(route==='structure_snapshot')return Response.json({version:2,snapshot:{sessionId:session,revision:1,planRevision:1,status:'active',slots:[slot],retired:[],viewer},planEvents:[]});
 if(route==='participation_snapshot')return Response.json({sessionId:session,revision:1,planRevision:1,status:'active',selfParticipantId:member,roster:[{participantId:member,role:'host',status:'active'},{participantId:peer,role:'participant',status:'active'}],peerStatus:'active'});
 assert.equal(route,'workout_command');
 if(mode==='lost')throw Error('lost response');
 if(mode==='stale')return Response.json({code:'PT409'},{status:409});
 if(mode==='denied')return Response.json({code:'42501'},{status:403});
 return Response.json({operationId:mode==='wrong'?'foreign':body.p_operation,acceptedRevision:body.p_expected+1,planRevision:['replace_slot','reorder_slots','change_targets'].includes(body.p_kind)?2:1,resultCode:'accepted',...(mode==='extra'?{ownerId:owner}:{})});
}});
const command=(type,payload,operationId='exact-op')=>({version:1,sessionId:session,operationId,expectedRevision:1,type,payload});
const snapshot=await transport.snapshot(t,session);
assert.equal(snapshot.version,1);assert.equal(snapshot.planRevision,0);assert.equal(snapshot.viewer.ownerId,owner);
assert.equal((await transport.participants(t,session)).selfParticipantId,member);
for(const [kind,payload] of [['replace_slot',{oldSlotId:'bench',slot:{...slot,slotId:'new'}}],['reorder_slots',{slotIds:['bench']}],['change_targets',{slotId:'bench',workingSets:4,min:8,max:12}],['grant_editor',{participantId:peer}],['revoke_editor',{participantId:peer}],['finish_self',{workoutId:remote}],['close',{}]]){
 const c=command(kind,payload);
 assert.deepEqual(await transport.command(t,c),{operationId:c.operationId,acceptedRevision:2,planRevision:['replace_slot','reorder_slots','change_targets'].includes(kind)?1:0,resultCode:'accepted'});
 assert.deepEqual(calls.at(-1),{route:'workout_command',body:{p_session:session,p_operation:c.operationId,p_expected:1,p_kind:kind,p_payload:payload}});
}
const c=command('finish_self',{workoutId:remote});
const n=calls.length;
for(const invalid of [command('leave_self',{}),command('finish_self',{workoutId:'local-id'}),{...c,expectedRevision:0},{...c,sessionId:'bad'},{...c,payload:{workoutId:remote,weight:65}}]){
 await assert.rejects(async()=>transport.command(t,invalid),{code:'22023'});
}
assert.equal(calls.length,n);
mode='lost';await assert.rejects(transport.command(t,c),{code:'UNCONFIRMED'});const first=calls.at(-1);
mode='ok';await transport.command(t,c);assert.deepEqual(calls.at(-1),first);
for(const [m,code] of [['stale','40001'],['denied','42501'],['wrong','UNCONFIRMED'],['extra','UNCONFIRMED']]){
 mode=m;await assert.rejects(transport.command(t,c),{code});
}
mode='ok';let release;hold=new Promise(r=>release=r);const pending=transport.command(t,c);
await new Promise(r=>setTimeout(r,10));current={...t,generation:'g2'};release();hold=null;
await assert.rejects(pending,{code:'STALE_IDENTITY'});
enabled=false;const count=calls.length;await assert.rejects(transport.command(current,c),{code:'42501'});assert.equal(calls.length,count);
console.log('CONNECTED_AUTHENTICATED_WORKOUT_COMMAND_TRANSPORT_PASS');
