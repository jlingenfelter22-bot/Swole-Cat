import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createOutgoingStructureRecovery} from '../src/connected/outgoing-structure-recovery.mjs';
import {createSupabaseSessionReadTransport,createSupabaseWorkoutCommandTransport} from '../src/connected/supabase-profile-transport.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=id(1),session=id(2),auth=id(3),member=id(4),remote=id(5),host=id(6),workout='local-workout';
const origin='https://structure-recovery.invalid',now=1700000000000;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:auth,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
const slot=(slotId,exerciseId)=>({format:'swole-cat-connected-measurement',version:1,slotId,exerciseId,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12});
let t={ownerId:owner,generation:'g1'},revision=2,role='participant',authorityRevision=1,hostStatus='active',activeWorkout=workout,serial=100,lose=false,stale=false,deny=false;
let slots=[slot('bench','lib_0'),slot('row','lib_1')],events=[],retired=[];
const requests=[],receipts=new Map(),getIdentity=()=>structuredClone(t);
const options={providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>true,now:()=>now,fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1),p=JSON.parse(o.body);
 assert.equal(o.headers.Authorization,'Bearer '+token);assert.equal(p.p_session,session);
 if(route==='structure_snapshot')return Response.json({version:2,snapshot:{sessionId:session,revision,planRevision:events.length+1,status:'active',slots,retired,viewer:{participantId:member,workoutId:remote,role,status:'active',authorityRevision}},planEvents:events});
 if(route==='participation_snapshot')return Response.json({sessionId:session,revision,planRevision:events.length+1,status:'active',selfParticipantId:member,roster:[{participantId:host,role:'host',status:hostStatus},{participantId:member,role,status:'active'}],peerStatus:hostStatus});
 assert.equal(route,'workout_command');requests.push(p);
 if(deny||role!=='editor'||hostStatus!=='active')return Response.json({code:'42501'},{status:403});
 if(receipts.has(p.p_operation)){const old=receipts.get(p.p_operation);assert.deepEqual(p,old.p);return Response.json(old.result)}
 if(stale){stale=false;revision++}
 if(p.p_expected!==revision)return Response.json({code:'PT409'},{status:409});
 const payload=p.p_payload;let before;revision++;
 if(p.p_kind==='change_targets'){
  const j=slots.findIndex(s=>s.slotId===payload.slotId);assert(j>=0);before=structuredClone(slots[j]);slots[j]={...before,workingSets:payload.workingSets,min:payload.min,max:payload.max};
 }else if(p.p_kind==='reorder_slots'){
  before=slots.map(s=>s.slotId);slots=payload.slotIds.map(k=>slots.find(s=>s.slotId===k));
 }else if(p.p_kind==='replace_slot'){
  const j=slots.findIndex(s=>s.slotId===payload.oldSlotId);assert(j>=0);before=structuredClone(slots[j]);slots[j]=structuredClone(payload.slot);
  retired.push({slot:before,retiredRevision:revision,replacedBy:payload.slot.slotId});
 }else throw Error('Unexpected command');
 events.push({planRevision:events.length+2,revision,type:p.p_kind,payload,before});
 const result={operationId:p.p_operation,acceptedRevision:revision,planRevision:events.length+1,resultCode:'accepted'};
 receipts.set(p.p_operation,{p:structuredClone(p),result});
 if(lose){lose=false;throw Error('response lost after commit')}
 return Response.json(result);
}};
const read=createSupabaseSessionReadTransport(options),transport=createSupabaseWorkoutCommandTransport(options);
const association={operationId:session,sessionId:session,participantId:member,remoteWorkoutId:remote,role:'participant',planRevision:0,slots:structuredClone(slots),retired:[]};
const local={ownerId:owner,workoutId:workout,structureRevision:0,shape:'local-shape',association};
const catalog=['lib_0','lib_1','lib_2'].map(exerciseId=>({exerciseId,measurement:'reps',loadType:'external'}));
const core={inspect:()=>structuredClone(local),sharedEditCatalog:()=>structuredClone(catalog)};
const open=()=>openConnectedJournal({indexedDB,name:'outgoing-structure-proof',getIdentity});
let journal=await open();await journal.bind(t);
const receipt={ownerId:owner,operationId:session,sessionId:session,participantId:member,remoteWorkoutId:remote};
const evidence={ownerId:owner,operationId:session,sessionId:session,remoteWorkoutId:remote,localWorkoutId:workout};
const flow=()=>createOutgoingStructureRecovery({getIdentity,getWorkoutId:()=>activeWorkout,journal,core,read,transport,makeOperationId:()=>id(++serial)});
const row=async()=>(await journal.inspect(t)).operations[0];
async function reopen(){const previous=t;journal.close();t={...t,generation:'g'+(Number(t.generation.slice(1))+1)};journal=await open();await journal.bind(t,previous)}
function authorize(next){role=next;authorityRevision=++revision}
function reviewed(){association.planRevision=events.length;association.slots=structuredClone(slots);association.retired=structuredClone(retired)}
const target={type:'targets',slotId:'bench',workingSets:4,min:8,max:12};
try{
 await journal.preparePrestart(t,{kind:'prestart',operationId:session,lobbyId:session,role:'participant'},receipt);
 await journal.beginLocalCommit(t,session);await journal.confirmLocal(t,session,evidence);
 let f=flow();
 await assert.rejects(f.observe(t),/Shared editing unavailable/);assert.equal(requests.length,0);
 authorize('editor');
 let p=await f.observe(t);f.invalidate();await assert.rejects(f.submit(t,p.draftId,target),/Observe the current/);
 p=await f.observe(t);authorize('participant');await assert.rejects(f.submit(t,p.draftId,target),/Shared editing unavailable/);assert.equal(requests.length,0);
 authorize('editor');p=await f.observe(t);revision++;await assert.rejects(f.submit(t,p.draftId,target),/Shared edit changed/);
 p=await f.observe(t);await assert.rejects(f.submit(t,p.draftId,{...target,weight:50}),/Invalid target draft/);assert.equal(requests.length,0);
 p=await f.observe(t);lose=true;const before=structuredClone(local);
 await assert.rejects(f.submit(t,p.draftId,target),{code:'UNCONFIRMED'});
 assert.equal(slots[0].workingSets,4);assert.deepEqual(local,before);assert.equal((await row()).structureCommand.type,'change_targets');
 await reopen();f=flow();assert.equal((await f.pending(t)).length,1);
 await assert.rejects(f.observe(t),/Recover pending/);
 authorize('participant');await assert.rejects(f.retry(t,session),{code:'42501'});assert((await row()).structureCommand);
 authorize('editor');assert.deepEqual(await f.retry(t,session),{status:'shared-edit-confirmed',planRevision:1});
 assert.deepEqual(requests[0],requests[1]);assert.deepEqual(requests[0],requests[2]);assert.equal(receipts.size,1);assert.equal((await row()).structureCommand,undefined);
 await assert.rejects(f.observe(t),/Review the latest/);reviewed();
 p=await f.observe(t);stale=true;
 const reorder={type:'reorder',slotIds:['row','bench']};
 assert.deepEqual(await f.submit(t,p.draftId,reorder),{status:'refresh-required'});
 assert.equal((await row()).structureCommand,undefined);assert.equal(slots[0].slotId,'bench');
 p=await f.observe(t);assert.deepEqual(await f.submit(t,p.draftId,reorder),{status:'shared-edit-confirmed',planRevision:2});assert.equal(slots[0].slotId,'row');reviewed();
 p=await f.observe(t);const replacement={type:'replace',slotId:'bench',newSlotId:'curl',exerciseId:'lib_2',workingSets:3,min:8,max:12};
 lose=true;await assert.rejects(f.submit(t,p.draftId,replacement),{code:'UNCONFIRMED'});assert.equal(slots[1].slotId,'curl');
 const count=requests.length;activeWorkout='other-workout';
 await assert.rejects(f.retry(t,session),/Active shared workout required/);activeWorkout=workout;
 await journal.reserveDeparture(t,session);
 await assert.rejects(f.retry(t,session),/Confirmed attached membership required/);
 assert.equal(requests.length,count);assert.equal((await row()).structureCommand.type,'replace_slot');
 assert.equal((await f.pending(t)).length,0);
 console.log('CONNECTED_OUTGOING_STRUCTURE_RECOVERY_PASS');
}finally{journal.close()}
