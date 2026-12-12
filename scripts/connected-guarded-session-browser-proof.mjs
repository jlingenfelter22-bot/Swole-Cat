import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {validatePlanSlot} from '../src/connected/measurement.mjs';
const root=process.cwd(),index=await fs.readFile('www/index.html','utf8');
const shell=index.replace('<script src="./app.js"></script>','<script type="module" src="/dev/connected/guarded-core-preview.mjs"></script>');
assert.notEqual(shell,index);
const server=http.createServer(async(req,res)=>{
 try{
  const p=new URL(req.url,'http://localhost').pathname;
  if(p==='/www/session-browser.html'){res.setHeader('Content-Type','text/html');res.end(shell);return}
  if(p==='/storage-probe.html'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Storage fixture only</title>');return}
  if(p!=='/scripts/test-runtime-fixture.js'&&p!=='/src/measurement/canonical-load.mjs'&&!/^\/(www\/|src\/connected\/|dev\/connected\/)/.test(p))throw Error('Not fixture resource');
  const f=path.resolve(root,'.'+p);if(!f.startsWith(root+path.sep))throw Error('Outside fixture');
  const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
  res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f));
 }catch{res.statusCode=404;res.end('Not found')}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owners=[id(1),id(2)],profiles=[{publicId:id(3),handle:'host_cat',optedIn:true,discoverable:true,revision:1},{publicId:id(4),handle:'guest_cat',optedIn:true,discoverable:true,revision:1}];
const session=id(5),members=owners.map((ownerId,i)=>({ownerId,participantId:id(6+i),workoutId:id(8+i),role:i?'participant':'host',status:'active',authorityRevision:1}));
let lobby=null,slots=[],revision=1,sessionStatus='active',lose=null;
const requests=[],contexts=[],permissionReceipts=new Map(),editReceipts=new Map(),planEvents=[],retired=[];
const peer=i=>({publicId:profiles[1-i].publicId,handle:profiles[1-i].handle});
const row=i=>({lobbyId:session,revision:lobby.revision,status:lobby.status,direction:i?'incoming':'outgoing',expiresAt:'2026-12-11T23:00:00Z',peer:peer(i)});
function response(i,route,p){
 requests.push({i,route,p});
 let result;
 if(route==='mine')result={eligible:true,profile:profiles[i]};
 else if(route==='friends')result=[{requestId:id(12),revision:2,status:'accepted',direction:i?'incoming':'outgoing',profile:peer(i)}];
 else if(route==='own_blocks'||route==='dropin_invites')result=[];
 else if(route==='workout_lobbies')result=lobby&&sessionStatus==='active'?[row(i)]:[];
 else if(route==='invite_workout'){
  assert.equal(i,0);assert.equal(p.p_peer,profiles[1].publicId);p.p_slots.forEach(validatePlanSlot);
  if(lobby){assert.equal(p.p_operation,lobby.op);assert.deepEqual(p.p_slots,slots)}
  else{slots=p.p_slots;lobby={op:p.p_operation,revision:1,status:'pending'}}
  result=row(i);
 }else if(route==='preview_workout_invite'){
  assert.equal(p.p_lobby,session);result={lobbyId:session,revision:lobby.revision,slots};
 }else if(route==='respond_workout'){
  assert.equal(i,1);assert.equal(p.p_lobby,session);assert.equal(p.p_revision,lobby.revision);assert.equal(p.p_action,'accept');assert.equal(lobby.status,'pending');lobby.status='accepted';lobby.revision++;result=row(i);
 }else if(route==='start_workout'){
  assert.equal(i,0);assert.equal(p.p_lobby,session);assert.equal(p.p_revision,lobby.revision);assert.equal(lobby.status,'accepted');lobby.status='started';lobby.revision++;result={sessionId:session,status:'started'};
 }else if(route==='structure_snapshot'){
  assert.equal(p.p_session,session);assert.equal(lobby.status,'started');
  const {ownerId,...viewer}=members[i];result={version:2,snapshot:{sessionId:session,revision,planRevision:planEvents.length+1,status:sessionStatus,slots,retired,viewer},planEvents};
 }else if(route==='participation_snapshot'){
  assert.equal(p.p_session,session);result={sessionId:session,revision,planRevision:planEvents.length+1,status:sessionStatus,selfParticipantId:members[i].participantId,roster:members.map(({participantId,role,status})=>({participantId,role,status})),peerStatus:members[1-i].status};
 }else if(route==='workout_command'){
  assert.equal(p.p_session,session);
  if(permissionReceipts.has(p.p_operation)){
   const prior=permissionReceipts.get(p.p_operation);assert.equal(i,0);assert.deepEqual(p,prior.p);return {result:prior.result};
  }
  if(editReceipts.has(p.p_operation)){
   const prior=editReceipts.get(p.p_operation);assert.equal(i,prior.i);assert(['host','editor'].includes(members[i].role));assert.deepEqual(p,prior.p);return {result:prior.result};
  }
  assert.equal(p.p_expected,revision);
  if(['grant_editor','revoke_editor'].includes(p.p_kind)){
   assert.equal(i,0);assert.equal(members[0].status,'active');assert.equal(members[1].status,'active');
   assert.deepEqual(p.p_payload,{participantId:members[1].participantId});
   assert.equal(members[1].role,p.p_kind==='grant_editor'?'participant':'editor');
   members[1].role=p.p_kind==='grant_editor'?'editor':'participant';members[1].authorityRevision=revision+1;
   result={operationId:p.p_operation,acceptedRevision:++revision,planRevision:planEvents.length+1,resultCode:'accepted'};
   permissionReceipts.set(p.p_operation,{p:structuredClone(p),result});
   if(lose===route){lose=null;return {lost:true}}
   return {result};
  }
  if(['change_targets','reorder_slots','replace_slot'].includes(p.p_kind)){
   assert(['host','editor'].includes(members[i].role));assert.equal(members[0].status,'active');assert.equal(members[i].status,'active');
   const payload=p.p_payload;let before;
   if(p.p_kind==='change_targets'){
    const j=slots.findIndex(x=>x.slotId===payload.slotId);assert(j>=0);before=structuredClone(slots[j]);
    slots[j]={...before,workingSets:payload.workingSets,min:payload.min,max:payload.max};validatePlanSlot(slots[j]);
   }else if(p.p_kind==='reorder_slots'){
    before=slots.map(x=>x.slotId);assert.equal(payload.slotIds.length,slots.length);assert.equal(new Set(payload.slotIds).size,slots.length);assert(payload.slotIds.every(k=>before.includes(k)));slots=payload.slotIds.map(k=>slots.find(x=>x.slotId===k));
   }else{
    const j=slots.findIndex(x=>x.slotId===payload.oldSlotId);assert(j>=0);before=structuredClone(slots[j]);validatePlanSlot(payload.slot);assert(!slots.some(x=>x.slotId===payload.slot.slotId));slots[j]=structuredClone(payload.slot);
    retired.push({slot:before,retiredRevision:revision+1,replacedBy:payload.slot.slotId});
   }
   revision++;planEvents.push({planRevision:planEvents.length+2,revision,type:p.p_kind,payload:structuredClone(payload),before});
   result={operationId:p.p_operation,acceptedRevision:revision,planRevision:planEvents.length+1,resultCode:'accepted'};
   editReceipts.set(p.p_operation,{i,p:structuredClone(p),result});
   if(lose===route){lose=null;return {lost:true}}
   return {result};
  }
  if(p.p_kind==='finish_self'){assert.equal(p.p_payload.workoutId,members[i].workoutId);members[i].status='finished'}
  else if(p.p_kind==='close'){assert.equal(i,0);assert(members.every(m=>m.status==='finished'));sessionStatus='closed'}
  else throw Error('Unexpected command');
  result={operationId:p.p_operation,acceptedRevision:++revision,planRevision:planEvents.length+1,resultCode:'accepted'};
 }else throw Error('Unexpected RPC '+route);
 if(lose===route){lose=null;return {lost:true}}
 return {result};
}
let browser;
async function open(context,i,seed,{expectedBoot=null,signedIn=true}={}){
 const page=await context.newPage();page.on('dialog',d=>d.accept());
 // Initialize the disposable fixture BEFORE app boot schedules onboarding.
 if(seed)await page.addInitScript(()=>{if(localStorage.getItem('overload_v3')===null)localStorage.setItem('overload_v3',JSON.stringify({ui:{onboardingDone:true,haptics:false,keepAwake:false}}))});
 await page.exposeFunction('connectedFixtureRpc',(route,p)=>response(i,route,p));
 await page.goto(origin+'/www/session-browser.html');await page.waitForFunction(()=>window.guardedCoreStatus==='ready');
 if(expectedBoot){
  // Inspect the primary bytes and receipt immediately after actual core boot,
  // BEFORE loading Connected proof hooks or mounting the guarded runtime.
  const boot=await page.evaluate(()=>({primary:localStorage.getItem('overload_v3'),receipt:localStorage.getItem('swolecat-connected-workspace-review-v1'),lineage:localStorage.getItem('swolecat-connected-lineage-v1')}));
  assert.deepEqual(boot,expectedBoot,'Core startup must not rewrite the pending primary/receipt/lineage');
  assert(await page.evaluate(()=>!storageWriteBlocked&&!recoveredFromSnapshot));
  // Also inspect the actual normalized in-memory workout, not just the
  // unchanged bytes. Identity, occurrence mapping and recorded sets must
  // survive normalization before the offline-safe proof hook is installed.
  const persisted=JSON.parse(expectedBoot.primary).activeWorkout;
  if(persisted){
   const memory=await page.evaluate(()=>JSON.parse(JSON.stringify(state.activeWorkout)));
   assert.equal(memory.id,persisted.id);assert.deepEqual(memory.connectedLocalProof,persisted.connectedLocalProof);
   assert.deepEqual(memory.exercises.map(e=>({exerciseId:e.exerciseId,occurrence:e.connectedOccurrence,sets:e.sets})),persisted.exercises.map(e=>({exerciseId:e.exerciseId,occurrence:e.connectedOccurrence,sets:e.sets})));
  }
 }
 await page.addScriptTag({url:origin+'/scripts/test-runtime-fixture.js'});
 await page.addScriptTag({url:origin+'/dev/connected/core-local-proof.js'});
 await page.evaluate(async({owner,profile,seed,signedIn})=>{
  closeModal();
  if(seed){
   state.ui.onboardingDone=true;installRegressionFixturePlan();
   // Establish the same canonical shape the actual startup loader uses,
   // before review evidence or personal-data baselines are captured.
   // The fixture helper creates routines without archivedAt.
   state=normalizeState(JSON.parse(JSON.stringify(state)));
   if(!save())throw Error('Fixture save failed');
   const persisted=JSON.parse(localStorage.getItem('overload_v3'));
   if(!persisted.routines.every(r=>Object.hasOwn(r,'archivedAt')&&r.archivedAt===null))throw Error('Fixture routines not normalized');
  }
  const {mountGuardedSessionCorePreview}=await import('/dev/connected/guarded-session-core-preview.mjs');
  const rt=window.SwoleCatRuntime,original=rt.getService('cloudSync');
  const providerUrl='https://session-browser.invalid',publishableKey='sb_publishable_fixture',now=1700000000000;
  let sessionsEnabled=true,actor=signedIn?owner:null;
  const records=['profile','settings','favorites','exercise_preferences','bodyweight','app_state'].map(type=>({type,id:'singleton',hash:original.connectedDigestSerialized(type)}));
  const b64=s=>btoa(s).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const token=()=>[b64('{}'),b64(JSON.stringify({sub:actor,iss:providerUrl+'/auth/v1',session_id:'11111111-1111-4111-8111-111111111111',role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+60})),'fixtureSignature'].join('.');
  rt.registerService('cloudConfig',{read:()=>({configured:true,provider:'supabase',supabaseUrl:providerUrl,supabasePublishableKey:publishableKey})});
  rt.registerService('identity',{snapshot:()=>({signedIn:!!actor,status:actor?'signed_in':'signed_out',configured:true,providerReady:true,user:actor?{id:actor}:null}),canUseCloud:()=>false});
  rt.registerService('identityProviderLoader',{provider:'supabase',async readConnectedSession(){return {user:{id:actor},access_token:token()}}});
  rt.registerService('cloudSync',{...original,
   connectedWorkspaceFacts:()=>({ownerId:owner,deviceId:'device-'+owner,storageHealthy:true,transitioning:false,pausedAfterErase:false,lastSyncAt:'2026-12-08T00:00:00Z'}),
   readConnectedReviewCandidate:()=>({ownerId:owner,deviceId:'device-'+owner,snapshotDigest:original.connectedDigestSerialized(localStorage.getItem('overload_v3')),records:structuredClone(records)}),
   async readConnectedReviewPage({ownerId,afterSeq,limit}){return records.map((x,i)=>({...x,ownerId,seq:i+1,deleted:false})).filter(x=>x.seq>afterSeq).slice(0,limit)}
  });
  const preview=mountGuardedSessionCorePreview({providerUrl,publishableKey,environmentId:'session-browser-fixture',isEnabled:()=>true,isFriendsEnabled:()=>true,isSessionsEnabled:()=>sessionsEnabled,now:()=>now,fetchImpl:async(url,o)=>{
   if(url.origin!==providerUrl||o.headers.Authorization!=='Bearer '+token()||o.headers['Content-Profile']!=='connected_identity_api')throw Error('Invalid request boundary');
   const answer=await window.connectedFixtureRpc(url.pathname.split('/').at(-1),JSON.parse(o.body));
   if(answer.lost)throw Error('Lost after commit');return Response.json(answer.result);
  }});
  window.sessionTest={preview,enable(v){sessionsEnabled=v;preview.flagChanged()},signOut(){actor=null;rt.events.dispatchEvent(new Event('identity:changed'))},signIn(){actor=owner;rt.events.dispatchEvent(new Event('identity:changed'))},read(){return JSON.parse(localStorage.getItem('overload_v3'))}};
 },{owner:owners[i],profile:profiles[i],seed,signedIn});
 return page;
}
async function activate(page,{verify=false}={}){
 const onboarding=page.locator('#connectedOnboardingDialog');
 assert.equal(await page.locator('#modal.open').count(),0,'Unexpected core modal before Connected entry');
 await page.locator('#connectedOnboardingEntry').click();
 if(verify){await onboarding.getByRole('button',{name:'Verify workspace',exact:true}).click()}
 await onboarding.getByRole('button',{name:'Open shared workouts',exact:true}).click();
 const hub=page.locator('#connectedSessionHub');await hub.getByRole('button',{name:'Refresh',exact:true}).waitFor();
 return hub;
}
const read=p=>p.evaluate(()=>sessionTest.read());
const bootBytes=p=>p.evaluate(()=>({primary:localStorage.getItem('overload_v3'),receipt:localStorage.getItem('swolecat-connected-workspace-review-v1'),lineage:localStorage.getItem('swolecat-connected-lineage-v1')}));
const digest=raw=>createHash('sha256').update(raw,'utf8').digest('hex');
// Storage-only probe is opened AFTER app closure; real graceful pagehide
// saves must settle before recording the durable boot boundary.
async function closedStorage(context,mutate=null){
 const probe=await context.newPage();
 try{
  await probe.goto(origin+'/storage-probe.html');
  assert.equal(await probe.evaluate(()=>typeof window.SwoleCatRuntime),'undefined');
  if(mutate)await mutate(probe);
  return await bootBytes(probe);
 }finally{await probe.close()}
}
try{
 browser=await chromium.launch({headless:true});
 for(let i=0;i<2;i++){
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
  contexts.push(ctx);await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 }
 let a=await open(contexts[0],0,true),b=await open(contexts[1],1,true);
 assert.equal(await a.locator('#connectedSessionHubEntry').isVisible(),false);
 assert.equal(requests.length,0);
 let h=await activate(a,{verify:true}),g=await activate(b,{verify:true});
 const planPicker=h.getByRole('combobox',{name:'Workout plan',exact:true});
 assert.equal(await planPicker.getAttribute('data-app-select-native'),'1');
 assert.equal(await planPicker.evaluate(n=>n.closest('.app-select-wrap')!==null),false);
 await planPicker.selectOption({label:'Fixture Full Body A'});
 lose='invite_workout';await h.getByRole('button',{name:'Send invitation',exact:true}).click();
 await h.getByText('Request not confirmed. Refresh before continuing.',{exact:true}).waitFor();
 const sent=requests.find(x=>x.route==='invite_workout');
 await h.getByRole('button',{name:'Refresh',exact:true}).click();
 await h.getByRole('button',{name:'Retry invitation',exact:true}).waitFor();
 // Browser close/reopen preserves actual IndexedDB intent.
 await a.close();a=await open(contexts[0],0,false);h=await activate(a);
 await h.getByRole('button',{name:'Retry invitation',exact:true}).click();
 await h.getByRole('button',{name:'Preview workout',exact:true}).waitFor();
 assert.deepEqual(requests.filter(x=>x.route==='invite_workout').at(-1),sent);
 assert.equal((await read(a)).activeWorkout,null);
 await g.getByRole('button',{name:'Refresh',exact:true}).click();
 await g.getByRole('button',{name:'Preview workout',exact:true}).click();
 await g.getByText(/Back Squat/).waitFor();
 await g.getByRole('button',{name:'Back to invitations'}).click();
 await g.getByRole('button',{name:'Accept invitation',exact:true}).click();
 await g.getByText('@host_cat · Accepted',{exact:true}).waitFor();
 await h.getByRole('button',{name:'Refresh',exact:true}).click();
 await h.getByRole('button',{name:'Start shared session',exact:true}).click();
 await h.getByRole('button',{name:'Launch my workout',exact:true}).waitFor();
 assert.equal((await read(a)).activeWorkout,null);assert.equal((await read(b)).activeWorkout,null);
 await h.getByRole('button',{name:'Launch my workout',exact:true}).click();
 await h.getByText('Your personal workout is active.',{exact:true}).waitFor();
 await g.getByRole('button',{name:'Refresh',exact:true}).click();
 await g.getByRole('button',{name:'Launch my workout',exact:true}).click();
 await g.getByText('Your personal workout is active.',{exact:true}).waitFor();
 const aw=(await read(a)).activeWorkout,bw=(await read(b)).activeWorkout;
 assert.equal(aw.connectedLocalProof.association.role,'host');assert.equal(bw.connectedLocalProof.association.role,'participant');
 assert.notEqual(aw.connectedLocalProof.association.remoteWorkoutId,bw.connectedLocalProof.association.remoteWorkoutId);
 await h.getByRole('button',{name:'Close',exact:true}).click();await g.getByRole('button',{name:'Close',exact:true}).click();
 await a.locator('#connectedLiveHubEntry').click();await h.getByText('Hosting shared workout',{exact:true}).waitFor();await h.getByText('Partner joined.',{exact:true}).waitFor();
 await b.locator('#connectedLiveHubEntry').click();await g.getByText('Shared workout · Participant',{exact:true}).waitFor();
 assert.equal(await g.getByRole('button',{name:'Allow partner editing',exact:true}).count(),0);
 assert.equal(await g.getByRole('button',{name:'Edit shared workout',exact:true}).count(),0);
 const beforePermissions=requests.filter(x=>x.route==='workout_command').length;
 lose='workout_command';
 await h.getByRole('button',{name:'Allow partner editing',exact:true}).click();
 await h.getByText('Request not confirmed. Refresh before continuing.',{exact:true}).waitFor();
 assert.equal(members[1].role,'editor');
 await h.getByRole('button',{name:'Refresh',exact:true}).click();
 await h.getByRole('button',{name:'Retry permission request',exact:true}).waitFor();
 assert.equal(await h.getByRole('button',{name:'Revoke partner editing',exact:true}).count(),0);
 await g.getByRole('button',{name:'Refresh',exact:true}).click();
 await g.getByText('Shared workout · Editor',{exact:true}).waitFor();
 assert.equal(await g.getByRole('button',{name:'Revoke partner editing',exact:true}).count(),0);
 await h.getByRole('button',{name:'Retry permission request',exact:true}).click();
 await h.getByRole('button',{name:'Revoke partner editing',exact:true}).waitFor();
 const grantCalls=requests.filter(x=>x.route==='workout_command').slice(beforePermissions);
 assert.equal(grantCalls.length,2);assert.deepEqual(grantCalls[0],grantCalls[1]);assert.equal(permissionReceipts.size,1);
 // Both users have completed different personal sets before any edit.
 await h.getByRole('button',{name:'Close',exact:true}).click();await g.getByRole('button',{name:'Close',exact:true}).click();
 for(const [p,weight,reps] of [[a,'65','9'],[b,'45','8']])await p.evaluate(([weight,reps])=>{updateSet(0,0,'weight',weight);commitFirstExerciseWeightAutofill(0,0);updateSet(0,0,'reps',reps);toggleSet(0,0);stopRestTimer();if(!save())throw Error('Local save failed')},[weight,reps]);
 // Settle the real local weight-entry commit (same function as input blur)
 // before capturing the private baseline. Do not suppress the autofill.
 for(const p of [a,b])assert(await p.evaluate(()=>firstExerciseWeightSeedTimers.size===0&&!pendingStateSave));
 const personal=[await read(a),await read(b)],firstSlot=slots[0].slotId;
 for(const [i,weight,reps] of [[0,65,9],[1,45,8]]){
  const ex=personal[i].activeWorkout.exercises[0];
  assert.equal(ex.firstWeightAutofillDone,true);assert.equal(ex.sets[0].weight,weight);assert.equal(ex.sets[0].reps,reps);assert.equal(ex.sets[0].done,true);
  assert(ex.sets.every(set=>set.weight===weight));
 }
 const assertPrivate=async()=>{
  for(const [i,p] of [a,b].entries()){
   const current=await read(p),prior=personal[i],old=prior.activeWorkout.exercises[0];
   const kept=current.activeWorkout.exercises.find(x=>x.connectedOccurrence.id===old.connectedOccurrence.id);
   assert(kept);assert.deepEqual(kept.sets[0],old.sets[0]);assert.deepEqual(current.routines,prior.routines);assert.deepEqual(current.programs,prior.programs);assert.deepEqual(current.sessions,prior.sessions);
  }
 };
 await a.locator('#connectedLiveHubEntry').click();await b.locator('#connectedLiveHubEntry').click();
 await h.getByRole('button',{name:'Edit shared workout',exact:true}).waitFor();
 await g.getByRole('button',{name:'Edit shared workout',exact:true}).waitFor();
 // Editor submits target change; lost response must recover the same command.
 await g.getByRole('button',{name:'Edit shared workout',exact:true}).click();
 await g.getByRole('spinbutton',{name:'Working sets',exact:true}).fill(String(slots[0].workingSets+1));
 lose='workout_command';await g.getByRole('button',{name:'Send target change',exact:true}).click();
 await g.getByText('Request not confirmed. Refresh before continuing.',{exact:true}).waitFor();
 assert.equal(planEvents.length,1);await assertPrivate();
 assert.deepEqual((await read(a)).activeWorkout.exercises,personal[0].activeWorkout.exercises);
 assert.deepEqual((await read(b)).activeWorkout.exercises,personal[1].activeWorkout.exercises);
 // Destroy the guest document while the accepted edit receipt is lost.
 // Its real IndexedDB command and primary workout must survive core startup.
 const sentBeforeRestart=requests.length;
 await b.close();
 const guestBeforeRestart=await closedStorage(contexts[1]);
 assert.equal(JSON.parse(guestBeforeRestart.receipt).snapshotDigest,digest(guestBeforeRestart.primary));
 b=await open(contexts[1],1,false,{expectedBoot:guestBeforeRestart});
 assert.equal(requests.length,sentBeforeRestart);
 assert.equal(await b.evaluate(()=>sessionTest.preview.app.sessions.available()),false);
 assert.deepEqual((await read(b)).activeWorkout,JSON.parse(guestBeforeRestart.primary).activeWorkout);
 g=await activate(b);await assertPrivate();
 await g.getByRole('button',{name:'Retry shared edit',exact:true}).click();
 await g.getByText('Shared edit confirmed. Review the shared plan before applying it locally.',{exact:true}).waitFor();
 const targetCalls=requests.filter(x=>x.route==='workout_command'&&x.p.p_kind==='change_targets');
 assert.equal(targetCalls.length,2);assert.deepEqual(targetCalls[0],targetCalls[1]);assert.equal(editReceipts.size,1);
 async function reviewBoth(){
  for(const [p,d] of [[a,h],[b,g]]){
   await d.getByRole('button',{name:'Refresh',exact:true}).click();
   await d.getByRole('button',{name:'Review shared plan',exact:true}).click();
   await d.getByRole('button',{name:'Accept shared changes',exact:true}).click();
   await d.getByText('Shared changes applied. Personal progress preserved.',{exact:true}).waitFor();
   const saved=(await read(p)).activeWorkout.connectedLocalProof.association;assert.equal(saved.planRevision,planEvents.length);assert.deepEqual(saved.slots,slots);
  }
  await assertPrivate();
 }
 await reviewBoth();
 assert.equal((await read(a)).activeWorkout.exercises[0].sets.length,personal[0].activeWorkout.exercises[0].sets.length+1);
 assert.equal((await read(b)).activeWorkout.exercises[0].sets.length,personal[1].activeWorkout.exercises[0].sets.length+1);
 // Host reorders two non-first slots; both explicitly apply the same order.
 const moved=slots[1].slotId,following=slots[2].slotId;
 await h.getByRole('button',{name:'Edit shared workout',exact:true}).click();
 await h.getByRole('combobox',{name:'Exercise to edit',exact:true}).selectOption(moved);
 await h.getByRole('button',{name:'Move exercise down',exact:true}).click();
 await h.getByText('Shared edit confirmed. Review the shared plan before applying it locally.',{exact:true}).waitFor();
 assert.equal(slots[1].slotId,following);assert.equal(slots[2].slotId,moved);await reviewBoth();
 // Replacement retains original personal occurrence and creates a new one.
 const last=slots.at(-1),beforeReplace=[await read(a),await read(b)];
 await g.getByRole('button',{name:'Edit shared workout',exact:true}).click();
 await g.getByRole('combobox',{name:'Exercise to edit',exact:true}).selectOption(last.slotId);
 const picker=g.getByRole('combobox',{name:'Replacement exercise',exact:true});
 const replacement=await picker.locator('option').evaluateAll(options=>options[0].value);
 await picker.selectOption(replacement);
 await g.getByRole('button',{name:'Send replacement',exact:true}).click();
 await g.getByText('Shared edit confirmed. Review the shared plan before applying it locally.',{exact:true}).waitFor();
 assert.equal(slots.at(-1).exerciseId,replacement);assert.notEqual(slots.at(-1).slotId,last.slotId);await reviewBoth();
 for(const [i,p] of [a,b].entries()){
  const w=(await read(p)).activeWorkout,old=beforeReplace[i].activeWorkout;
  assert.equal(w.exercises.length,old.exercises.length+1);
  assert(old.exercises.every(e=>w.exercises.some(x=>x.connectedOccurrence.id===e.connectedOccurrence.id)));
 }
 // A draft opened by an editor becomes invalid when the host revokes access.
 await g.getByRole('button',{name:'Edit shared workout',exact:true}).click();
 await g.getByRole('spinbutton',{name:'Working sets',exact:true}).fill(String(slots[0].workingSets+1));
 const sentBeforeRevoke=requests.filter(x=>x.route==='workout_command'&&['change_targets','replace_slot','reorder_slots'].includes(x.p.p_kind)).length;
 await h.getByRole('button',{name:'Revoke partner editing',exact:true}).click();
 await h.getByRole('button',{name:'Allow partner editing',exact:true}).waitFor();
 await g.getByRole('button',{name:'Send target change',exact:true}).click();
 await g.getByText('Request not confirmed. Refresh before continuing.',{exact:true}).waitFor();
 assert.equal(requests.filter(x=>x.route==='workout_command'&&['change_targets','replace_slot','reorder_slots'].includes(x.p.p_kind)).length,sentBeforeRevoke);
 await g.getByRole('button',{name:'Refresh',exact:true}).click();
 await g.getByText('Shared workout · Participant',{exact:true}).waitFor();
 assert.equal(await g.getByRole('button',{name:'Edit shared workout',exact:true}).count(),0);
 assert.equal(permissionReceipts.size,2);assert.equal(editReceipts.size,3);assert.equal(planEvents.length,3);assert.equal(slots[0].slotId,firstSlot);await assertPrivate();
 await h.getByRole('button',{name:'Close',exact:true}).click();await g.getByRole('button',{name:'Close',exact:true}).click();
 const count=requests.length;
 const lineage=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('swolecat-connected-lineage-v1')));
 const roots=[await lineage(a),await lineage(b)];
 // Simulate an abrupt interruption between ordinary-save writes, then
 // close/reopen real Chromium documents using the unchanged storage origin.
 // Host: marker written but primary write not made.
 // Guest: primary write made but receipt finalization not acknowledged.
 for(let i=0;i<2;i++){
  let p=i?b:a;
  let prior=await p.evaluate(()=>JSON.parse(localStorage.getItem('swolecat-connected-workspace-review-v1')));
  await p.evaluate(()=>sessionTest.signOut());
  if(i)await p.evaluate(()=>{updateSet(0,1,'reps','8');toggleSet(0,1);stopRestTimer();if(!save())throw Error('Offline save failed')});
  await p.close();
  const before=await closedStorage(contexts[i],async probe=>{
   const settled=await bootBytes(probe),current=JSON.parse(settled.receipt);
   assert.equal(current.snapshotDigest,digest(settled.primary));
   assert.equal(current.lineageId,prior.lineageId);assert.equal(current.evidenceId,prior.evidenceId);
   let nextDigest;
   if(i)nextDigest=digest(settled.primary);
   else{prior=current;const intended=JSON.parse(settled.primary);intended.activeWorkout.exercises[0].sets[1].reps=11;nextDigest=digest(JSON.stringify(intended))}
   assert.notEqual(nextDigest,prior.snapshotDigest);
   // Inject the exact durable boundary only after graceful app closure,
   // so pagehide cannot consume the marker before the next actual boot.
   await probe.evaluate(marker=>localStorage.setItem('swolecat-connected-workspace-review-v1',JSON.stringify(marker)),{version:2,status:'pending-ordinary-save',prior,nextDigest});
  });
  p=await open(contexts[i],i,false,{expectedBoot:before,signedIn:false});
  if(i){b=p;g=b.locator('#connectedSessionHub')}else{a=p;h=a.locator('#connectedSessionHub')}
  assert.equal(await p.evaluate(()=>sessionTest.preview.app.sessions.available()),false);
  assert.deepEqual(await lineage(p),roots[i]);assert.equal(requests.length,count);
  assert.deepEqual((await read(p)).activeWorkout,JSON.parse(before.primary).activeWorkout);
  // Ordinary offline save must recover the correct digest boundary without
  // replaying any previous private write or shared network command.
  await p.evaluate(committed=>{
   if(!committed){updateSet(0,1,'reps','11');toggleSet(0,1);stopRestTimer()}
   if(!save())throw Error('Offline save failed');
  },!!i);
  const repaired=await p.evaluate(()=>{
   const raw=localStorage.getItem('overload_v3'),receipt=JSON.parse(localStorage.getItem('swolecat-connected-workspace-review-v1'));
   if(receipt.snapshotDigest!==SwoleCatRuntime.getService('cloudSync').connectedDigestSerialized(raw))throw Error('Recovered digest mismatch');
   return receipt;
  });
  assert.equal(repaired.continuity,true);assert.equal(repaired.evidenceId,prior.evidenceId);assert.equal(repaired.lineageId,prior.lineageId);
  const w=(await read(p)).activeWorkout;
  assert.equal(w.exercises[0].sets[1].done,true);assert.equal(w.exercises[0].sets[1].reps,i?8:11);
  await p.evaluate(()=>finalizeWorkout(false));
  // Ordinary workout completion presents a recap. Dismiss it using the
  // real UI, never bypass a failed-save or unexpected core modal.
  await p.locator('#modal.open #modalTitle').waitFor();
  assert.equal(await p.locator('#modal.open #modalTitle').textContent(),'Workout complete');
  await p.locator('#modal.open .sheet-head button.x').click();
  assert.equal(await p.locator('#modal.open').count(),0);
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('swolecat-connected-workspace-review-v1')).continuity),true);
 }
 const ah=(await read(a)).sessions.find(s=>s.id===aw.id),bh=(await read(b)).sessions.find(s=>s.id===bw.id);
 assert(ah?.connectedLocalProof?.finished&&bh?.connectedLocalProof?.finished);assert.equal(ah.exercises[0].sets[0].reps,9);assert.equal(bh.exercises[0].sets[0].reps,8);assert.equal(ah.exercises[0].sets[1].reps,11);assert.equal(bh.exercises[0].sets[1].reps,8);assert.equal(requests.length,count);
 // Restore guarded authority, then drive explicit terminal actions via UI.
 for(const [i,p] of [a,b].entries()){
  await p.evaluate(()=>sessionTest.signIn());
  assert.equal(await p.evaluate(()=>sessionTest.preview.app.sessions.available()),false);
  await activate(p);
  assert.deepEqual(await lineage(p),roots[i]);
 }
 await h.getByRole('button',{name:'Confirm shared completion',exact:true}).click();
 await h.getByRole('button',{name:'Close shared session',exact:true}).click();
 await h.getByText('Your partner is still training. Close the session after they finish.',{exact:true}).waitFor();
 await g.getByRole('button',{name:'Confirm shared completion',exact:true}).click();
 await g.getByText('Your shared completion is confirmed.',{exact:true}).waitFor();
 await h.getByRole('button',{name:'Close shared session',exact:true}).click();
 await h.getByText('Shared session closed.',{exact:true}).waitFor();
 assert.equal(sessionStatus,'closed');
 assert.deepEqual((await read(a)).sessions.find(s=>s.id===aw.id),ah);assert.deepEqual((await read(b)).sessions.find(s=>s.id===bw.id),bh);
 console.log('CONNECTED_GUARDED_TWO_BROWSER_SESSION_PASS');
}finally{for(const c of contexts)await c.close().catch(()=>{});await browser?.close().catch(()=>{});await new Promise(r=>server.close(r))}
