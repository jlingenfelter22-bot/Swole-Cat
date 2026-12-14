import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {validatePlanSlot,encodePlanSlot} from '../src/connected/measurement.mjs';
import {deriveStructureChanges,deriveUnifiedStructure} from '../src/connected/structure-history.mjs';
import {createSupabaseSessionReadTransport} from '../src/connected/supabase-profile-transport.mjs';
import {createAttachedStructureReview} from '../src/connected/attached-structure-review.mjs';
const app=fs.readFileSync('www/app.js','utf8'),bridge=fs.readFileSync('dev/connected/core-local-proof.js','utf8');
assert(!app.includes('installConnectedLocalProof(')&&!app.includes('createCoreStructureReview('));
const html=fs.readFileSync('www/index.html','utf8').replace('<script src="./app.js"></script>',()=>'<script>'+[app,fs.readFileSync('scripts/test-runtime-fixture.js','utf8'),bridge].join('\n').replace(/<\/script/gi,'<\\/script')+'</script>');
const plain=x=>JSON.parse(JSON.stringify(x));
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',authSession='33333333-3333-4333-8333-333333333333',member='44444444-4444-4444-8444-444444444444',remote='55555555-5555-4555-8555-555555555555';
const origin='https://core-review.invalid',now=1700000000000;
const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:authSession,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,beforeParse(w){
 w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
 w.fetch=()=>Promise.reject(Error('Offline fixture'));w.confirm=()=>true;w.alert=()=>{};w.scrollTo=()=>{};
}});
try{
 await new Promise(r=>setTimeout(r,100));
 const w=dom.window;w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.installRegressionFixturePlan();w.context={ownerId:owner,generation:'g1'};
 w.validateSlot=x=>validatePlanSlot(plain(x));
 w.deriveStructure=(a,s,e)=>deriveStructureChanges(plain(a),plain(s),plain(e));
 w.deriveUnified=(a,s,e)=>deriveUnifiedStructure(plain(a),plain(s),plain(e));
 w.eval('window.bridge=installConnectedLocalProof(()=>window.context,window.validateSlot,null,null,window.deriveStructure,window.deriveUnified)');
 const bench=w.eval('allExercises().find(e=>e.name==="Barbell Bench Press").id');
 const slot=encodePlanSlot({slotId:'bench',exerciseId:bench,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'});
 const v={participantId:member,workoutId:remote,role:'participant',status:'active',authorityRevision:1};
 const viewer={...v,ownerId:owner};
 const launch=w.bridge.launchGuest(w.context,{context:w.context,snapshot:{version:2,sessionId:session,revision:1,planRevision:0,status:'active',slots:[slot],retired:[],viewer,planEvents:[]}},'join-operation');
 let context={...w.context,workoutId:launch.workoutId,sessionId:session,participantId:member,remoteWorkoutId:remote},enabled=true,held=null,calls=0,offline=false;
 const p1={...slot,workingSets:4};
 let wire={version:2,snapshot:{sessionId:session,revision:2,planRevision:2,status:'active',slots:[p1],retired:[],viewer:v},planEvents:[{planRevision:2,revision:2,type:'change_targets',payload:{slotId:'bench',workingSets:4,min:8,max:12},before:slot}]};
 const transport=createSupabaseSessionReadTransport({providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity:()=>context,readSession:async()=>({user:{id:owner},access_token:token}),isEnabled:()=>enabled,now:()=>now,fetchImpl:async(url,o)=>{
  calls++;assert.equal(url.pathname,'/rest/v1/rpc/structure_snapshot');assert.deepEqual(JSON.parse(o.body),{p_session:session});
  if(offline)throw Error('offline');if(held)await held;return Response.json(wire);
 }});
 const row={operations:[{operationId:'join-operation',intent:{kind:'join'},status:'attached',localWorkoutId:launch.workoutId,receipt:{ownerId:owner,operationId:'join-operation',sessionId:session,participantId:member,remoteWorkoutId:remote}}]};
 const journal={inspect:async()=>structuredClone(row)};
 const review=createAttachedStructureReview({getIdentity:()=>enabled?w.context:null,getWorkoutId:()=>context.workoutId,journal,core:w.bridge,transport});
 const observe=()=>review.observe(w.context),decide=(id,choice)=>review.decide(w.context,id,choice);
 row.operations[0].status='committing';const noRead=calls;
 await assert.rejects(observe(),/Confirmed attached membership required/);assert.equal(calls,noRead);
 row.operations[0].status='attached';
 const read=()=>JSON.parse(w.localStorage.getItem('overload_v3'));
 w.updateSet(0,0,'weight','65');w.updateSet(0,0,'reps','9');w.toggleSet(0,0);w.startRestTimer(120);
 w.eval('window.refs={workout:state.activeWorkout,exercise:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const before=read();
 let cancelled=await observe();review.invalidate();
 await assert.rejects(decide(cancelled.reviewId,'accept'),/Observe the current shared plan first/);
 const observed=await observe();
 assert.equal(observed.status,'review-required');assert.equal(observed.planRevision,1);
 assert.deepEqual(read().activeWorkout.exercises,before.activeWorkout.exercises);
 assert.equal(read().activeWorkout.connectedLocalProof.association.planRevision,0);
 row.operations[0].departureRequested=true;
 await assert.rejects(decide(observed.reviewId,'accept'),/Confirmed attached membership required/);
 row.operations[0].departureRequested=false;
 const again=await observe();
 const result=await decide(again.reviewId,'accept');
 assert.equal(result.status,'applied');assert.equal(result.addedSets,1);
 assert(w.eval('state.activeWorkout===refs.workout&&state.activeWorkout.exercises[0]===refs.exercise&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 assert.deepEqual(read().activeWorkout.exercises[0].sets.slice(0,3),before.activeWorkout.exercises[0].sets);
 assert.deepEqual(read().routines,before.routines);assert.deepEqual(read().programs,before.programs);assert.deepEqual(read().sessions,before.sessions);
 assert.equal((await observe()).status,'current');
 // Change the plan again after explicit observation. Old consent cannot
 // approve a different proposal, and a lost response cannot mutate core.
 const p2={...p1,min:9,max:13};
 wire={version:2,snapshot:{...wire.snapshot,revision:3,planRevision:3,slots:[p2]},planEvents:[...wire.planEvents,{planRevision:3,revision:3,type:'change_targets',payload:{slotId:'bench',workingSets:4,min:9,max:13},before:p1}]};
 let next=await observe();const prior=read().activeWorkout.exercises;
 wire.snapshot.revision=4;
 await assert.rejects(decide(next.reviewId,'accept'),/Review changed/);
 assert.deepEqual(read().activeWorkout.exercises,prior);
 next=await observe();offline=true;
 await assert.rejects(decide(next.reviewId,'accept'),{code:'UNCONFIRMED'});offline=false;
 assert.deepEqual(read().activeWorkout.exercises,prior);
 // Inject actual core storage failure at the decision point.
 next=await observe();
 const storage=w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
 storage.setItem=function(k,value){if(k==='overload_v3')throw Error('Synthetic quota failure');return write.call(this,k,value)};
 try{await assert.rejects(decide(next.reviewId,'accept'),/Local save failed/)}finally{storage.setItem=write}
 assert.deepEqual(read().activeWorkout.exercises,prior);
 assert(w.eval('state.activeWorkout.exercises[0]===refs.exercise&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 // Identity change while reading must not persist a new review.
 let release;held=new Promise(r=>release=r);const inFlight=observe();
 await new Promise(r=>setTimeout(r,10));const saved=read();
 context={...context,generation:'g2'};w.context={ownerId:owner,generation:'g2'};release();held=null;
 await assert.rejects(inFlight,{code:'STALE_IDENTITY'});assert.deepEqual(read(),saved);
 review.invalidate();enabled=false;const n=calls;
 await assert.rejects(observe(),/Shared review context changed/);assert.equal(calls,n);
 enabled=true;next=await observe();
 assert.equal((await decide(next.reviewId,'decline')).status,'declined');
 assert.deepEqual(read().activeWorkout.exercises,prior);
 assert.equal(read().activeWorkout.connectedLocalProof.association.planRevision,2);
 console.log('CONNECTED_ATTACHED_STRUCTURE_REVIEW_PASS');
}finally{dom.window.close()}
