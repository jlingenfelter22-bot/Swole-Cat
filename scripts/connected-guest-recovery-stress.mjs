import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createGuestRecovery} from '../src/connected/guest-recovery.mjs';
import {createFinishRecovery} from '../src/connected/finish-recovery.mjs';
import {createDepartureRecovery} from '../src/connected/departure-recovery.mjs';
import {encodePlanSlot,validatePlanSlot} from '../src/connected/measurement.mjs';
const app=fs.readFileSync('www/app.js','utf8'),bridge=fs.readFileSync('dev/connected/core-local-proof.js','utf8');
const html=fs.readFileSync('www/index.html','utf8').replace('<script src="./app.js"></script>',()=>'<script>'+[app,fs.readFileSync('scripts/test-runtime-fixture.js','utf8'),bridge].join('\n').replace(/<\/script/gi,'<\\/script')+'</script>');
const wait=ms=>new Promise(r=>setTimeout(r,ms)),plain=x=>JSON.parse(JSON.stringify(x));
let selected={ownerId:'B',generation:'b1'},serial=0;
const getIdentity=()=>({...selected});
async function open(raw){
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,beforeParse(w){
  w.localStorage.setItem('overload_v3',raw||JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
  w.fetch=()=>Promise.reject(Error('Offline fixture'));w.confirm=()=>true;w.alert=()=>{};w.scrollTo=()=>{};
 }});
 await wait(100);const w=dom.window;w.HTMLElement.prototype.scrollIntoView=()=>{};if(!raw)w.installRegressionFixturePlan();
 w.identity=getIdentity;w.slotValidator=x=>validatePlanSlot(plain(x));w.eval('window.bridge=installConnectedLocalProof(window.identity,window.slotValidator)');
 return dom;
}
const read=w=>JSON.parse(w.localStorage.getItem('overload_v3'));
const openJournal=name=>openConnectedJournal({indexedDB,name,getIdentity});
async function prepare(j,t,w,op){
 const sid='session-'+op,member='member-'+op,remote='remote-'+op;
 await j.prepare(t,{kind:'join',operationId:op,lobbyId:sid,revision:2});
 await j.markSending(t,op);
 await j.recordReceipt(t,op,{ownerId:t.ownerId,operationId:op,sessionId:sid,participantId:member,remoteWorkoutId:remote});
 const bench=w.eval('allExercises().find(e=>e.name==="Barbell Bench Press").id');
 return {context:t,snapshot:{sessionId:sid,revision:2,planRevision:1,status:'active',slots:[encodePlanSlot({slotId:'bench-one',exerciseId:bench,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'})],viewer:{ownerId:t.ownerId,participantId:member,workoutId:remote,role:'participant',status:'active',authorityRevision:2}}};
}
const resources=[],journals=[];
async function scenario(){
 const dom=await open();resources.push(dom);
 const name='guest-recovery-'+(++serial),j=await openJournal(name);journals.push(j);
 const t=getIdentity();await j.bind(t);const h=await prepare(j,t,dom.window,'op');
 return {dom,w:dom.window,name,j,t,h};
}
try{
 const a=await scenario();
 const lost={...a.j,async confirmLocal(){throw Error('Interrupted after core commit')}};
 const flow=createGuestRecovery({journal:lost,core:a.w.bridge,getIdentity});
 await assert.rejects(flow.launch(a.t,'op',a.h),/Interrupted/);
 const workout=read(a.w).activeWorkout;assert.equal(workout.connectedLocalProof.association.operationId,'op');
 assert.equal((await a.j.inspect(a.t)).operations[0].status,'committing');
 const raw=a.w.localStorage.getItem('overload_v3');a.dom.window.close();a.j.close();
 selected={ownerId:'B',generation:'b2'};
 const reopened=await open(raw);resources.push(reopened);
 const j=await openJournal(a.name);journals.push(j);await j.bind(getIdentity(),a.t);
 const recovered=createGuestRecovery({journal:j,core:reopened.window.bridge,getIdentity});
 assert.deepEqual(await recovered.recover(getIdentity(),'op'),{status:'attached',workoutId:workout.id});
 assert.equal((await recovered.launch(getIdentity(),'op',a.h)).workoutId,workout.id);
 assert.equal(read(reopened.window).activeWorkout.id,workout.id);
 reopened.window.toggleSet(0,0);reopened.window.stopRestTimer();reopened.window.finalizeWorkout(false);
 assert.equal((await recovered.recover(getIdentity(),'op')).workoutId,workout.id);
 assert.equal(read(reopened.window).sessions.filter(s=>s.id===workout.id).length,1);
 console.log('CONNECTED_RECOVERY_CORE_COMMIT_PASS');
 const b=await scenario();
 const storage=b.w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
 storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return write.call(this,k,v)};
 const retry=createGuestRecovery({journal:b.j,core:b.w.bridge,getIdentity});
 try{await assert.rejects(retry.launch(b.t,'op',b.h),/Local save failed/)}finally{storage.setItem=write}
 assert.equal(read(b.w).activeWorkout,null);
 assert.deepEqual(await retry.recover(b.t,'op'),{status:'review-required'});
 assert.deepEqual(await retry.launch(b.t,'op',b.h),{status:'review-required'});
 assert.equal(read(b.w).activeWorkout,null);
 await b.j.cancel(b.t,'op');assert.equal((await retry.recover(b.t,'op')).status,'cleanup');
 console.log('CONNECTED_RECOVERY_UNCERTAIN_SAVE_PASS');
 const c=await scenario();
 const replaced={...c.j,async beginLocalCommit(t,op){const r=await c.j.beginLocalCommit(t,op);c.w.eval('state=normalizeState(JSON.parse(JSON.stringify(state)));save()');return r}};
 const replaceFlow=createGuestRecovery({journal:replaced,core:c.w.bridge,getIdentity});
 await assert.rejects(replaceFlow.launch(c.t,'op',c.h),/Workspace changed/);
 assert.equal(read(c.w).activeWorkout,null);
 const d=await scenario();
 const competing=createGuestRecovery({journal:d.j,core:d.w.bridge,getIdentity});
 const results=await Promise.allSettled([competing.launch(d.t,'op',d.h),competing.launch(d.t,'op',d.h)]);
 assert(results.some(x=>x.status==='fulfilled'&&x.value.status==='attached'));
 assert.equal(read(d.w).activeWorkout.connectedLocalProof.association.operationId,'op');
 assert.equal((await d.j.inspect(d.t)).operations[0].status,'attached');
 console.log('CONNECTED_RECOVERY_REPLACEMENT_RESERVATION_PASS');
 // Inbound ordinary backup strips proof. Losing local evidence must not
 // silently launch a fresh personal workout, even for an attached operation.
 d.w.eval('state=parseBackupText(JSON.stringify(createBackupEnvelope(undefined,false)));save()');
 assert.deepEqual(await competing.recover(d.t,'op'),{status:'review-required'});
 // A different interrupted attachment is finished locally before the
 // journal is confirmed. Discover/reconcile through the home finish flow.
 const e=await scenario();
 const interrupted={...e.j,async confirmLocal(){throw Error('Interrupted after core commit')}};
 const lostFlow=createGuestRecovery({journal:interrupted,core:e.w.bridge,getIdentity});
 await assert.rejects(lostFlow.launch(e.t,'op',e.h),/Interrupted/);
 const savedId=read(e.w).activeWorkout.id;
 e.w.updateSet(0,0,'reps','11');e.w.toggleSet(0,0);e.w.stopRestTimer();e.w.finalizeWorkout(false);e.w.finalizeWorkout(false);
 assert.equal(read(e.w).activeWorkout,null);
 const savedHistory=read(e.w).sessions;
 assert.equal(savedHistory.filter(s=>s.id===savedId).length,1);
 assert.equal((await e.j.inspect(e.t)).operations[0].status,'committing');
 const savedRaw=e.w.localStorage.getItem('overload_v3');e.dom.window.close();e.j.close();
 selected={ownerId:'B',generation:'b3'};
 const finishedDom=await open(savedRaw);resources.push(finishedDom);
 const reopenedJournal=await openJournal(e.name);journals.push(reopenedJournal);
 await reopenedJournal.bind(getIdentity(),e.t);
 let remoteFinished=false,sends=0;
 const snapshot=()=>({sessionId:e.h.snapshot.sessionId,revision:remoteFinished?3:2,status:'active',viewer:{...e.h.snapshot.viewer,status:remoteFinished?'finished':'active'}});
 const finish=createFinishRecovery({getIdentity,journal:reopenedJournal,core:finishedDom.window.bridge,transport:{async snapshot(){return snapshot()},async command(_t,c){assert.equal(c.type,'finish_self');assert.equal(c.payload.workoutId,e.h.snapshot.viewer.workoutId);sends++;remoteFinished=true}},makeOperationId:()=> 'finish-op'});
 assert.deepEqual(await finish.pending(getIdentity()),[{operationId:'op',workoutId:savedId,status:'committing'}]);
 assert.equal((await reopenedJournal.inspect(getIdentity())).operations[0].status,'committing');
 assert.equal((await finish.reconcile(getIdentity(),'op')).status,'finished');
 assert.equal((await reopenedJournal.inspect(getIdentity())).operations[0].status,'closed');
 assert.deepEqual(read(finishedDom.window).sessions,savedHistory);
 assert.equal(read(finishedDom.window).activeWorkout,null);assert.equal(sends,1);
 console.log('CONNECTED_FINISH_INTERRUPTED_CORE_COMMIT_PASS');
 // A committed remote join with no local workout must have a safe exit.
 // Exercise both received and committing, including real storage failure,
 // without launching a replacement or changing an unrelated solo workout.
 for(const interruptedCommit of [false,true]){
  const f=await scenario();
  const guestFlow=createGuestRecovery({journal:f.j,core:f.w.bridge,getIdentity});
  if(interruptedCommit){
   const storage=f.w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
   storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return write.call(this,k,v)};
   try{await assert.rejects(guestFlow.launch(f.t,'op',f.h),/Local save failed/)}finally{storage.setItem=write}
  }
  assert.equal(read(f.w).activeWorkout,null);
  assert.equal((await f.j.inspect(f.t)).operations[0].status,interruptedCommit?'committing':'received');
  const initial=read(f.w);
  f.w.startRoutineFresh(initial.routines[0].id,initial.programs[0].id);
  f.w.updateSet(0,0,'reps','8');f.w.toggleSet(0,0);f.w.stopRestTimer();f.w.eval('save()');
  const privateBefore=read(f.w),raw=f.w.localStorage.getItem('overload_v3');
  f.w.eval('window.orphanRefs={w:state.activeWorkout,ex:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0]}');
  let attempts=0;
  const departure=createDepartureRecovery({getIdentity,journal:f.j,core:f.w.bridge,transport:{async leave(t,p){
   assert.deepEqual(p,{sessionId:f.h.snapshot.sessionId,participantId:f.h.snapshot.viewer.participantId,remoteWorkoutId:f.h.snapshot.viewer.workoutId});
   if(++attempts===1)throw Error('Lost departure response');
   return {ownerId:t.ownerId,...p,status:'removed'};
  }}});
  assert.deepEqual(await departure.pending(f.t),[{operationId:'op',workoutId:null,status:'unattached'}]);
  await assert.rejects(departure.leave(f.t,'op'),/Lost departure response/);
  assert.equal((await f.j.inspect(f.t)).operations[0].departureRequested,true);
  assert.equal((await guestFlow.recover(f.t,'op')).status,'review-required');
  assert.equal(f.w.localStorage.getItem('overload_v3'),raw);
  assert.equal((await departure.leave(f.t,'op')).status,'departed');
  assert.equal((await f.j.inspect(f.t)).operations[0].status,'closed');
  assert.deepEqual(await departure.pending(f.t),[]);
  assert.equal(f.w.localStorage.getItem('overload_v3'),raw);
  assert.deepEqual(read(f.w),privateBefore);
  assert(f.w.eval('state.activeWorkout===orphanRefs.w&&state.activeWorkout.exercises[0]===orphanRefs.ex&&state.activeWorkout.exercises[0].sets[0]===orphanRefs.set'));
  assert.equal(attempts,2);
  // Journal no longer prevents future invites; no second local launch.
  await f.j.prepare(f.t,{kind:'join',operationId:'next',lobbyId:'next-session',revision:1});
 }
 console.log('CONNECTED_UNATTACHED_MEMBERSHIP_RECOVERY_PASS');
 selected={ownerId:'C',generation:'c1'};
 await assert.rejects(competing.recover(d.t,'op'),/Stale identity/);
 console.log('CONNECTED_RECOVERY_OWNER_PASS');
 console.log('CONNECTED_GUEST_RECOVERY_INTEGRATION_PASS');
}finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
