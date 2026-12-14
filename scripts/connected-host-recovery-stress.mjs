import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createHostRecovery} from '../src/connected/host-recovery.mjs';
import {encodePlanSlot,validatePlanSlot} from '../src/connected/measurement.mjs';
const app=fs.readFileSync('www/app.js','utf8'),bridge=fs.readFileSync('dev/connected/core-local-proof.js','utf8');
const html=fs.readFileSync('www/index.html','utf8').replace('<script src="./app.js"></script>',()=>'<script>'+[app,fs.readFileSync('scripts/test-runtime-fixture.js','utf8'),bridge].join('\n').replace(/<\/script/gi,'<\\/script')+'</script>');
const wait=ms=>new Promise(r=>setTimeout(r,ms)),plain=x=>JSON.parse(JSON.stringify(x));
let selected={ownerId:'A',generation:'a1'},serial=0;
const getIdentity=()=>({...selected});
async function open(raw){
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,beforeParse(w){
  w.localStorage.setItem('overload_v3',raw||JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));
  w.fetch=()=>Promise.reject(Error('Offline fixture'));w.confirm=()=>true;w.alert=()=>{};w.scrollTo=()=>{};
 }});
 await wait(100);const w=dom.window;w.HTMLElement.prototype.scrollIntoView=()=>{};if(!raw)w.installRegressionFixturePlan();
 w.identity=getIdentity;w.slotValidator=x=>validatePlanSlot(plain(x));w.slotEncoder=x=>plain(encodePlanSlot(plain(x)));w.eval('window.bridge=installConnectedLocalProof(window.identity,window.slotValidator,window.slotEncoder)');
 return dom;
}
const read=w=>JSON.parse(w.localStorage.getItem('overload_v3'));
const openJournal=name=>openConnectedJournal({indexedDB,name,getIdentity});
const resources=[],journals=[];
async function scenario(){
 const dom=await open();resources.push(dom);const w=dom.window;
 const name='host-recovery-'+(++serial),j=await openJournal(name);journals.push(j);
 const t=getIdentity();await j.bind(t);
 const initial=read(w);w.startRoutineFresh(initial.routines[0].id,initial.programs[0].id);
 const flow=createHostRecovery({journal:j,core:w.bridge,getIdentity});
 const prepared=await flow.prepare(t,'op','peer-B'),p=prepared.intent;
 const receipt={ownerId:t.ownerId,operationId:'op',sessionId:'session-1',participantId:'member-A',remoteWorkoutId:'remote-A'};
 assert.deepEqual(await j.markSending(t,'op'),p);await j.recordReceipt(t,'op',receipt);
 const proof={...receipt,role:'host',status:'active',revision:0,planRevision:0,slots:p.slots};
 return {dom,w,name,j,t,flow,p,receipt,proof};
}
try{
 const a=await scenario(),w=a.w;
 assert.equal(a.p.workoutId,read(w).activeWorkout.id);
 assert(a.p.slots.length>0);
 for(const s of a.p.slots)assert.deepEqual(Object.keys(s).sort(),['format','version','slotId','exerciseId','loadType','measurement','workingSets','min','max'].sort());
 await assert.rejects(a.flow.attach(a.t,'op',{...a.proof,slots:a.proof.slots.slice(1)}),/Host proof mismatch/);
 // Logging after sending and during journal reservation must survive.
 w.updateSet(0,0,'reps','9');w.toggleSet(0,0);w.startRestTimer(120);
 w.eval('window.refs={workout:state.activeWorkout,exercise:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const before=read(w).activeWorkout;
 const lost={...a.j,async beginLocalCommit(t,op){const r=await a.j.beginLocalCommit(t,op);w.updateSet(0,1,'reps','7');return r},async confirmLocal(){throw Error('Interrupted after core commit')}};
 const flow=createHostRecovery({journal:lost,core:w.bridge,getIdentity});
 await assert.rejects(flow.attach(a.t,'op',a.proof),/Interrupted/);
 const workout=read(w).activeWorkout;
 assert.equal(workout.id,a.p.workoutId);
 assert.equal(workout.connectedLocalProof.association.operationId,'op');
 assert.deepEqual(workout.exercises[0].sets[0],before.exercises[0].sets[0]);
 assert.equal(workout.exercises[0].sets[1].reps,7);
 assert(w.eval('state.activeWorkout===refs.workout&&state.activeWorkout.exercises[0]===refs.exercise&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 const raw=w.localStorage.getItem('overload_v3');a.dom.window.close();a.j.close();
 selected={ownerId:'A',generation:'a2'};
 const reopened=await open(raw);resources.push(reopened);
 const j=await openJournal(a.name);journals.push(j);await j.bind(getIdentity(),a.t);
 const recovered=createHostRecovery({journal:j,core:reopened.window.bridge,getIdentity});
 assert.deepEqual(await recovered.recover(getIdentity(),'op'),{status:'attached',workoutId:workout.id});
 assert.equal((await recovered.attach(getIdentity(),'op',a.proof)).workoutId,workout.id);
 reopened.window.finalizeWorkout(false);reopened.window.finalizeWorkout(false);
 assert.equal((await recovered.recover(getIdentity(),'op')).workoutId,workout.id);
 assert.equal(read(reopened.window).sessions.filter(s=>s.id===workout.id).length,1);
 console.log('CONNECTED_HOST_RECOVERY_COMMIT_PASS');
 const b=await scenario();
 b.w.moveWorkoutExercise(0,1);
 await assert.rejects(b.flow.attach(b.t,'op',b.proof),/Stale host structure/);
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association,null);
 assert.equal((await b.j.inspect(b.t)).operations[0].status,'received');
 const c=await scenario();
 const replaced={...c.j,async beginLocalCommit(t,op){const r=await c.j.beginLocalCommit(t,op);c.w.eval('state=normalizeState(JSON.parse(JSON.stringify(state)));save()');return r}};
 const replaceFlow=createHostRecovery({journal:replaced,core:c.w.bridge,getIdentity});
 await assert.rejects(replaceFlow.attach(c.t,'op',c.proof),/Workspace changed/);
 assert.equal((await replaceFlow.recover(c.t,'op')).status,'review-required');
 const d=await scenario();
 const storage=d.w.SwoleCatRuntime.getService('storage'),write=storage.setItem;
 storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return write.call(this,k,v)};
 try{await assert.rejects(d.flow.attach(d.t,'op',d.proof),/Local save failed/)}finally{storage.setItem=write}
 assert.equal(read(d.w).activeWorkout.id,d.p.workoutId);
 assert.equal(read(d.w).activeWorkout.connectedLocalProof.association,null);
 assert.equal((await d.flow.recover(d.t,'op')).status,'review-required');
 assert.equal((await d.flow.attach(d.t,'op',d.proof)).status,'review-required');
 console.log('CONNECTED_HOST_RECOVERY_STALE_PASS');
 const e=await scenario();
 assert.equal((await e.flow.attach(e.t,'op',e.proof)).status,'attached');
 e.w.updateSet(0,0,'reps','11');e.w.toggleSet(0,0);e.w.startRestTimer(120);
 e.w.eval('window.detachRefs={w:state.activeWorkout,s:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const personal=read(e.w).activeWorkout.exercises;
 const es=e.w.SwoleCatRuntime.getService('storage'),ew=es.setItem;
 es.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic detach failure');return ew.call(this,k,v)};
 try{await assert.rejects(e.flow.detach(e.t,'op'),/Local save failed/)}finally{es.setItem=ew}
 assert.equal((await e.j.inspect(e.t)).operations[0].status,'cleanup');
 assert.equal(read(e.w).activeWorkout.connectedLocalProof.association.detached,undefined);
 assert.equal((await e.flow.detach(e.t,'op')).status,'cleanup');
 assert.equal(read(e.w).activeWorkout.connectedLocalProof.association.detached,true);
 assert.deepEqual(read(e.w).activeWorkout.exercises,personal);
 assert(e.w.eval('state.activeWorkout===detachRefs.w&&state.activeWorkout.exercises[0].sets[0]===detachRefs.s&&restDeadlineMs===detachRefs.deadline'));
 await e.j.confirmTerminal(e.t,'op',{ownerId:'A',operationId:'op',terminal:true});
 assert.equal((await e.flow.recover(e.t,'op')).status,'closed');
 await assert.rejects(e.flow.attach(e.t,'op',e.proof),/Confirmed promotion receipt/);
 e.w.toggleSet(0,1);
 assert.equal(read(e.w).activeWorkout.id,e.p.workoutId);
 // A cancellation reservation made after the journal reserves a local
 // commit must prevent an attachment from appearing after cancellation.
 const f=await scenario();
 const during={...f.j,async beginLocalCommit(t,op){const result=await f.j.beginLocalCommit(t,op);await f.j.reservePromotionCancel(t,op);return result}};
 const fenced=createHostRecovery({journal:during,core:f.w.bridge,getIdentity});
 const beforeCancel=read(f.w).activeWorkout;
 await assert.rejects(fenced.attach(f.t,'op',f.proof),/Local reservation changed/);
 assert.deepEqual(read(f.w).activeWorkout,beforeCancel);
 assert.equal((await f.j.inspect(f.t)).operations[0].cancelRequested,true);
 assert.equal((await fenced.recover(f.t,'op')).status,'review-required');
 await assert.rejects(f.j.confirmLocal(f.t,'op',{ownerId:f.t.ownerId,operationId:'op',sessionId:f.receipt.sessionId,remoteWorkoutId:f.receipt.remoteWorkoutId,localWorkoutId:f.p.workoutId}),/Local association mismatch/);
 console.log('CONNECTED_ATTACH_CANCEL_RESERVATION_FENCE_PASS');
 selected={ownerId:'B',generation:'b1'};
 await assert.rejects(e.flow.recover(e.t,'op'),/Stale identity/);
 console.log('CONNECTED_HOST_RECOVERY_DETACH_PASS');
 console.log('CONNECTED_HOST_RECOVERY_INTEGRATION_PASS');
}finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
