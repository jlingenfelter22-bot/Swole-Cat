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
 const identity=()=>({...t});
 w.identity=identity;w.validateSlot=x=>validatePlanSlot(plain(x));w.encodeSlot=x=>plain(encodePlanSlot(plain(x)));
 w.lineages=(a,s)=>deriveReplacementLineages(plain(a),plain(s));w.structure=(a,s,e)=>deriveStructureChanges(plain(a),plain(s),plain(e));w.unified=(a,s,e)=>deriveUnifiedStructure(plain(a),plain(s),plain(e));
 w.eval('window.bridge=installConnectedLocalProof(window.identity,window.validateSlot,window.encodeSlot,window.lineages,window.structure,window.unified)');
 const name='prestart-'+owner,open=()=>openConnectedJournal({indexedDB,name,getIdentity:identity});
 let journal=await open();journals.push(journal);await journal.bind(t);
 const flow=(lose=false)=>createAuthenticatedWorkoutLifecycle({getIdentity:identity,canUse:()=>enabled,assertWriter:()=>{if(!writer)throw Error('Writer lost')},journal:lose?{...journal,async confirmLocal(){throw Error('Interrupted after core save')}}:journal,core:w.bridge,getWorkoutId:()=>read(w).activeWorkout?.id,hasActiveWorkout:()=>!!read(w).activeWorkout,makeOperationId:()=>uuid(++serial),providerUrl:origin,publishableKey:'sb_publishable_fixture',readSession:async()=>({user:{id:owner},access_token:token(owner)}),now:()=>now,fetchImpl:(url,o)=>fetchFor(owner,url,o)});
 return {w,identity,flow,inspect:()=>journal.inspect(t),enable:x=>{enabled=x},writer:x=>{writer=x},reopen:async()=>{const previous=t;journal.close();t={...t,generation:'g2'};journal=await open();journals.push(journal);await journal.bind(t,previous)}};
}
try{
 const a=await device(host),b=await device(guest),t=a.identity(),u=b.identity();
 const bench=a.w.eval('allExercises().find(e=>e.name==="Barbell Bench Press").id');
 const slot={format:'swole-cat-connected-measurement',version:1,slotId:'bench',exerciseId:bench,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12};
 slots=[slot];let h=a.flow(),g=b.flow();
 status='accepted';await assert.rejects(h.prestart.attach(t,session),/Started lobby unavailable/);assert.equal(read(a.w).activeWorkout,null);assert.equal((await a.inspect()).operations.length,0);status='started';
 foreign=true;await assert.rejects(h.prestart.attach(t,session),/Prestart membership mismatch/);foreign=false;
 const n=requests.length;a.writer(false);await assert.rejects(h.prestart.attach(t,session),/unavailable/);a.writer(true);assert.equal(requests.length,n);
 assert.equal((await h.prestart.list(t))[0].status,'started');
 await assert.rejects(a.flow(true).prestart.attach(t,session),/Interrupted after core save/);
 const hostId=read(a.w).activeWorkout.id;assert.equal(read(a.w).activeWorkout.connectedLocalProof.association.role,'host');
 assert.equal((await a.inspect()).operations[0].status,'committing');
 await a.reopen();h=a.flow();const nt=a.identity(),before=requests.length;
 assert.deepEqual(await h.prestart.attach(nt,session),{status:'attached',workoutId:hostId});
 assert.equal(requests.length,before);assert.equal(read(a.w).activeWorkout.id,hostId);
 // The late recipient gets current targets and complete history, not the
 // original invitation. An active solo workout cannot be replaced.
 const next={...slot,workingSets:4};slots=[next];revision=2;events=[{planRevision:2,revision:2,type:'change_targets',payload:{slotId:'bench',workingSets:4,min:8,max:12},before:slot}];
 const initial=read(b.w);b.w.startRoutineFresh(initial.routines[0].id,initial.programs[0].id);
 const personal=read(b.w).activeWorkout;await assert.rejects(g.prestart.attach(u,session),/Existing workout/);assert.deepEqual(read(b.w).activeWorkout,personal);assert.equal((await b.inspect()).operations.length,0);
 b.w.toggleSet(0,0);b.w.stopRestTimer();b.w.finalizeWorkout(false);
 assert.equal((await g.prestart.attach(u,session)).status,'attached');
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.role,'participant');
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.planRevision,1);
 assert.equal(read(b.w).activeWorkout.exercises[0].sets.length,4);
 assert.notEqual(read(b.w).activeWorkout.connectedLocalProof.association.remoteWorkoutId,read(a.w).activeWorkout.connectedLocalProof.association.remoteWorkoutId);
 a.w.toggleSet(0,0);a.w.stopRestTimer();a.w.finalizeWorkout(false);
 assert.equal((await h.finish.reconcile(nt,session)).status,'finished');
 assert.equal((await h.close.reconcile(nt,session)).status,'partner-active');
 b.w.toggleSet(0,0);b.w.stopRestTimer();b.w.finalizeWorkout(false);
 assert.equal((await g.finish.reconcile(u,session)).status,'finished');
 assert.equal((await h.close.reconcile(nt,session)).status,'closed');
 assert.equal((await a.inspect()).operations[0].sessionClosed,true);
 assert.equal((await h.prestart.attach(nt,session)).status,'closed');
 assert.equal(read(a.w).activeWorkout,null);assert.equal(read(a.w).sessions.filter(x=>x.id===hostId).length,1);
 console.log('CONNECTED_PRESTART_JOURNALED_CORE_HANDOFF_PASS');
}finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
