import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createSupabaseWorkoutCommandTransport,createSupabaseSessionReadTransport,createSupabaseFriendsTransport,createSupabaseProfileTransport} from '../src/connected/supabase-profile-transport.mjs';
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
const origin='https://connected-proof.invalid';
const resources=[],journals=[],requests=[];
let lostRoute=null,stage='input',input;
const routes=new Set(['create_profile','request_friend','respond_friend','promote_workout','dropin_invites','join_dropin','structure_snapshot','participation_snapshot','workout_command','leave_session','promotion_status','cancel_promotion','cancel_join']);
function config(actor,getIdentity){
 return {providerUrl:origin,publishableKey:input.key,getIdentity,readSession:async()=>({user:{id:actor.owner},access_token:actor.token}),isEnabled:()=>true,fetchImpl:async(url,o)=>{
  assert.equal(url.origin,origin);assert.equal(url.search,'');assert.equal(url.hash,'');
  const route=url.pathname.split('/').at(-1);assert.equal(url.pathname,'/rest/v1/rpc/'+route);assert(routes.has(route));
  assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');assert.equal(o.headers.apikey,input.key);assert.equal(o.headers.Authorization,'Bearer '+actor.token);assert.equal(o.headers['Content-Profile'],'connected_identity_api');
  const p=JSON.parse(o.body);requests.push({owner:actor.owner,route,p});
  const response=await fetch(input.base+url.pathname,o);
  if(lostRoute===route&&response.ok){await response.arrayBuffer();lostRoute=null;throw Error('Injected response loss after real commit')}
  return response;
 }};
}
const read=w=>JSON.parse(w.localStorage.getItem('overload_v3'));
async function device(actor){
 const owner=actor.owner;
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
 const flow=()=>createAuthenticatedWorkoutLifecycle({getIdentity:identity,canUse:()=>enabled,assertWriter:()=>{if(!writer)throw Error('Writer lost')},journal,core:w.bridge,getWorkoutId:()=>read(w).activeWorkout?.id,hasActiveWorkout:()=>!!read(w).activeWorkout,makeOperationId:randomUUID,...config(actor,identity)});
 return {w,identity,flow,inspect:()=>journal.inspect(t),enable:x=>{enabled=x},writer:x=>{writer=x},reopen:async()=>{const previous=t;journal.close();t={...t,generation:'g'+(Number(t.generation.slice(1))+1)};journal=await open();journals.push(journal);await journal.bind(t,previous)}};
}
async function main(){
 assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.CONNECTED_REAL_TRANSPORT_PROOF,'1');
 input=JSON.parse(fs.readFileSync(0,'utf8'));assert.equal(input.base,'http://127.0.0.1:54321');assert(/^sb_publishable_[A-Za-z0-9_-]+$/.test(input.key));
 const actorA=input.a,actorB=input.b;
 assert.notEqual(actorA.owner,actorB.owner);
 const a=await device(actorA),b=await device(actorB),w=a.w;
 const cfgA=config(actorA,a.identity),cfgB=config(actorB,b.identity);
 stage='friendship';
 const pA=await createSupabaseProfileTransport(cfgA).create(a.identity(),{handle:'life_wire_alpha',optIn:true,discoverable:true});
 const pB=await createSupabaseProfileTransport(cfgB).create(b.identity(),{handle:'life_wire_bravo',optIn:true,discoverable:true});
 const f=await createSupabaseFriendsTransport(cfgA).request(a.identity(),pB.publicId);
 await createSupabaseFriendsTransport(cfgB).respond(b.identity(),{requestId:f.requestId,revision:f.revision,action:'accept'});
 stage='promotion';
 const initial=read(w);w.startRoutineFresh(initial.routines[0].id,initial.programs[0].id);
 w.updateSet(0,0,'reps','9');w.toggleSet(0,0);w.startRestTimer(120);
 w.eval('window.refs={workout:state.activeWorkout,set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const workout=read(w).activeWorkout.id,personal=read(w).activeWorkout.exercises;
 let h=a.flow(),g=b.flow(),t=a.identity();
 lostRoute='promote_workout';await assert.rejects(h.host.invite(t,workout,pB.publicId),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const pending=await h.host.inspect(t,workout);assert.equal(pending.status,'sending');
 const sent=requests.at(-1);await a.reopen();h=a.flow();t=a.identity();
 assert.deepEqual(await h.host.retry(t,workout,pending.operationId),{status:'attached',workoutId:workout});
 assert.deepEqual(requests.at(-1),sent);assert.deepEqual(read(w).activeWorkout.exercises,personal);
 assert(w.eval('state.activeWorkout===refs.workout&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 const hr=(await a.inspect()).operations[0].receipt,session=hr.sessionId;
 stage='late join history';
 const reader=createSupabaseSessionReadTransport(cfgA),commands=createSupabaseWorkoutCommandTransport(cfgA);
 const baseline=(await reader.structure(t,session)).snapshot,first=baseline.slots[0];
 const after={...first,workingSets:first.workingSets===20?19:first.workingSets+1};
 await commands.command(t,{version:1,sessionId:session,operationId:randomUUID(),expectedRevision:baseline.revision,type:'change_targets',payload:{slotId:first.slotId,workingSets:after.workingSets,min:after.min,max:after.max}});
 stage='late join invitation';
 const [invite]=await g.guest.list(b.identity());assert.equal(invite.lobbyId,session);
 lostRoute='join_dropin';await assert.rejects(g.guest.join(b.identity(),invite.lobbyId,invite.revision),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const joinPending=await g.guest.inspect(b.identity());assert.equal(joinPending.status,'sending');assert.equal(read(b.w).activeWorkout,null);
 const joinSent=requests.at(-1);await b.reopen();g=b.flow();
 stage='late join attachment';
 const attached=await g.guest.retry(b.identity(),joinPending.operationId);assert.equal(attached.status,'attached');
 assert.deepEqual(requests.at(-2),joinSent);
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.planRevision,1);
 assert.equal(read(b.w).activeWorkout.exercises[0].sets.length,after.workingSets);
 const br=(await b.inspect()).operations[0].receipt;assert.notEqual(hr.remoteWorkoutId,br.remoteWorkoutId);
 stage='late join roster';
 const roster=await reader.participation(t,session);assert.equal(roster.peerStatus,'active');
 stage='departure';
 b.w.updateSet(0,0,'reps','7');b.w.toggleSet(0,0);b.w.startRestTimer(120);
 b.w.eval('window.refs={workout:state.activeWorkout,set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs}');
 const guestPersonal=read(b.w).activeWorkout.exercises;
 lostRoute='leave_session';await assert.rejects(g.departure.leave(b.identity(),joinPending.operationId),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const leaveSent=requests.at(-1);assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.operationId,joinPending.operationId);
 await b.reopen();g=b.flow();assert.equal((await g.departure.leave(b.identity(),joinPending.operationId)).status,'departed');
 assert.deepEqual(requests.at(-1),leaveSent);assert.equal(read(b.w).activeWorkout.connectedLocalProof.association,null);
 assert.deepEqual(read(b.w).activeWorkout.exercises,guestPersonal);
 assert(b.w.eval('state.activeWorkout===refs.workout&&state.activeWorkout.exercises[0].sets[0]===refs.set&&restDeadlineMs===refs.deadline'));
 const afterLeave=await reader.participation(t,session);assert.equal(afterLeave.peerStatus,'left');assert.equal(afterLeave.roster.length,1);
 await assert.rejects(createSupabaseSessionReadTransport(cfgB).structure(b.identity(),session),{code:'42501'});
 assert.equal((await h.departure.leave(t,pending.operationId)).status,'departed');
 assert.equal(read(w).activeWorkout.connectedLocalProof.association,null);assert.deepEqual(read(w).activeWorkout.exercises,personal);
 assert.equal((await g.guest.inspect(b.identity())).status,'ready');
 console.log('CONNECTED_REAL_JS_LIFECYCLE_CORE_PASS');
 await terminalProof(input.c,input.d,input.e,input.f);
 console.log('CONNECTED_REAL_JS_TERMINAL_CORE_PASS');
}

async function terminalProof(actorC,actorD,actorE,actorF){
 stage='terminal friendship';
 const c=await device(actorC),d=await device(actorD),e=await device(actorE),f=await device(actorF);
 const configs=[c,d,e,f].map((device,i)=>config([actorC,actorD,actorE,actorF][i],device.identity));
 const [pc,pd,pe,pf]=await Promise.all(configs.map((cfg,i)=>createSupabaseProfileTransport(cfg).create([c,d,e,f][i].identity(),{handle:'terminal_wire_'+['charlie','delta','echo','foxtrot'][i],optIn:true,discoverable:true})));
 const friend=async(i,j,publicId)=>{
  const devices=[c,d,e,f],r=await createSupabaseFriendsTransport(configs[i]).request(devices[i].identity(),publicId);
  await createSupabaseFriendsTransport(configs[j]).respond(devices[j].identity(),{requestId:r.requestId,revision:r.revision,action:'accept'});
 };
 await friend(0,1,pd.publicId);await friend(2,3,pf.publicId);await friend(2,1,pd.publicId);
 const start=device=>{const w=device.w,initial=read(w);w.startRoutineFresh(initial.routines[0].id,initial.programs[0].id);return read(w).activeWorkout.id};
 const finishLocal=device=>{const w=device.w,id=read(w).activeWorkout.id;w.updateSet(0,0,'reps','8');w.toggleSet(0,0);w.stopRestTimer();w.finalizeWorkout(false);assert.equal(read(w).activeWorkout,null);assert.equal(read(w).sessions.filter(x=>x.id===id).length,1);return read(w).sessions};
 stage='terminal completion';
 const workout=start(c);let h=c.flow(),g=d.flow(),t=c.identity(),u=d.identity();
 assert.equal((await h.host.invite(t,workout,pd.publicId)).status,'attached');
 const hostOp=(await h.host.inspect(t,workout)).operationId,hr=(await c.inspect()).operations[0].receipt;
 const [invite]=await g.guest.list(u);
 assert.equal((await g.guest.join(u,invite.lobbyId,invite.revision)).status,'attached');
 const guestOp=(await g.guest.inspect(u)).operationId;
 const n=requests.length;await assert.rejects(h.finish.reconcile(t,hostOp),/not saved/);assert.equal(requests.length,n);
 const hostHistory=finishLocal(c);lostRoute='workout_command';
 await assert.rejects(h.finish.reconcile(t,hostOp),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const hostSent=requests.at(-1);assert.equal(hostSent.p.p_kind,'finish_self');
 assert.equal((await c.inspect()).operations[0].status,'finishing');
 await c.reopen();h=c.flow();t=c.identity();
 assert.deepEqual(await h.finish.reconcile(t,hostOp),{status:'finished'});
 assert.deepEqual(requests.at(-2),hostSent);assert.deepEqual(read(c.w).sessions,hostHistory);
 assert.equal((await c.inspect()).operations[0].status,'closed');
 assert.equal((await h.close.reconcile(t,hostOp)).status,'partner-active');
 assert(read(d.w).activeWorkout);
 const guestHistory=finishLocal(d);
 lostRoute='workout_command';await assert.rejects(g.finish.reconcile(u,guestOp),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const guestSent=requests.at(-1);assert.equal(guestSent.p.p_kind,'finish_self');
 await d.reopen();g=d.flow();u=d.identity();
 assert.deepEqual(await g.finish.reconcile(u,guestOp),{status:'finished'});assert.deepEqual(requests.at(-2),guestSent);
 assert.deepEqual(read(d.w).sessions,guestHistory);
 stage='terminal closure';
 lostRoute='workout_command';await assert.rejects(h.close.reconcile(t,hostOp),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const closeSent=requests.at(-1);assert.equal(closeSent.p.p_kind,'close');
 assert.notEqual((await c.inspect()).operations[0].sessionClosed,true);
 await c.reopen();h=c.flow();t=c.identity();
 assert.deepEqual(await h.close.reconcile(t,hostOp),{status:'closed'});assert.deepEqual(requests.at(-2),closeSent);
 assert.equal((await c.inspect()).operations[0].sessionClosed,true);
 const reader=createSupabaseSessionReadTransport(configs[0]);
 assert.equal((await reader.structure(t,hr.sessionId)).snapshot.status,'closed');
 assert.deepEqual(read(c.w).sessions,hostHistory);assert.deepEqual(read(d.w).sessions,guestHistory);
 const count=requests.length;assert.equal((await h.close.reconcile(t,hostOp)).status,'closed');assert.equal(requests.length,count);
 stage='terminal promotion cancellation';
 const ew=start(e);let ef=e.flow(),et=e.identity();
 e.w.updateSet(0,0,'reps','9');e.w.toggleSet(0,0);e.w.startRestTimer(120);
 const personal=read(e.w).activeWorkout.exercises;
 assert.equal((await ef.host.invite(et,ew,pf.publicId)).status,'attached');
 const ep=(await ef.host.inspect(et,ew)).operationId;
 lostRoute='cancel_promotion';await assert.rejects(ef.cancellation.cancel(et,ep),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const cancelSent=requests.at(-1);assert.equal(read(e.w).activeWorkout.connectedLocalProof.association.operationId,ep);
 await e.reopen();ef=e.flow();et=e.identity();
 assert.equal((await ef.cancellation.cancel(et,ep)).status,'cancelled');assert.deepEqual(requests.at(-1),cancelSent);
 assert.equal(read(e.w).activeWorkout.connectedLocalProof.association,null);assert.deepEqual(read(e.w).activeWorkout.exercises,personal);
 assert.equal((await f.flow().guest.list(f.identity())).length,0);
 stage='terminal join release';
 // Different peer avoids the actual same-pair cooldown. D's prior workout
 // is saved and the original shared session has already closed.
 assert.equal((await ef.host.invite(et,ew,pd.publicId)).status,'attached');
 const [nextInvite]=await g.guest.list(u);assert(nextInvite);
 lostRoute='join_dropin';await assert.rejects(g.guest.join(u,nextInvite.lobbyId,nextInvite.revision),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const pending=await g.guest.inspect(u);assert.equal(pending.status,'sending');assert.equal(read(d.w).activeWorkout,null);
 lostRoute='cancel_join';await assert.rejects(g.guest.release(u,pending.operationId),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const releaseSent=requests.at(-1);assert.equal((await g.guest.inspect(u)).status,'join-release-pending');
 await d.reopen();g=d.flow();u=d.identity();
 assert.equal((await g.guest.release(u,pending.operationId)).status,'released');assert.deepEqual(requests.at(-1),releaseSent);
 assert.equal(read(d.w).activeWorkout,null);assert.deepEqual(read(d.w).sessions,guestHistory);
 assert.equal((await g.guest.inspect(u)).status,'ready');
 const eop=(await ef.host.inspect(et,ew)).operationId;
 assert.equal((await ef.departure.leave(et,eop)).status,'departed');assert.deepEqual(read(e.w).activeWorkout.exercises,personal);
}

try{await main()}catch{console.error('Connected actual lifecycle proof failed at '+stage);process.exitCode=1}
finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
