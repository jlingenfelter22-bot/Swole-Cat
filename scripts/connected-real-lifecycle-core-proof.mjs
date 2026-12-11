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
 await commands.command(t,{sessionId:session,operationId:randomUUID(),expectedRevision:baseline.revision,type:'change_targets',payload:{slotId:first.slotId,workingSets:after.workingSets,min:after.min,max:after.max}});
 const [invite]=await g.guest.list(b.identity());assert.equal(invite.lobbyId,session);
 lostRoute='join_dropin';await assert.rejects(g.guest.join(b.identity(),invite.lobbyId,invite.revision),{code:'UNCONFIRMED'});assert.equal(lostRoute,null);
 const joinPending=await g.guest.inspect(b.identity());assert.equal(joinPending.status,'sending');assert.equal(read(b.w).activeWorkout,null);
 const joinSent=requests.at(-1);await b.reopen();g=b.flow();
 const attached=await g.guest.retry(b.identity(),joinPending.operationId);assert.equal(attached.status,'attached');
 assert.deepEqual(requests.at(-2),joinSent);
 assert.equal(read(b.w).activeWorkout.connectedLocalProof.association.planRevision,1);
 assert.equal(read(b.w).activeWorkout.exercises[0].sets.length,after.workingSets);
 const br=(await b.inspect()).operations[0].receipt;assert.notEqual(hr.remoteWorkoutId,br.remoteWorkoutId);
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
}
try{await main()}catch{console.error('Connected actual lifecycle proof failed at '+stage);process.exitCode=1}
finally{for(const j of journals)j.close();for(const dom of resources)dom.window.close()}
