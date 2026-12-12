import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import {openConnectedJournal} from '../src/connected/durable-journal.mjs';
import {createAuthenticatedWorkoutLifecycle} from '../src/connected/authenticated-workout-lifecycle.mjs';
import {encodePlanSlot,validatePlanSlot} from '../src/connected/measurement.mjs';
import {deriveReplacementLineages} from '../src/connected/replacement-lineages.mjs';
import {deriveStructureChanges,deriveUnifiedStructure} from '../src/connected/structure-history.mjs';
const app=fs.readFileSync('www/app.js','utf8'),bridge=fs.readFileSync('dev/connected/core-local-proof.js','utf8');
assert(!app.includes('createAuthenticatedWorkoutLifecycle('));
const html=fs.readFileSync('www/index.html','utf8').replace('<script src="./app.js"></script>',()=>'<script>'+[app,fs.readFileSync('scripts/test-runtime-fixture.js','utf8'),bridge].join('\n').replace(/<\/script/gi,'<\\/script')+'</script>');
const plain=x=>JSON.parse(JSON.stringify(x)),wait=ms=>new Promise(r=>setTimeout(r,ms));
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const host=uuid(1),guest=uuid(2),session=uuid(3),hm=uuid(4),gm=uuid(5),hw=uuid(6),gw=uuid(7),origin='https://prestart-proof.invalid',now=1700000000000;
const resources=[],journals=[],requests=[];
let status='started',sessionStatus='active',revision=1,slots=[],events=[],foreign=false;
const members={ [host]:{participantId:hm,workoutId:hw,role:'host',status:'active',authorityRevision:1},[guest]:{participantId:gm,workoutId:gw,role:'participant',status:'active',authorityRevision:1}};
const token=owner=>[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:uuid(8),role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
async function fetchFor(owner,url,o){
 const route=url.pathname.split('/').at(-1),p=JSON.parse(o.body);requests.push({owner,route,p});
 assert.equal(o.headers.Authorization,'Bearer '+token(owner));
 if(route==='workout_lobbies')return Response.json([{lobbyId:session,revision:3,status,direction:owner===host?'outgoing':'incoming',expiresAt:'2026-12-11T20:00:00+00:00',peer:{publicId:uuid(owner===host?9:10),handle:owner===host?'guest_cat':'host_cat'}}]);
 if(route==='structure_snapshot'){
  assert.equal(p.p_session,session);
  const viewer=structuredClone(members[owner]);if(foreign)viewer.role=owner===host?'participant':'host';
  return Response.json({version:2,snapshot:{sessionId:session,revision,planRevision:events.length+1,status:sessionStatus,slots,retired:[],viewer},planEvents:events});
 }
 if(route==='participation_snapshot')return Response.json({sessionId:session,revision,planRevision:events.length+1,status:sessionStatus,selfParticipantId:members[owner].participantId,roster:Object.values(members).map(({participantId,role,status})=>({participantId,role,status})),peerStatus:members[owner===host?guest:host].status});
 if(route==='workout_command'){
  assert.equal(p.p_expected,revision);
  if(p.p_kind==='finish_self'){assert.equal(p.p_payload.workoutId,members[owner].workoutId);members[owner].status='finished'}
  else if(p.p_kind==='close'){assert.equal(owner,host);assert(Object.values(members).every(m=>m.status==='finished'));sessionStatus='closed'}
  else throw Error('Unexpected command');
  return Response.json({operationId:p.p_operation,acceptedRevision:++revision,planRevision:events.length+1,resultCode:'accepted'});
 }
 throw Error('Unexpected route '+route);
}
const read=w=>JSON.parse(w.localStorage.getItem('overload_v3'));
async function device(owner){
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,beforeParse(w){
  w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));w.fetch=()=>Promise.reject(Error('Offline fixture'));w.confirm=()=>true;w.alert=()=>{};w.scrollTo=()=>{};
 }});
 resources.push(dom);await wait(100);const w=dom.window;w.HTMLElement.prototype.scrollIntoView=()=>{};w.installRegressionFixturePlan();
 let t={ownerId:owner,generation:'g1'},enabled=true,writer=true,serial=100;
 let offline=false;
 const identity=()=>offline?null:({...t});
 w.identity=identity;w.validateSlot=x=>validatePlanSlot(plain(x));w.encodeSlot=x=>plain(encodePlanSlot(plain(x)));
 w.lineages=(a,s)=>deriveReplacementLineages(plain(a),plain(s));w.structure=(a,s,e)=>deriveStructureChanges(plain(a),plain(s),plain(e));w.unified=(a,s,e)=>deriveUnifiedStructure(plain(a),plain(s),plain(e));
 w.eval('window.bridge=installConnectedLocalProof(window.identity,window.validateSlot,window.encodeSlot,window.lineages,window.structure,window.unified,{offlineSafe:true})');
 const name='prestart-'+owner,open=()=>openConnectedJournal({indexedDB,name,getIdentity:identity});
 let journal=await open();journals.push(journal);await journal.bind(t);
 const flow=(lose=false)=>createAuthenticatedWorkoutLifecycle({getIdentity:identity,canUse:()=>enabled,assertWriter:()=>{if(!writer)throw Error('Writer lost')},journal:lose?{...journal,async confirmLocal(){throw Error('Interrupted after core save')}}:journal,core:w.bridge,getWorkoutId:()=>read(w).activeWorkout?.id,hasActiveWorkout:()=>!!read(w).activeWorkout,makeOperationId:()=>uuid(++serial),providerUrl:origin,publishableKey:'sb_publishable_fixture',readSession:async()=>({user:{id:owner},access_token:token(owner)}),now:()=>now,fetchImpl:(url,o)=>fetchFor(owner,url,o)});
 return {w,identity,flow,offline:x=>{offline=x},switchOwner:x=>{t={ownerId:x,generation:'switched'}},inspect:()=>journal.inspect(t),enable:x=>{enabled=x},writer:x=>{writer=x},reopen:async()=>{const previous=t;journal.close();t={...t,generation:'g2'};journal=await open();journals.push(journal);await journal.bind(t,previous)}};
}
try{
 const a=await device(host),b=await device(guest),t=a.identity(),u=b.identity();
 const w=a.w,rawBefore=read(w);
 const plans=plain(w.bridge.readPlans(t));
 assert(plans.length>=3);
 assert.deepEqual(read(w),rawBefore);
 for(const p of plans)for(const s of p.slots){
  validatePlanSlot(s);
  assert.deepEqual(Object.keys(s).sort(),['exerciseId','format','loadType','max','measurement','min','slotId','version','workingSets']);
 }
 const fixture=plans.find(p=>p.name==='Fixture Full Body A');assert(fixture);
 slots=fixture.slots;
 // New offline solo session does not acquire an owner claim.
 a.offline(true);
 w.startRoutineFresh(rawBefore.routines[0].id);
 assert(read(w).activeWorkout);assert.equal(read(w).activeWorkout.connectedLocalProof,undefined);
 w.updateSet(0,0,'reps','9');w.toggleSet(0,0);w.stopRestTimer();w.finalizeWorkout(false);
 assert.equal(read(w).activeWorkout,null);assert.equal(read(w).sessions.length,1);
 assert.equal(read(w).sessions[0].connectedLocalProof,undefined);
 assert.throws(()=>w.bridge.readPlans(t));
 a.offline(false);
 const h=a.flow(),g=b.flow();
 assert.equal((await h.prestart.attach(t,session)).status,'attached');
 assert.equal((await g.prestart.attach(u,session)).status,'attached');
 const hostId=read(w).activeWorkout.id,guestId=read(b.w).activeWorkout.id;
 const association=read(w).activeWorkout.connectedLocalProof.association;
 const startRevision=read(w).activeWorkout.connectedLocalProof.structureRevision;
 const before=requests.length;
 a.offline(true);b.offline(true);
 w.updateSet(0,0,'reps','11');w.toggleSet(0,0);w.startRestTimer(120);
 assert.equal(read(w).activeWorkout.exercises[0].sets[0].reps,11);
 assert.deepEqual(read(w).activeWorkout.connectedLocalProof.association,association);
 // A local structural change is tracked while offline and requires review.
 assert(w.eval('state.activeWorkout.exercises[0].config.maxReps+=1;save()'));
 assert(read(w).activeWorkout.connectedLocalProof.structureRevision>startRevision);
 assert.equal(read(w).activeWorkout.connectedLocalProof.association.needsReconcile,true);
 await assert.rejects(h.prestart.attach(t,session),/unavailable|Stale identity/);
 await assert.rejects(h.finish.reconcile(t,session));
 assert.equal(requests.length,before);
 w.stopRestTimer();w.finalizeWorkout(false);
 b.w.updateSet(0,0,'reps','8');b.w.toggleSet(0,0);b.w.stopRestTimer();b.w.finalizeWorkout(false);
 assert.equal(read(w).activeWorkout,null);assert.equal(read(b.w).activeWorkout,null);
 const saved=read(w).sessions.find(s=>s.id===hostId),guestSaved=read(b.w).sessions.find(s=>s.id===guestId);
 assert(saved?.connectedLocalProof?.finished);assert(guestSaved?.connectedLocalProof?.finished);
 assert.equal(saved.connectedLocalProof.ownerId,host);assert.equal(saved.exercises[0].sets[0].reps,11);
 assert.equal(requests.length,before);
 // Reopening the journal under new generation recovers only the original owner.
 a.offline(false);b.offline(false);await a.reopen();await b.reopen();
 const nextH=a.flow(),nextG=b.flow(),nt=a.identity(),nu=b.identity();
 assert.equal((await nextH.finish.reconcile(nt,session)).status,'finished');
 assert.equal((await nextH.close.reconcile(nt,session)).status,'partner-active');
 assert.equal((await nextG.finish.reconcile(nu,session)).status,'finished');
 assert.equal((await nextH.close.reconcile(nt,session)).status,'closed');
 assert.deepEqual(read(w).sessions.find(s=>s.id===hostId),saved);
 assert.deepEqual(read(b.w).sessions.find(s=>s.id===guestId),guestSaved);
 // A different account cannot adopt existing local owner-bound metadata.
 w.startRoutineFresh(rawBefore.routines[0].id);
 const solo=read(w).activeWorkout.id;
 a.switchOwner(uuid(99));
 w.updateSet(0,0,'reps','10');w.toggleSet(0,0);w.stopRestTimer();
 assert.equal(read(w).activeWorkout.connectedLocalProof.localProofInvalid,true);
 assert.equal(read(w).activeWorkout.connectedLocalProof.ownerId,host);
 assert.throws(()=>w.bridge.hostIntent(a.identity(),uuid(100),uuid(101)),/No owner-bound workout/);
 w.finalizeWorkout(false);assert.equal(read(w).activeWorkout,null);
 assert(read(w).sessions.some(s=>s.id===solo));
 console.log('CONNECTED_OFFLINE_CORE_AND_PLAN_PROJECTION_PASS');
}finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
