import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {validatePlanSlot,encodePlanSlot} from '../src/connected/measurement.mjs';
import {deriveStructureChanges,deriveUnifiedStructure} from '../src/connected/structure-history.mjs';
import {createSupabaseSessionReadTransport} from '../src/connected/supabase-profile-transport.mjs';
import {createCoreStructureReview} from '../src/connected/core-structure-review.mjs';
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
 const specs=w.eval("['duration','distance'].map(metric=>{const e=LIBRARY.find(x=>exerciseMeasurementType(x.id)===metric);if(!e)throw Error('Missing metric catalog');return {exerciseId:e.id,measurement:metric,loadType:exerciseLoadType(e.id)}})");
 const slots=plain(specs).map((spec,i)=>encodePlanSlot({...spec,slotId:'metric-'+i,workingSets:3,min:i?10:15,max:i?20:30,valueUnit:i?'m':'s'}));
 const viewer={ownerId:owner,participantId:member,workoutId:remote,role:'participant',status:'active',authorityRevision:1};
 w.bridge.launchGuest(w.context,{context:w.context,snapshot:{version:2,sessionId:session,revision:1,planRevision:0,status:'active',slots,retired:[],viewer,planEvents:[]}},'join-operation');
 const read=()=>JSON.parse(w.localStorage.getItem('overload_v3'));
 // Seed distinct already-measured and incomplete local entries, then use
 // actual core save/review. No shared target is a recorded measurement.
 w.eval("Object.assign(state.activeWorkout.exercises[0].sets[0],{durationSeconds:19,metricRecorded:true,done:true});Object.assign(state.activeWorkout.exercises[1].sets[0],{distanceMeters:12.5,metricRecorded:true,done:true});state.activeWorkout.exercises[1].sets[1].distanceMeters=7.25;save()");
 const before=read();
 const updated=[{...slots[0],workingSets:4,min:20000,max:35000},{...slots[1],workingSets:2,min:12500,max:25000}];
 const planEvents=updated.map((x,i)=>({planRevision:i+1,revision:i+2,type:'change_targets',payload:{slotId:x.slotId,workingSets:x.workingSets,min:x.min,max:x.max},before:slots[i]}));
 const h={version:2,snapshot:{version:1,sessionId:session,revision:3,planRevision:2,status:'active',slots:updated,retired:[],viewer},planEvents};
 const review=w.bridge.reviewSharedStructure(w.context,h);
 assert.equal(review.status,'review-required');assert.deepEqual(read().activeWorkout.exercises,before.activeWorkout.exercises);
 // Inject actual disk failure during apply; both configs and sets roll back.
 const storage=w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
 storage.setItem=function(k,value){if(k==='overload_v3')throw Error('Synthetic quota failure');return write.call(this,k,value)};
 try{assert.throws(()=>w.bridge.reviewSharedStructure(w.context,h,{planRevision:2,choice:'accept'}),/Local save failed/)}finally{storage.setItem=write}
 assert.deepEqual(read().activeWorkout.exercises,before.activeWorkout.exercises);
 const result=w.bridge.reviewSharedStructure(w.context,h,{planRevision:2,choice:'accept'});
 assert.equal(result.status,'applied');assert.equal(result.addedSets,1);assert.equal(result.retainedExtraSets,1);
 const after=read(),[timed,distance]=after.activeWorkout.exercises;
 assert.equal(timed.config.minDurationSeconds,20);assert.equal(timed.config.maxDurationSeconds,35);assert.equal(timed.config.sets,4);
 assert.equal(distance.config.minDistanceMeters,12.5);assert.equal(distance.config.maxDistanceMeters,25);assert.equal(distance.config.sets,2);
 assert.deepEqual(timed.sets.slice(0,3),before.activeWorkout.exercises[0].sets);
 assert.deepEqual(distance.sets,before.activeWorkout.exercises[1].sets);
 assert.equal(timed.sets[3].durationSeconds,0);assert.equal(timed.sets[3].distanceMeters,0);assert.equal(timed.sets[3].reps,0);assert.equal(timed.sets[3].metricRecorded,false);assert.equal(timed.sets[3].done,false);
 assert.deepEqual(after.routines,before.routines);assert.deepEqual(after.programs,before.programs);assert.deepEqual(after.sessions,before.sessions);
 assert.equal(w.bridge.reviewSharedStructure(w.context,h).status,'current');
 console.log('CONNECTED_METRIC_TARGET_REVIEW_PASS');
}finally{dom.window.close()}
