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
const host=uuid(1),guest=uuid(2),hostPublic=uuid(3),guestPublic=uuid(4),origin='https://lifecycle-integration.invalid',now=1700000000000;
let serial=100,session=null,lostRoute=null,hold=null,requests=[],sessions=0;
const promotions=new Map(),joinCancels=new Set(),cancelled=new Set();
const resources=[],journals=[];
const token=owner=>[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:uuid(5),role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
function denied(){return Response.json({code:'42501'},{status:403})}
function hostProof(s){return {ownerId:host,operationId:s.op,sessionId:s.id,participantId:s.hm,remoteWorkoutId:s.hw,role:'host',status:'active',revision:s.rev,planRevision:s.events.length+1,slots:s.slots}}
async function fetchFor(owner,url,o){
 assert.equal(o.headers.Authorization,'Bearer '+token(owner));assert.equal(o.headers['Content-Profile'],'connected_identity_api');
 const route=url.pathname.split('/').at(-1),p=JSON.parse(o.body);requests.push({owner,route,p});
 if(hold&&route===hold.route)await hold.promise;
 let result;
 if(route==='promote_workout'){
  assert.equal(owner,host);assert.deepEqual(Object.keys(p).sort(),['p_operation','p_peer','p_slots']);assert.equal(p.p_peer,guestPublic);
  if(cancelled.has(p.p_operation))return denied();
  if(promotions.has(p.p_operation)){session=promotions.get(p.p_operation);assert.deepEqual(p.p_slots,session.original)}
  else{session={id:uuid(++serial),hm:uuid(++serial),hw:uuid(++serial),gm:uuid(++serial),gw:uuid(++serial),op:p.p_operation,original:p.p_slots,slots:p.p_slots,events:[],rev:1,joinState:'pending',left:new Set(),joinOp:null};promotions.set(p.p_operation,session);sessions++}
  result=hostProof(session);
 }else if(route==='dropin_invites'){
  result=session&&session.joinState==='pending'?[{lobbyId:session.id,revision:2,status:'started',direction:owner===guest?'incoming':'outgoing',expiresAt:'2026-12-11T20:00:00+00:00',joinState:'pending',peer:{publicId:owner===guest?hostPublic:guestPublic,handle:owner===guest?'host_cat':'guest_cat'}}]:[];
 }else if(route==='promotion_status'){
  assert.equal(owner,host);const s=promotions.get(p.p_operation);
  result={ownerId:owner,operationId:p.p_operation,sessionId:s?.id??null,status:cancelled.has(p.p_operation)?'cancelled':s?s.joinState:'unknown'};
 }else if(route==='cancel_promotion'){
  assert.equal(owner,host);const s=promotions.get(p.p_operation);if(s?.joinState==='joined')return denied();
  cancelled.add(p.p_operation);if(s)s.joinState='cancelled';
  result={ownerId:owner,operationId:p.p_operation,terminal:true};
 }else if(route==='join_dropin'){
  assert.equal(owner,guest);assert.deepEqual(Object.keys(p).sort(),['p_lobby','p_operation','p_revision']);
  assert.equal(p.p_lobby,session.id);assert.equal(p.p_revision,2);
  if(joinCancels.has(p.p_operation)||session.left.has(guest))return denied();
  if(session.joinOp){assert.equal(session.joinOp,p.p_operation)}else{session.joinOp=p.p_operation;session.joinState='joined';session.rev++}
  result={sessionId:session.id,participantId:session.gm,remoteWorkoutId:session.gw};
 }else if(route==='structure_snapshot'){
  const s=session;assert.equal(p.p_session,s.id);if(s.left.has(owner))return denied();
  result={version:2,snapshot:{sessionId:s.id,revision:s.rev,planRevision:s.events.length+1,status:'active',slots:s.slots,retired:[],viewer:{participantId:owner===host?s.hm:s.gm,workoutId:owner===host?s.hw:s.gw,role:owner===host?'host':'participant',status:'active',authorityRevision:1}},planEvents:s.events};
 }else if(route==='leave_session'){
  const s=session;assert.deepEqual(p,{p_session:s.id,p_participant:owner===host?s.hm:s.gm,p_workout:owner===host?s.hw:s.gw});
  s.left.add(owner);
  result={ownerId:owner,sessionId:s.id,participantId:p.p_participant,remoteWorkoutId:p.p_workout,status:'removed'};
 }else if(route==='cancel_join'){
  assert.equal(owner,guest);assert.equal(p.p_lobby,session.id);
  joinCancels.add(p.p_operation);if(session.joinOp===p.p_operation)session.left.add(guest);
  result={ownerId:owner,operationId:p.p_operation,sessionId:session.id,terminal:true};
 }else throw Error('Unexpected RPC '+route);
 if(lostRoute===route){lostRoute=null;throw Error('response lost after commit')}
 return Response.json(result);
}
const read=w=>JSON.parse(w.localStorage.getItem('overload_v3'));
async function device(owner){
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://swole-cat.test/',pretendToBeVisual:true,beforeParse(w){
  w.localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}));w.fetch=()=>Promise.reject(Error('Offline fixture'));w.confirm=()=>true;w.alert=()=>{};w.scrollTo=()=>{};
 }});
 resources.push(dom);await wait(100);const w=dom.window;w.HTMLElement.prototype.scrollIntoView=()=>{};w.installRegressionFixturePlan();
 let t={ownerId:owner,generation:'g1'},enabled=true,writer=true;
 const identity=()=>({...t});
 w.identity=identity;w.validateSlot=x=>validatePlanSlot(plain(x));w.encodeSlot=x=>plain(encodePlanSlot(plain(x)));
 w.lineages=(a,s)=>deriveReplacementLineages(plain(a),plain(s));w.structure=(a,s,e)=>deriveStructureChanges(plain(a),plain(s),plain(e));w.unified=(a,s,e)=>deriveUnifiedStructure(plain(a),plain(s),plain(e));
 w.eval('window.bridge=installConnectedLocalProof(window.identity,window.validateSlot,window.encodeSlot,window.lineages,window.structure,window.unified)');
 const name='lifecycle-'+owner,open=()=>openConnectedJournal({indexedDB,name,getIdentity:identity});
 let journal=await open();journals.push(journal);await journal.bind(t);
 const flow=()=>createAuthenticatedWorkoutLifecycle({getIdentity:identity,canUse:()=>enabled,assertWriter:()=>{if(!writer)throw Error('Writer lost')},journal,core:w.bridge,getWorkoutId:()=>read(w).activeWorkout?.id,hasActiveWorkout:()=>!!read(w).activeWorkout,makeOperationId:()=>uuid(++serial),providerUrl:origin,publishableKey:'sb_publishable_fixture',readSession:async()=>({user:{id:owner},access_token:token(owner)}),now:()=>now,fetchImpl:(url,o)=>fetchFor(owner,url,o)});
 return {w,identity,flow,inspect:()=>journal.inspect(t),enable:x=>{enabled=x},writer:x=>{writer=x},reopen:async()=>{const previous=t;journal.close();t={...t,generation:'g'+(Number(t.generation.slice(1))+1)};journal=await open();journals.push(journal);await journal.bind(t,previous)}};
}
try{
 const a=await device(host),b=await device(guest),w=a.w;
 const initial=read(w);w.startRoutineFresh(initial.routines[0].id,initial.programs[0].id);
 w.updateSet(0,0,'reps','9');w.toggleSet(0,0);w.startRestTimer(120);
 w.eval('window.refs={workout:state.activeWorkout,set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const workout=read(w).activeWorkout.id,personal=read(w).activeWorkout.exercises;
 let h=a.flow(),g=b.flow(),t=a.identity();
 const n=requests.length;a.enable(false);await assert.rejects(h.host.invite(t,workout,guestPublic),/unavailable/);a.enable(true);
 a.writer(false);await assert.rejects(h.host.invite(t,workout,guestPublic),/unavailable/);a.writer(true);assert.equal(requests.length,n);
 lostRoute='promote_workout';await assert.rejects(h.host.invite(t,workout,guestPublic),{code:'UNCONFIRMED'});
 const pending=await h.host.inspect(t,workout);assert.equal(pending.status,'sending');assert.equal(sessions,1);
 const sent=requests.at(-1);await a.reopen();h=a.flow();t=a.identity();
 assert.deepEqual(await h.host.retry(t,workout,pending.operationId),{status:'attached',workoutId:workout});
 assert.deepEqual(requests.at(-1),sent);assert.equal(sessions,1);assert.deepEqual(read(w).activeWorkout.exercises,personal);
 assert(w.eval('state.activeWorkout===refs.workout&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 lostRoute='cancel_promotion';await assert.rejects(h.cancellation.cancel(t,pending.operationId),{code:'UNCONFIRMED'});
 assert.equal(read(w).activeWorkout.connectedLocalProof.association.operationId,pending.operationId);
 assert.equal((await h.cancellation.cancel(t,pending.operationId)).status,'cancelled');
 assert.equal(read(w).activeWorkout.connectedLocalProof.association,null);assert.deepEqual(read(w).activeWorkout.exercises,personal);
 assert.equal((await h.host.invite(t,workout,guestPublic)).status,'attached');assert.equal(sessions,2);
 // Host changes one shared target before recipient joins. The guest must
 // receive the full edited history and current plan, not the old invitation.
 const before=session.slots[0],after={...before,workingSets:before.workingSets===20?19:before.workingSets+1};
 session.slots=[after,...session.slots.slice(1)];session.events=[{planRevision:2,revision:++session.rev,type:'change_targets',payload:{slotId:before.slotId,workingSets:after.workingSets,min:after.min,max:after.max},before}];
 const [invite]=await g.guest.list(b.identity());assert.equal(invite.lobbyId,session.id);
 lostRoute='join_dropin';await assert.rejects(g.guest.join(b.identity(),invite.lobbyId,invite.revision),{code:'UNCONFIRMED'});
 const joinPending=await g.guest.inspect(b.identity());assert.equal(joinPending.status,'sending');assert.equal(read(b.w).activeWorkout,null);
 const joinSent=requests.at(-1);await b.reopen();g=b.flow();
 const attached=await g.guest.retry(b.identity(),joinPending.operationId);assert.equal(attached.status,'attached');
 assert.deepEqual(requests.at(-2),joinSent);assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.planRevision,1);
 assert.equal(read(b.w).activeWorkout.exercises[0].sets.length,after.workingSets);
 assert.deepEqual(read(w).activeWorkout.exercises,personal);
 b.w.updateSet(0,0,'reps','7');b.w.toggleSet(0,0);b.w.startRestTimer(120);
 b.w.eval('window.refs={workout:state.activeWorkout,set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const guestPersonal=read(b.w).activeWorkout.exercises;
 let release;hold={route:'leave_session',promise:new Promise(r=>release=r)};
 lostRoute='leave_session';const leaving=g.departure.leave(b.identity(),joinPending.operationId);
 const rejected=assert.rejects(leaving,{code:'UNCONFIRMED'});
 for(let i=0;i<200&&requests.at(-1)?.route!=='leave_session';i++)await wait(2);
 await assert.rejects(g.guest.release(b.identity(),joinPending.operationId),/action in progress/);release();hold=null;await rejected;
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.operationId,joinPending.operationId);
 assert.equal((await g.departure.leave(b.identity(),joinPending.operationId)).status,'departed');
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association,null);assert.deepEqual(read(b.w).activeWorkout.exercises,guestPersonal);
 assert(b.w.eval('state.activeWorkout===refs.workout&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 assert.deepEqual(read(w).activeWorkout.exercises,personal);
 assert.equal((await g.guest.inspect(b.identity())).status,'ready');
 const hostPending=await h.host.inspect(t,workout);assert.equal((await h.departure.leave(t,hostPending.operationId)).status,'departed');
 assert.equal(read(w).activeWorkout.connectedLocalProof.association,null);
 assert.deepEqual(read(w).activeWorkout.exercises,personal);
 console.log('CONNECTED_AUTHENTICATED_LIFECYCLE_CORE_RECOVERY_PASS');
}finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
