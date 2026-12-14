import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createEditorPermissionRecovery} from '../src/connected/editor-permission-recovery.mjs';
import {createSupabaseWorkoutCommandTransport} from '../src/connected/supabase-profile-transport.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=id(1),session=id(2),auth=id(3),member=id(4),remote=id(5),peer=id(6),op=id(7),workout='local-workout';
const origin='https://permission-proof.invalid',now=1700000000000;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:auth,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
let t={ownerId:owner,generation:'g1'},revision=2,peerRole='participant',localRole='host',localWorkout=workout,serial=100,lose=false,deny=false,stale=false,wrongReceipt=false;
const attempts=[],receipts=new Map(),getIdentity=()=>structuredClone(t);
const transport=createSupabaseWorkoutCommandTransport({providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>true,now:()=>now,fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1),p=JSON.parse(o.body);
 assert.equal(o.headers.Authorization,'Bearer '+token);assert.equal(p.p_session,session);
 if(route==='participation_snapshot')return Response.json({sessionId:session,revision,planRevision:1,status:'active',selfParticipantId:member,roster:[{participantId:member,role:'host',status:'active'},{participantId:peer,role:peerRole,status:'active'}],peerStatus:'active'});
 assert.equal(route,'workout_command');attempts.push(p);
 if(deny)return Response.json({code:'42501'},{status:403});
 if(receipts.has(p.p_operation)){const prior=receipts.get(p.p_operation);assert.deepEqual(p,prior.p);return Response.json(prior.result)}
 if(stale){stale=false;revision++}
 if(p.p_expected!==revision)return Response.json({code:'PT409'},{status:409});
 assert.deepEqual(p.p_payload,{participantId:peer});
 if(p.p_kind==='grant_editor'){assert.equal(peerRole,'participant');peerRole='editor'}
 else{assert.equal(p.p_kind,'revoke_editor');assert.equal(peerRole,'editor');peerRole='participant'}
 const result={operationId:p.p_operation,acceptedRevision:++revision,planRevision:1,resultCode:'accepted'};
 receipts.set(p.p_operation,{p,result});
 if(lose){lose=false;throw Error('response lost after commit')}
 if(wrongReceipt){wrongReceipt=false;return Response.json({...result,operationId:id(999)})}
 return Response.json(result);
}});
const open=()=>openConnectedJournal({indexedDB,name:'editor-permission-proof',getIdentity});
let journal=await open();await journal.bind(t);
const receipt={ownerId:owner,operationId:op,sessionId:session,participantId:member,remoteWorkoutId:remote};
const evidence={ownerId:owner,operationId:op,sessionId:session,remoteWorkoutId:remote,localWorkoutId:workout};
const core={inspect:()=>({ownerId:owner,workoutId:workout,association:{operationId:op,sessionId:session,participantId:member,remoteWorkoutId:remote,role:localRole}})};
const flow=()=>createEditorPermissionRecovery({getIdentity,getWorkoutId:()=>localWorkout,journal,core,transport,makeOperationId:()=>id(++serial)});
const row=async()=>(await journal.inspect(t)).operations[0];
async function reopen(){const previous=t;journal.close();t={...t,generation:'g'+(Number(t.generation.slice(1))+1)};journal=await open();await journal.bind(t,previous)}
const slot={format:'swole-cat-connected-measurement',version:1,slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
const input=(view,allow)=>({operationId:view.operationId,revision:view.revision,participantId:view.participantId,allow});
try{
 await journal.prepare(t,{kind:'promote',operationId:op,workoutId:workout,structureRevision:0,peerId:peer,slots:[slot]});
 await journal.markSending(t,op);await journal.recordReceipt(t,op,receipt);await journal.beginLocalCommit(t,op);await journal.confirmLocal(t,op,evidence);
 let f=flow(),view=await f.inspect(t);
 assert.equal(view.role,'participant');localRole='participant';
 await assert.rejects(f.change(t,input(view,true)),/Confirmed active host required/);localRole='host';
 await assert.rejects(f.change(t,{...input(view,true),participantId:member}),/Refresh permissions/);
 await assert.rejects(f.change(t,{...input(view,true),revision:1}),/Refresh permissions/);assert.equal(attempts.length,0);
 lose=true;await assert.rejects(f.change(t,input(view,true)),{code:'UNCONFIRMED'});
 assert.equal(peerRole,'editor');assert.equal((await row()).permissionCommand.type,'grant_editor');
 assert.equal((await f.inspect(t)).status,'pending');
 await assert.rejects(f.change(t,input(view,true)),/Recover existing/);
 await reopen();f=flow();assert.equal((await f.pending(t)).length,1);
 deny=true;await assert.rejects(f.retry(t,op),{code:'42501'});assert((await row()).permissionCommand);
 deny=false;assert.deepEqual(await f.retry(t,op),{status:'permission-confirmed'});
 assert.deepEqual(attempts[0],attempts[1]);assert.deepEqual(attempts[0],attempts[2]);assert.equal(receipts.size,1);assert.equal((await row()).permissionCommand,undefined);
 view=await f.inspect(t);assert.equal(view.role,'editor');stale=true;
 assert.deepEqual(await f.change(t,input(view,false)),{status:'refresh-required'});assert.equal(peerRole,'editor');assert.equal((await row()).permissionCommand,undefined);
 view=await f.inspect(t);wrongReceipt=true;
 await assert.rejects(f.change(t,input(view,false)),{code:'UNCONFIRMED'});assert.equal(peerRole,'participant');assert((await row()).permissionCommand);
 await reopen();f=flow();assert.deepEqual(await f.retry(t,op),{status:'permission-confirmed'});
 assert.deepEqual(attempts.at(-1),attempts.at(-2));assert.equal(receipts.size,2);
 // Structural reservations use the same durable membership and exclude
 // overlapping permission changes, without requiring a new network call.
 const edit={version:1,sessionId:session,operationId:id(800),expectedRevision:revision,type:'change_targets',payload:{slotId:'bench',workingSets:4,min:8,max:12}};
 await journal.reserveStructure(t,op,edit);
 await journal.reserveStructure(t,op,edit);
 await assert.rejects(journal.reserveStructure(t,op,{...edit,operationId:id(801)}),/Shared edit already reserved/);
 view=await f.inspect(t);const beforeEdit=attempts.length;
 await assert.rejects(f.change(t,input(view,true)),/Recover existing shared edit first/);
 assert.equal(attempts.length,beforeEdit);
 await reopen();f=flow();assert.deepEqual((await row()).structureCommand,edit);
 await assert.rejects(journal.confirmStructure(t,op,edit,{operationId:id(999),acceptedRevision:revision+1,planRevision:1,resultCode:'accepted'}),/Shared edit receipt mismatch/);
 assert.deepEqual((await row()).structureCommand,edit);
 await journal.rejectStaleStructure(t,op,edit);
 assert.equal((await row()).structureCommand,undefined);
 await journal.reserveStructure(t,op,edit);
 await journal.confirmStructure(t,op,edit,{operationId:edit.operationId,acceptedRevision:revision+1,planRevision:1,resultCode:'accepted'});
 assert.equal((await row()).structureCommand,undefined);
 view=await f.inspect(t);lose=true;await assert.rejects(f.change(t,input(view,true)),{code:'UNCONFIRMED'});
 await assert.rejects(journal.reserveStructure(t,op,edit),/Recover existing permission command first/);
 const count=attempts.length;localWorkout='other-workout';
 await assert.rejects(f.retry(t,op),/Confirmed active host required/);assert.equal(attempts.length,count);localWorkout=workout;
 await journal.reserveDeparture(t,op);
 await assert.rejects(f.retry(t,op),/Confirmed active host required/);assert.equal(attempts.length,count);
 assert.equal((await row()).permissionCommand.type,'grant_editor');assert.equal((await f.pending(t)).length,0);
 console.log('CONNECTED_EDITOR_PERMISSION_RECOVERY_PASS');
}finally{journal.close()}
