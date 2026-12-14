import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createFinishRecovery} from '../src/connected/finish-recovery.mjs';
import {createSessionClose} from '../src/connected/session-close.mjs';
import {createSupabaseWorkoutCommandTransport} from '../src/connected/supabase-profile-transport.mjs';
// Actual journal and coordinators, synthetic provider HTTP responses only.
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',auth='33333333-3333-4333-8333-333333333333',member='44444444-4444-4444-8444-444444444444',remote='55555555-5555-4555-8555-555555555555',peer='66666666-6666-4666-8666-666666666666';
const origin='https://recovery.invalid',now=1700000000000;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:auth,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
let t={ownerId:owner,generation:'g1'},revision=2,status='active',self='active',partner='active',authorityRevision=1,saved=false,lose=false,serial=0,deny=false;
const getIdentity=()=>structuredClone(t),attempts=[],receipts=new Map();
const transport=createSupabaseWorkoutCommandTransport({providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>true,now:()=>now,fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1),p=JSON.parse(o.body);
 assert.equal(o.headers.Authorization,'Bearer '+token);assert.equal(p.p_session,session);
 if(deny)return Response.json({code:'42501'},{status:403});
 if(route==='structure_snapshot')return Response.json({version:2,snapshot:{sessionId:session,revision,planRevision:1,status,slots:[slot],retired:[],viewer:{participantId:member,workoutId:remote,role:'host',status:self,authorityRevision}},planEvents:[]});
 if(route==='participation_snapshot')return Response.json({sessionId:session,revision,planRevision:1,status,selfParticipantId:member,roster:[{participantId:member,role:'host',status:self},{participantId:peer,role:'participant',status:partner}],peerStatus:partner});
 assert.equal(route,'workout_command');attempts.push(p);
 if(receipts.has(p.p_operation)){const prior=receipts.get(p.p_operation);assert.deepEqual(p,prior.p);return Response.json(prior.result)}
 if(p.p_expected!==revision)return Response.json({code:'PT409'},{status:409});
 if(p.p_kind==='finish_self'){assert.equal(self,'active');assert.deepEqual(p.p_payload,{workoutId:remote});self='finished';authorityRevision=revision+1}
 else{assert.equal(p.p_kind,'close');assert.equal(self,'finished');assert.equal(partner,'finished');assert.deepEqual(p.p_payload,{});status='closed'}
 const result={operationId:p.p_operation,acceptedRevision:++revision,planRevision:1,resultCode:'accepted'};
 receipts.set(p.p_operation,{p,result});
 if(lose){lose=false;throw Error('response lost after commit')}
 return Response.json(result);
}});
const op='host-op',receipt={ownerId:owner,operationId:op,sessionId:session,participantId:member,remoteWorkoutId:remote},evidence={ownerId:owner,operationId:op,sessionId:session,remoteWorkoutId:remote,localWorkoutId:'local-workout'};
const open=()=>openConnectedJournal({indexedDB,name:'authenticated-recovery-proof',getIdentity});
let journal=await open();await journal.bind(t);
const core={finishedEvidence:()=>saved?structuredClone(evidence):null},makeOperationId=()=> 'recovery-'+(++serial);
const finish=()=>createFinishRecovery({getIdentity,journal,core,transport,makeOperationId});
const close=()=>createSessionClose({getIdentity,journal,core,transport,makeOperationId});
const row=async()=>(await journal.inspect(t)).operations[0];
async function reopen(){const previous=t;journal.close();t={...t,generation:'g'+(Number(t.generation.slice(1))+1)};journal=await open();await journal.bind(t,previous)}
try{
 await journal.prepare(t,{kind:'promote',operationId:op,workoutId:evidence.localWorkoutId,structureRevision:0,peerId:peer,slots:[slot]});
 await journal.markSending(t,op);await journal.recordReceipt(t,op,receipt);await journal.beginLocalCommit(t,op);await journal.confirmLocal(t,op,evidence);
 await assert.rejects(finish().reconcile(t,op),/not saved/);assert.equal(attempts.length,0);
 saved=true;lose=true;await assert.rejects(finish().reconcile(t,op),{code:'UNCONFIRMED'});
 assert.equal((await row()).status,'finishing');assert.equal(self,'finished');assert.equal(partner,'active');
 const pending=structuredClone((await row()).finishCommand);assert.equal(pending.operationId,attempts[0].p_operation);
 await reopen();assert.deepEqual(await finish().reconcile(t,op),{status:'finished'});
 assert.deepEqual(attempts[0],attempts[1]);assert.equal(receipts.size,1);assert.equal((await row()).status,'closed');
 assert.deepEqual(await close().reconcile(t,op),{status:'partner-active'});assert.equal(attempts.length,2);
 partner='finished';revision++;lose=true;
 await assert.rejects(close().reconcile(t,op),{code:'UNCONFIRMED'});
 assert.equal(status,'closed');assert.notEqual((await row()).sessionClosed,true);
 assert.equal((await row()).closeCommand.operationId,attempts[2].p_operation);
 await reopen();deny=true;
 await assert.rejects(close().reconcile(t,op),{code:'42501'});assert.notEqual((await row()).sessionClosed,true);
 deny=false;assert.deepEqual(await close().reconcile(t,op),{status:'closed'});
 assert.deepEqual(attempts[2],attempts[3]);assert.equal(receipts.size,2);assert.equal((await row()).sessionClosed,true);
 assert.deepEqual(await close().reconcile(t,op),{status:'closed'});assert.equal(attempts.length,4);
 console.log('CONNECTED_AUTHENTICATED_COMMAND_JOURNAL_RECOVERY_PASS');
}finally{journal.close()}
