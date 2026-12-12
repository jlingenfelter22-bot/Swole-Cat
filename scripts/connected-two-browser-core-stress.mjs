// Actual bundled core, native browser storage, and real loopback HTTP/DB.
// Launched by the disposable Python server after browser installation.
// Fixture resources are fulfilled from the checkout; RPCs reach PostgreSQL
// through the real HTTP server. Never permits an external network request.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {spawnSync} from 'node:child_process';
let stdin='';for await(const chunk of process.stdin)stdin+=chunk;
const {baseUrl,accounts}=JSON.parse(stdin),origin=new URL(baseUrl).origin;
assert.equal(new URL(baseUrl).hostname,'127.0.0.1');
const root=process.cwd(),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'swole-two-browser-'));
const shell=(await fs.readFile('www/index.html','utf8')).replace('<script src="./app.js"></script>','<script type="module" src="/dev/connected/browser-storage-proof.mjs"></script>');
assert(shell.includes('browser-storage-proof.mjs')&&!shell.includes('<script src="./app.js"></script>'));
const contexts=new Set();
async function open(account,index,generation){
 const ctx=await chromium.launchPersistentContext(path.join(tmp,'profile-'+index),{headless:true,serviceWorkers:'block',args:['--no-sandbox']});contexts.add(ctx);
 await ctx.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname.startsWith('/rpc/'))return route.continue();
  if(url.pathname==='/www/connected-proof.html')return route.fulfill({contentType:'text/html',body:shell});
  if(!/^\/(www\/|src\/connected\/|src\/measurement\/|dev\/connected\/|scripts\/test-runtime-fixture\.js$)/.test(url.pathname))return route.abort();
  const file=path.resolve(root,'.'+url.pathname);
  if(!file.startsWith(root+path.sep))return route.abort();
  const ext=path.extname(file),mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
  try{await route.fulfill({contentType:mime[ext]||'application/octet-stream',body:await fs.readFile(file)})}catch{await route.abort()}
 });
 const p=await ctx.newPage();p.on('dialog',d=>d.accept());
 await p.goto(origin+'/www/connected-proof.html');
 await p.waitForFunction(()=>!!window.browserProof);
 assert.equal(await p.evaluate(t=>browserProof.boot(t),{ownerId:account.ownerId,generation}),'ready');
 await p.evaluate(async ({token,baseUrl})=>{
  const {createIsolatedHttpTransport}=await import('/src/connected/isolated-http-transport.mjs');
  window.net=createIsolatedHttpTransport({baseUrl,getIdentity:proofIdentity,getCredential:async t=>({...t,token})});
 },{token:account.token,baseUrl});
 await p.addScriptTag({url:origin+'/dev/connected/profile-gate-proof.js'});
 await p.addScriptTag({url:origin+'/dev/connected/workout-panel-proof.js'});
 await p.evaluate(async()=>{
  const {createFriendsFlow}=await import('/src/connected/friends-flow.mjs');
  const friendsFlow=createFriendsFlow({getIdentity:proofIdentity,transport:net.friends});
  const {createProfileFlow}=await import('/src/connected/profile-flow.mjs');
  const profileFlow=createProfileFlow({getIdentity:proofIdentity,transport:{...net.profile,async mine(t){
   if(window.profileOffline)throw Error('Injected offline profile read');
   return net.profile.mine(t);
  },async create(t,input){
   const result=await net.profile.create(t,input);
   if(window.loseProfileCreateResponse){window.loseProfileCreateResponse=false;throw Error('Injected lost profile creation response')}
   return result;
  }}});
  window.profileGate=mountConnectedProfileGate({getIdentity:proofIdentity,profileFlow,friendsFlow});
  const {createHostInvitation}=await import('/src/connected/host-invitation.mjs');
  // Only this test wrapper can deliberately discard a committed response.
  const promotion={async promote(t,intent){
   const proof=await net.dropin.promote(t,intent);
   if(window.losePromotionResponse){window.losePromotionResponse=false;throw Error('Injected lost response after commit')}
   return proof;
  }};
  const invitationFlow=createHostInvitation({getIdentity:proofIdentity,getWorkoutId:()=>state.activeWorkout?.id,journal,host,transport:promotion,makeOperationId:()=>crypto.randomUUID()});
  const {createSharedEditDraft}=await import('/src/connected/shared-edit-draft.mjs');
  // Exactly the two exercises in the disposable server catalog. Never
  // advertise unsupported production catalog entries.
  const editCatalog=['lib_0','lib_2'].map(exerciseId=>({exerciseId,measurement:'reps',loadType:'external'}));
  const {createSessionWatch}=await import('/src/connected/session-watch.mjs');
  // Legacy regression scenarios have deliberate stale UI and storage
  // assertions. Enable the watcher explicitly in its dedicated scenario.
  const {createPromotionCancel}=await import('/src/connected/promotion-cancel.mjs');
  const cancelFlow=createPromotionCancel({getIdentity:proofIdentity,journal,core:bridge,transport:{promotionStatus:net.dropin.promotionStatus,async cancelPromotion(t,op){
   const result=await net.dropin.cancelPromotion(t,op);
   if(window.loseCancelResponse){window.loseCancelResponse=false;throw Error('Injected lost cancellation response')}
   return result;
  }}});
  window.promotionCancelFlow=cancelFlow;
  const {createDepartureRecovery}=await import('/src/connected/departure-recovery.mjs');
  const departureFlow=createDepartureRecovery({getIdentity:proofIdentity,journal,core:bridge,transport:{async leave(t,request){
   if(window.departureOffline)throw Error('Injected offline');
   const result=await net.session.leave(t,request);
   if(window.loseDepartureResponse){window.loseDepartureResponse=false;throw Error('Injected lost departure response')}
   return result;
  }}});
  window.departureFlow=departureFlow;
  window.connectedPanel=mountConnectedWorkoutPanel({getIdentity:proofIdentity,core:bridge,transport:net.session,friendsFlow,invitationFlow,dropin:net.dropin,createEditDraft:createSharedEditDraft,editCatalog,createWatch:createSessionWatch,watchIntervalMs:500,autoWatch:false,cancelFlow,departureFlow,profileGate});
 });
 await p.addScriptTag({url:origin+'/dev/connected/incoming-workout-proof.js'});
 await p.evaluate(async()=>{
  const {createGuestInvitation}=await import('/src/connected/guest-invitation.mjs');
  const transport={...net.dropin,structureSnapshot:net.session.structureSnapshot,async join(t,intent){
   const receipt=await net.dropin.join(t,intent);
   if(window.loseJoinResponse){window.loseJoinResponse=false;throw Error('Injected lost join response')}
   return receipt;
  },async cancelJoin(t,request){
   if(window.joinReleaseOffline)throw Error('Injected offline');
   const proof=await net.dropin.cancelJoin(t,request);
   if(window.loseJoinReleaseResponse){window.loseJoinReleaseResponse=false;throw Error('Injected lost release response')}
   return proof;
  }};
  const flow=createGuestInvitation({getIdentity:proofIdentity,hasActiveWorkout:()=>!!state.activeWorkout,journal,guest,transport,makeOperationId:()=>crypto.randomUUID()});
  window.incomingPanel=mountIncomingWorkoutPanel({getIdentity:proofIdentity,flow,profileGate,onSettled:()=>{void window.departureRecoveryPanel?.refresh()}});
 });
 await p.addScriptTag({url:origin+'/dev/connected/finish-panel-proof.js'});
 await p.evaluate(async()=>{
  const {createFinishRecovery}=await import('/src/connected/finish-recovery.mjs');
  const transport={
   async snapshot(t,sid){if(window.finishOffline)throw Error('Injected offline');return net.session.snapshot(t,sid)},
   async command(t,command){
    if(window.finishOffline)throw Error('Injected offline');
    const result=await net.session.command(t,command);
    if(window.loseFinishResponse){window.loseFinishResponse=false;throw Error('Injected lost finish response')}
    if(command.type==='close'&&window.loseCloseResponse){window.loseCloseResponse=false;throw Error('Injected lost close response')}
    return result;
   }
  };
  const flow=createFinishRecovery({getIdentity:proofIdentity,journal,core:bridge,transport,makeOperationId:()=>crypto.randomUUID()});
  const {createSessionClose}=await import('/src/connected/session-close.mjs');
  const closeFlow=createSessionClose({getIdentity:proofIdentity,journal,core:bridge,transport:{...transport,participants:net.session.participants},makeOperationId:()=>crypto.randomUUID()});
  window.finishPanel=mountConnectedFinishPanel({getIdentity:proofIdentity,flow,closeFlow,onSettled:()=>{void window.departureRecoveryPanel?.refresh()}});
 });
 await p.addScriptTag({url:origin+'/dev/connected/promotion-recovery-panel-proof.js'});
 await p.evaluate(()=>{window.promotionRecoveryPanel=mountPromotionRecoveryPanel({getIdentity:proofIdentity,flow:promotionCancelFlow})});
 await p.addScriptTag({url:origin+'/dev/connected/departure-recovery-panel-proof.js'});
 await p.evaluate(()=>{window.departureRecoveryPanel=mountDepartureRecoveryPanel({getIdentity:proofIdentity,flow:departureFlow,onSettled:()=>{void window.finishPanel?.refresh()}})});
 return {ctx,p};
}
const read=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('overload_v3')));
let a,b;
try{
 a=await open(accounts[0],0,'host-first');b=await open(accounts[1],1,'guest-first');
 assert.equal(await a.p.locator('#connectedWorkoutBtn').isVisible(),false);
 // First-use onboarding for an already authenticated owner. Existing
 // local routines and program data remain byte-for-byte unchanged.
 await a.p.evaluate(()=>{const fixture=installRegressionFixturePlan();window.legacyRoutineId=fixture.routines[0].id;window.legacyProgramId=fixture.program.id;if(!save())throw Error('Legacy fixture save failed')});
 // A solo host with no Connected profile must see the same first-use
 // gate, not a friend picker or a server promotion. Cancel preserves
 // the original local workout and journal; this fixture remains active.
 await a.p.evaluate(()=>{
  const r=state.routines.find(x=>x.id===window.legacyRoutineId);
  r.exercises=r.exercises.filter(e=>e.exerciseId==='lib_0');
  save();startRoutineFresh(r.id,window.legacyProgramId);
  save();
 });
 const initialSolo=await read(a.p);
 const hostGatePanel=a.p.locator('#connectedWorkoutDialog'),firstGate=a.p.locator('#connectedProfileGate');
 await a.p.locator('#connectedWorkoutBtn').click();
 await hostGatePanel.getByRole('button',{name:'Set up or check profile'}).click();
 await firstGate.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 await firstGate.getByLabel('Username',{exact:true}).fill('cancelled_host');
 await firstGate.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal((await a.p.evaluate(()=>net.profile.mine(identity()))).profile,null);
 assert.equal((await a.p.evaluate(async()=> (await journal.inspect(identity())).operations.length)),0);
 assert.deepEqual((await read(a.p)).activeWorkout,initialSolo.activeWorkout);
 await a.p.evaluate(()=>go('home'));
 console.log('CONNECTED_TWO_BROWSER_UI_SOLO_HOST_PROFILE_GATE_PASS');
 const legacyRaw=await a.p.evaluate(()=>localStorage.getItem('overload_v3'));
 const setupA=a.p.locator('#connectedProfileGate'),setupB=b.p.locator('#connectedProfileGate');
 assert.equal((await a.p.evaluate(()=>net.profile.mine(identity()))).profile,null);
 await a.p.locator('#connectedFriendsBtn').click();
 await setupA.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 assert.equal(await setupA.getByLabel('Username',{exact:true}).inputValue(),'');
 assert.equal(await setupA.getByLabel('Display name',{exact:true}).count(),0);
 assert.equal(await setupA.getByLabel('Allow others to find me by exact username').isChecked(),false);
 assert.equal(await setupA.getByLabel('Enable Connected (my personal workout history remains private)').isChecked(),false);
 assert.equal(await setupA.getByRole('button',{name:'Find',exact:true}).count(),0);
 await setupA.getByLabel('Username',{exact:true}).fill('cancelled_draft');
 await setupA.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal((await a.p.evaluate(()=>net.profile.mine(identity()))).profile,null);
 assert.equal(await a.p.evaluate(()=>localStorage.getItem('overload_v3')),legacyRaw);
 await a.p.evaluate(()=>{window.profileOffline=true});
 await a.p.locator('#connectedFriendsBtn').click();
 await setupA.getByText('Your profile is not confirmed.',{exact:false}).waitFor();
 assert.equal(await setupA.getByRole('button',{name:'Create Connected profile'}).isVisible(),false);
 await a.p.evaluate(()=>{window.profileOffline=false});
 await setupA.getByRole('button',{name:'Refresh profile'}).click();
 await setupA.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 assert.equal(await setupA.getByLabel('Username',{exact:true}).inputValue(),'');
 await setupA.getByLabel('Username',{exact:true}).fill('@Browser_Fixture_0');
 await setupA.getByLabel('Enable Connected (my personal workout history remains private)').check();
 await setupA.getByRole('button',{name:'Create Connected profile'}).click();
 await setupA.getByText('Connected as @browser_fixture_0',{exact:true}).waitFor();
 await setupA.getByRole('button',{name:'Find',exact:true}).waitFor();
 const firstProfile=(await a.p.evaluate(()=>net.profile.mine(identity()))).profile;
 assert.equal(firstProfile.discoverable,false);assert.equal(Object.hasOwn(firstProfile,'displayName'),false);
 assert.equal(await a.p.evaluate(()=>localStorage.getItem('overload_v3')),legacyRaw);
 await setupA.getByRole('button',{name:'Close',exact:true}).click();
 await a.p.locator('#connectedFriendsBtn').click();
 await setupA.getByRole('button',{name:'Find',exact:true}).waitFor();
 assert.equal(await setupA.getByRole('button',{name:'Create Connected profile'}).isVisible(),false);
 await setupA.getByRole('button',{name:'Close',exact:true}).click();
 // The incoming invitation entry also requires confirmed profile, but
 // accepting setup never creates an auth account or personal workout.
 const guestRaw=await b.p.evaluate(()=>localStorage.getItem('overload_v3'));
 await b.p.locator('#incomingWorkoutBtn').click();
 const gatedIncoming=b.p.locator('#incomingWorkoutDialog');
 await gatedIncoming.getByRole('button',{name:'Set up or check profile'}).click();
 await setupB.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 assert.equal(await setupB.getByLabel('Display name',{exact:true}).count(),0);
 await setupB.getByLabel('Username',{exact:true}).fill('browser_fixture_0');
 await setupB.getByLabel('Enable Connected (my personal workout history remains private)').check();
 await setupB.getByRole('button',{name:'Create Connected profile'}).click();
 await setupB.getByText('That username is already taken.',{exact:false}).waitFor();
 assert.equal((await b.p.evaluate(()=>net.profile.mine(identity()))).profile,null);
 await setupB.getByLabel('Username',{exact:true}).fill('browser_fixture_1');
 await setupB.getByLabel('Allow others to find me by exact username').check();
 await b.p.evaluate(()=>{window.loseProfileCreateResponse=true});
 await setupB.getByRole('button',{name:'Create Connected profile'}).click();
 await setupB.getByText('Your profile is not confirmed.',{exact:false}).waitFor();
 assert.equal(await setupB.getByRole('button',{name:'Create Connected profile'}).isVisible(),false);
 await setupB.getByRole('button',{name:'Refresh profile'}).click();
 await gatedIncoming.getByText('No pending workout invitations.',{exact:true}).waitFor();
 await gatedIncoming.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await b.p.evaluate(()=>localStorage.getItem('overload_v3')),guestRaw);
 const secondProfile=(await b.p.evaluate(()=>net.profile.mine(identity()))).profile;
 assert.equal(secondProfile.handle,'browser_fixture_1');
 assert.equal(secondProfile.discoverable,true);
 // Opted-out account is not a missing profile. Re-enable the same
 // identity privately without changing its name, handle or public ID.
 await a.p.evaluate(async()=>{const t=identity(),p=(await net.profile.mine(t)).profile;await net.profile.participation(t,{expectedRevision:p.revision,enabled:false})});
 await a.p.locator('#connectedFriendsBtn').click();
 await setupA.getByText('Connected is disabled for this account.',{exact:true}).waitFor();
 assert.equal(await setupA.getByRole('button',{name:'Create Connected profile'}).isVisible(),false);
 assert.equal(await setupA.getByRole('button',{name:'Find',exact:true}).count(),0);
 await setupA.getByRole('button',{name:'Enable Connected (private)'}).click();
 await setupA.getByRole('button',{name:'Find',exact:true}).waitFor();
 const reenabled=(await a.p.evaluate(()=>net.profile.mine(identity()))).profile;
 assert.equal(reenabled.publicId,firstProfile.publicId);assert.equal(Object.hasOwn(reenabled,'displayName'),false);assert.equal(reenabled.handle,firstProfile.handle);assert.equal(reenabled.discoverable,false);assert.equal(reenabled.revision,firstProfile.revision+2);
 await setupA.getByRole('button',{name:'Close',exact:true}).click();
 const profiles=[reenabled,secondProfile];
 await a.p.locator('#connectedFriendsBtn').click();
 await setupA.getByLabel('Find by username').fill('browser_fixture_1');
 await setupA.getByRole('button',{name:'Find',exact:true}).click();
 await setupA.getByRole('button',{name:'Add friend',exact:true}).click();
 await setupA.getByText('@browser_fixture_1 · Requested',{exact:true}).waitFor();
 await setupA.getByRole('button',{name:'Close',exact:true}).click();
 await b.p.locator('#connectedFriendsBtn').click();
 await setupB.getByRole('button',{name:'Accept',exact:true}).click();
 await setupB.getByText('@browser_fixture_0 · Friends',{exact:true}).waitFor();
 await setupB.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await a.p.evaluate(()=>localStorage.getItem('overload_v3')),legacyRaw);
 assert.equal(await b.p.evaluate(()=>localStorage.getItem('overload_v3')),guestRaw);
 console.log('CONNECTED_TWO_BROWSER_UI_SINGLE_USERNAME_PASS');
 console.log('CONNECTED_TWO_BROWSER_UI_LEGACY_PROFILE_GATE_PASS');
 // The solo header can read accepted friends, but must not create any
 // remote session or durable promotion operation just by opening it.
 await a.p.evaluate(()=>go('workout'));
 assert.equal((await read(a.p)).activeWorkout.id,initialSolo.activeWorkout.id);
 const soloButton=a.p.locator('#connectedWorkoutBtn'),soloDialog=a.p.locator('#connectedWorkoutDialog');
 await soloButton.click();
 await a.p.waitForFunction(()=>{const n=document.querySelector('#connectedWorkoutDialog [role="status"]');return n&&n.textContent&&!n.textContent.includes('Loading your friends')},{},{timeout:10000});
 assert.match(await soloDialog.locator('[role="status"]').textContent(),/Friends available to invite/);
 assert(await soloDialog.getByText('@browser_fixture_1',{exact:true}).isVisible());
 assert(await soloDialog.getByRole('button',{name:'Invite',exact:true}).isVisible());
 assert.equal(await soloDialog.getByRole('button',{name:'Apply changes'}).isVisible(),false);
 assert.equal(await a.p.evaluate(async()=> (await journal.inspect(identity())).operations.length),0);
 await soloDialog.getByRole('button',{name:'Close',exact:true}).click();
 console.log('CONNECTED_TWO_BROWSER_FRIEND_PICKER_PASS');
 // Log real personal work, then drive the actual header invitation.
 await a.p.evaluate(()=>{
  const w=state.activeWorkout;
  if(w?.exercises.length!==1||w.exercises[0].exerciseId!=='lib_0')throw Error('Missing solo fixture bench');
  updateSet(0,0,'weight','145');updateSet(0,0,'reps','9');toggleSet(0,0);startRestTimer(120);save();
  window.inviteRefs={w,set:w.exercises[0].sets[0],deadline:restDeadlineMs};
  window.losePromotionResponse=true;
 });
 await soloButton.click();
 await soloDialog.getByRole('button',{name:'Invite',exact:true}).click();
 await soloDialog.getByText('Invitation could not be confirmed.',{exact:false}).waitFor();
 const lost=await a.p.evaluate(async()=>{
  const row=(await journal.inspect(identity())).operations;
  return {row,association:state.activeWorkout.connectedLocalProof.association};
 });
 assert.equal(lost.row.length,1);assert.equal(lost.row[0].status,'sending');assert.equal(lost.association,null);
 const pendingInvites=await b.p.evaluate(()=>net.dropin.list(identity()));
 assert.equal(pendingInvites.length,1);assert.equal(pendingInvites[0].joinState,'pending');
 await soloDialog.getByRole('button',{name:'Close',exact:true}).click();
 await soloButton.click();
 await soloDialog.getByRole('button',{name:'Retry invitation',exact:true}).click();
 await soloDialog.getByText('Workout connected.',{exact:false}).waitFor();
 assert(await soloDialog.getByText('@browser_fixture_1 · Invitation pending',{exact:true}).isVisible());
 const promoted=await a.p.evaluate(async()=>{
  const q=window.inviteRefs,w=state.activeWorkout,entry=(await journal.inspect(identity())).operations[0],a=w.connectedLocalProof.association;
  return {proof:{sessionId:a.sessionId,remoteWorkoutId:a.remoteWorkoutId},result:{status:entry.status,workoutId:entry.localWorkoutId},originalId:q.w.id,sameRefs:w===q.w&&w.exercises[0].sets[0]===q.set&&restDeadlineMs===q.deadline,operationId:entry.operationId};
 });
 assert.equal(promoted.operationId,lost.row[0].operationId);
 assert.equal(promoted.proof.sessionId,pendingInvites[0].lobbyId);
 assert.equal((await b.p.evaluate(()=>net.dropin.list(identity()))).length,1);
 await soloDialog.getByRole('button',{name:'Close',exact:true}).click();
 console.log('CONNECTED_TWO_BROWSER_UI_INVITE_RETRY_PASS');
 assert.equal(promoted.result.status,'attached');
 assert.equal(promoted.result.workoutId,promoted.originalId);
 assert.equal(promoted.sameRefs,true);
 const hostBefore=await read(a.p);
 assert.equal(hostBefore.activeWorkout.exercises[0].sets[0].reps,9);
 const sid=promoted.proof.sessionId;
 await b.p.evaluate(async sid=>{
  try{await net.session.snapshot(identity(),sid);throw Error('Pending guest unexpectedly has access')}catch(e){if(e.code!=='42501')throw e}
  window.loseJoinResponse=true;
 },sid);
 const incoming=b.p.locator('#incomingWorkoutDialog');
 await b.p.locator('#incomingWorkoutBtn').click();
 await incoming.getByText('@browser_fixture_0 invited you to a workout.').waitFor();
 await incoming.getByRole('button',{name:'Join workout',exact:true}).click();
 await incoming.getByText('Request could not be confirmed.',{exact:false}).waitFor();
 const uncertain=await b.p.evaluate(async()=>({active:!!state.activeWorkout,entry:(await journal.inspect(identity())).operations[0]}));
 assert.equal(uncertain.active,false);assert.equal(uncertain.entry.status,'sending');
 await incoming.getByRole('button',{name:'Refresh',exact:true}).click();
 await incoming.getByRole('button',{name:'Retry join',exact:true}).click();
 await b.p.waitForFunction(()=>activeViewId()==='workout'&&!!state.activeWorkout&&!document.getElementById('incomingWorkoutDialog').open);
 const joined=await b.p.evaluate(async()=>{
  const e=(await journal.inspect(identity())).operations[0];
  updateSet(0,0,'weight','65');updateSet(0,0,'reps','11');toggleSet(0,0);save();
  return {result:{status:e.status,workoutId:e.localWorkoutId},operationId:e.operationId,remoteWorkoutId:e.receipt.remoteWorkoutId};
 });
 assert.equal(joined.operationId,uncertain.entry.operationId);
 console.log('CONNECTED_TWO_BROWSER_UI_GUEST_JOIN_RETRY_PASS');
 assert.equal(joined.result.status,'attached');
 assert.notEqual(joined.result.workoutId,promoted.originalId);
 assert.notEqual(joined.remoteWorkoutId,promoted.proof.remoteWorkoutId);
 const guestBefore=await read(b.p);
 assert.equal(guestBefore.activeWorkout.exercises[0].sets[0].reps,11);
 assert.deepEqual((await read(a.p)).activeWorkout.exercises[0].sets[0],hostBefore.activeWorkout.exercises[0].sets[0]);
 assert.equal(guestBefore.activeWorkout.connectedLocalProof.association.sessionId,sid);
 await soloButton.click();
 await soloDialog.getByText('@browser_fixture_1 · Joined workout',{exact:true}).waitFor();
 await soloDialog.getByRole('button',{name:'Close',exact:true}).click();
 console.log('CONNECTED_TWO_BROWSER_UI_PARTICIPANT_STATUS_PASS');
 console.log('CONNECTED_TWO_BROWSER_DROPIN_PASS');
 // Restart guest browser using the same on-disk profile. No relaunch of
 // the workout, no new local ID and no duplicate remote membership.
 await b.ctx.close();contexts.delete(b.ctx);
 b=await open(accounts[1],1,'guest-reopen');
 const recovered=await b.p.evaluate(op=>guest.recover(identity(),op),joined.operationId);
 assert.deepEqual(recovered,joined.result);
 assert.equal((await read(b.p)).activeWorkout.exercises[0].sets[0].reps,11);
 const sa=await a.p.evaluate(s=>net.session.snapshot(identity(),s),sid);
 const sb=await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid);
 assert.equal(sa.revision,sb.revision);
 assert.deepEqual(sa.slots,sb.slots);
 assert.equal(sb.viewer.workoutId,joined.remoteWorkoutId);
 // Confirm the server can advance the shared plan before local review.
 const replacement=await a.p.evaluate(async s=>{
  const slot={...s.slots[0],slotId:crypto.randomUUID(),exerciseId:'lib_2'};
  await net.session.command(identity(),{version:1,sessionId:s.sessionId,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'replace_slot',payload:{oldSlotId:s.slots[0].slotId,slot}});
  return slot;
 },sa);
 const fresh=await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid);
 assert.equal(fresh.slots[0].slotId,replacement.slotId);
 assert.equal(fresh.retired[0].slot.slotId,sb.slots[0].slotId);
 assert.equal((await read(b.p)).activeWorkout.exercises[0].exerciseId,'lib_0');
 assert.equal((await read(b.p)).activeWorkout.exercises[0].sets[0].reps,11);
 console.log('CONNECTED_TWO_BROWSER_REMOTE_PLAN_OBSERVED_PASS');
 // Explicit review before any local exercise change.
 await assert.rejects(b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s,'accept'),fresh),/Observe replacement/);
 await assert.rejects(a.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s),fresh),/Foreign or inactive snapshot/);
 const staged=await b.p.evaluate(s=>{
  const w=state.activeWorkout,e=w.exercises[0],set=e.sets[0];
  if(!beginWorkoutSetEdit(0,0))throw Error('Missing completed-set editor');
  workoutSetEditSession.draft.reps=13;
  startRestTimer(120);
  window.reconcileRefs={w,e,set,edit:workoutSetEditSession,deadline:restDeadlineMs,array:w.exercises};
  return bridge.reviewSharedReplacement(identity(),s);
 },fresh);
 assert.equal(staged.status,'review-required');
 assert.equal((await read(b.p)).activeWorkout.exercises.length,1);
 assert.equal((await read(b.p)).activeWorkout.connectedLocalProof.association.pendingReplacement.replacement.slotId,replacement.slotId);
 const rollback=await b.p.evaluate(s=>{
  const storage=SwoleCatRuntime.getService('storage'),original=storage.setItem;
  const before=localStorage.getItem('overload_v3'),q=window.reconcileRefs;
  let message=null;
  storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return original.call(this,k,v)};
  try{bridge.reviewSharedReplacement(identity(),s,'accept')}catch(e){message=e.message}finally{storage.setItem=original}
  return {message,unchanged:localStorage.getItem('overload_v3')===before&&state.activeWorkout===q.w&&q.w.exercises===q.array&&q.array.length===1&&q.e.sets[0]===q.set&&workoutSetEditSession===q.edit&&restDeadlineMs===q.deadline};
 },fresh);
 assert.equal(rollback.message,'Local save failed');
 assert.equal(rollback.unchanged,true);
 console.log('CONNECTED_TWO_BROWSER_REPLACEMENT_ROLLBACK_PASS');
 const applied=await b.p.evaluate(async sid=>{
  const snapshot=await net.session.snapshot(identity(),sid),result=bridge.reviewSharedReplacement(identity(),snapshot,'accept'),q=window.reconcileRefs;
  return {result,refs:state.activeWorkout===q.w&&state.activeWorkout.exercises===q.array&&q.array[0]===q.e&&q.e.sets[0]===q.set&&workoutSetEditSession===q.edit&&q.edit.draft.reps===13&&restDeadlineMs===q.deadline};
 },sid);
 assert.equal(applied.result.status,'applied');assert.equal(applied.refs,true);
 const revised=await read(b.p),assoc=revised.activeWorkout.connectedLocalProof.association;
 assert.equal(revised.activeWorkout.exercises.length,2);
 assert.equal(revised.activeWorkout.exercises[0].sets[0].reps,11);
 assert.equal(revised.activeWorkout.exercises[0].skipped,false);
 assert.equal(revised.activeWorkout.exercises[1].exerciseId,'lib_2');
 assert(revised.activeWorkout.exercises[1].sets.every(s=>!s.done));
 assert.equal(assoc.mapping[0].slotId,replacement.slotId);
 assert.equal(assoc.personalContinuations[0].slotId,sb.slots[0].slotId);
 assert.equal(assoc.pendingReplacement,null);assert.equal(assoc.needsReconcile,false);
 assert.equal((await b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s,'accept'),fresh)).status,'current');
 await assert.rejects(b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s),sb),/Stale snapshot/);
 await b.p.evaluate(()=>cancelWorkoutSetEdit());
 const hostReview=await a.p.evaluate(async sid=>{
  const t=identity(),snapshot=await net.session.snapshot(t,sid);
  const w=state.activeWorkout,set=w.exercises[0].sets[0],deadline=restDeadlineMs;
  const staged=bridge.reviewSharedReplacement(t,snapshot),applied=bridge.reviewSharedReplacement(t,snapshot,'accept');
  return {staged,applied,refs:state.activeWorkout===w&&w.exercises[0].sets[0]===set&&restDeadlineMs===deadline};
 },sid);
 assert.equal(hostReview.staged.status,'review-required');assert.equal(hostReview.applied.status,'applied');assert.equal(hostReview.refs,true);
 assert.deepEqual((await read(a.p)).routines,hostBefore.routines);
 console.log('CONNECTED_TWO_BROWSER_REPLACEMENT_CORE_PASS');
 await b.ctx.close();contexts.delete(b.ctx);
 b=await open(accounts[1],1,'guest-replacement-reopen');
 assert.deepEqual(await b.p.evaluate(op=>guest.recover(identity(),op),joined.operationId),joined.result);
 const persisted=await read(b.p);
 assert.equal(persisted.activeWorkout.exercises.length,2);
 assert.equal(persisted.activeWorkout.exercises[0].sets[0].reps,11);
 assert.equal(persisted.activeWorkout.connectedLocalProof.association.mapping[0].slotId,replacement.slotId);
 console.log('CONNECTED_TWO_BROWSER_REPLACEMENT_REOPEN_PASS');
 // Second revision: one participant has untouched generated work, the
 // other has a personal note and chooses to decline the new substitution.
 await a.p.evaluate(()=>stopRestTimer());
 await b.p.evaluate(()=>{updateNotes(1,'Keep my current movement');if(!save())throw Error('Fixture note save failed')});
 const nextSlot=await a.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid);
  const slot={...s.slots[0],slotId:crypto.randomUUID(),exerciseId:'lib_0'};
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'replace_slot',payload:{oldSlotId:s.slots[0].slotId,slot}});
  return slot;
 },sid);
 const automatic=await a.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),w=state.activeWorkout,first=w.exercises[0],set=first.sets[0],second=w.exercises[1];
  const result=bridge.reviewSharedReplacement(t,s);
  return {result,preserved:w===state.activeWorkout&&first===w.exercises[0]&&set===first.sets[0]&&second!==w.exercises[1]};
 },sid);
 assert.equal(automatic.result.status,'auto-applied');assert.equal(automatic.preserved,true);
 const autoDisk=await read(a.p);
 assert.equal(autoDisk.activeWorkout.exercises.length,2);
 assert.equal(autoDisk.activeWorkout.exercises[1].exerciseId,'lib_0');
 assert.equal(autoDisk.activeWorkout.connectedLocalProof.association.mapping[0].slotId,nextSlot.slotId);
 const declined=await b.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),w=state.activeWorkout,old=w.exercises[1];
  const staged=bridge.reviewSharedReplacement(t,s);
  const decision=bridge.reviewSharedReplacement(t,s,'decline');
  return {staged,decision,preserved:w===state.activeWorkout&&old===w.exercises[1],repeat:bridge.reviewSharedReplacement(t,s)};
 },sid);
 assert.equal(declined.staged.status,'review-required');
 assert.equal(declined.decision.status,'declined');assert.equal(declined.preserved,true);
 assert.equal(declined.repeat.status,'current');
 const declinedDisk=await read(b.p);
 assert.equal(declinedDisk.activeWorkout.exercises.length,2);
 assert.equal(declinedDisk.activeWorkout.exercises[1].notes,'Keep my current movement');
 assert.deepEqual(declinedDisk.activeWorkout.connectedLocalProof.association.mapping,[{slotId:nextSlot.slotId,occurrenceId:null,declined:true}]);
 assert.equal(declinedDisk.activeWorkout.connectedLocalProof.association.personalContinuations.length,2);
 console.log('CONNECTED_TWO_BROWSER_AUTO_REPLACEMENT_DECLINE_PASS');
 // Guest sees one proposal, then misses two further substitutions. A
 // stale proposal cannot authorize the latest replacement. Intermediate
 // retired exercises must never be inserted into the personal workout.
 async function remoteReplace(exerciseId){
  return a.p.evaluate(async ({sid,exerciseId})=>{
   const t=identity(),s=await net.session.snapshot(t,sid);
   const slot={...s.slots[0],slotId:crypto.randomUUID(),exerciseId};
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'replace_slot',payload:{oldSlotId:s.slots[0].slotId,slot}});
   return slot;
  },{sid,exerciseId});
 }
 const intermediate=await remoteReplace('lib_2');
 const firstProposal=await b.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid);
  return {snapshot:s,review:bridge.reviewSharedReplacement(t,s)};
 },sid);
 assert.equal(firstProposal.review.status,'review-required');
 assert.equal(firstProposal.review.replacement.slotId,intermediate.slotId);
 const skipped=await remoteReplace('lib_0');
 const latest=await remoteReplace('lib_2');
 const latestSnapshot=await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid);
 const beforeCatchup=await read(b.p);
 await assert.rejects(b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s,'accept'),latestSnapshot),/Replacement review changed/);
 const badHistory=structuredClone(latestSnapshot);
 badHistory.retired.at(-1).replacedBy=intermediate.slotId;
 await assert.rejects(b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s),badHistory),/replacement chain/);
 assert.deepEqual((await read(b.p)).activeWorkout,beforeCatchup.activeWorkout);
 const refreshed=await b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s),latestSnapshot);
 assert.equal(refreshed.status,'review-required');
 assert.equal(refreshed.replacement.slotId,latest.slotId);
 await assert.rejects(b.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s,'accept'),firstProposal.snapshot),/Stale snapshot/);
 const catchup=await b.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),w=state.activeWorkout,old=[...w.exercises];
  const result=bridge.reviewSharedReplacement(t,s,'accept');
  return {result,preserved:old.every((e,i)=>e===w.exercises[i])};
 },sid);
 assert.equal(catchup.result.status,'applied');assert.equal(catchup.preserved,true);
 const caught=await read(b.p),caughtAssociation=caught.activeWorkout.connectedLocalProof.association;
 assert.equal(caught.activeWorkout.exercises.length,3);
 assert.equal(caught.activeWorkout.exercises[0].sets[0].reps,11);
 assert.equal(caught.activeWorkout.exercises[1].notes,'Keep my current movement');
 assert.equal(caughtAssociation.mapping[0].slotId,latest.slotId);
 assert.equal(caughtAssociation.retired.length,5);
 assert.equal(caughtAssociation.pendingReplacement,null);
 assert(!caughtAssociation.mapping.some(m=>[intermediate.slotId,skipped.slotId].includes(m.slotId)));
 // Host missed the same three revisions but its generated current exercise
 // is untouched. It should replace in place once, not append three times.
 const hostCatchup=await a.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),w=state.activeWorkout,first=w.exercises[0];
  return {result:bridge.reviewSharedReplacement(t,s),preserved:first===w.exercises[0]};
 },sid);
 assert.equal(hostCatchup.result.status,'auto-applied');assert.equal(hostCatchup.preserved,true);
 assert.equal((await read(a.p)).activeWorkout.exercises.length,2);
 console.log('CONNECTED_TWO_BROWSER_MISSED_REPLACEMENT_CHAIN_PASS');



 // Finish through the ordinary engine while offline. The home panel
 // can only reconcile a saved history record, never finish local work.
 const hostId=await a.p.evaluate(()=>{
  window.finishOffline=true;const id=state.activeWorkout.id;
  finalizeWorkout(false);finalizeWorkout(false);closeModal();return id;
 });
 assert.equal(hostId,promoted.originalId);
 assert.equal((await a.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).viewer.status,'active');
 const hostFinish=a.p.locator('#connectedFinishPanel');
 await hostFinish.getByRole('button',{name:'Confirm Connected completion',exact:true}).click();
 await hostFinish.getByText('Connected completion not confirmed.',{exact:false}).waitFor();
 const savedHost=await read(a.p);
 assert.equal(savedHost.activeWorkout,null);
 assert.equal(savedHost.sessions.filter(s=>s.id===hostId).length,1);
 assert.equal((await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[0])).status,'attached');
 // Lose the acknowledgement after the real server commits the finish.
 await a.p.evaluate(()=>{window.finishOffline=false;window.loseFinishResponse=true});
 await hostFinish.getByRole('button',{name:'Retry Connected completion',exact:true}).click();
 await hostFinish.getByText('Connected completion not confirmed.',{exact:false}).waitFor();
 const uncertainFinish=await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[0]);
 assert.equal(uncertainFinish.status,'finishing');
 assert.equal(uncertainFinish.finishCommand.type,'finish_self');
 assert.equal((await a.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).viewer.status,'finished');
 assert.equal((await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).viewer.status,'active');
 // Reopen the real on-disk browser, recover exact command from IndexedDB.
 await a.ctx.close();contexts.delete(a.ctx);
 a=await open(accounts[0],0,'host-finish-reopen');
 const reopenedFinish=a.p.locator('#connectedFinishPanel');
 await reopenedFinish.getByRole('button',{name:'Retry Connected completion',exact:true}).click();
 await reopenedFinish.getByText('Connected completion confirmed.',{exact:false}).waitFor();
 const confirmedFinish=await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[0]);
 assert.equal(confirmedFinish.status,'closed');
 assert.deepEqual(confirmedFinish.finishCommand,uncertainFinish.finishCommand);
 assert.deepEqual((await read(a.p)).sessions.find(s=>s.id===hostId),savedHost.sessions.find(s=>s.id===hostId));
 assert.equal((await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).viewer.status,'active');
 // The host cannot close while the guest is still active.
 await reopenedFinish.getByRole('button',{name:'Check and close shared session',exact:true}).click();
 await reopenedFinish.getByText('Your partner is still training.',{exact:false}).waitFor();
 assert.equal((await a.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).status,'active');
 assert.equal((await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[0])).closeCommand,undefined);
 const guestId=await b.p.evaluate(()=>{
  const id=state.activeWorkout.id;finalizeWorkout(false);finalizeWorkout(false);closeModal();return id;
 });
 assert.equal(guestId,joined.result.workoutId);
 const guestFinish=b.p.locator('#connectedFinishPanel');
 await guestFinish.getByRole('button',{name:'Confirm Connected completion',exact:true}).click();
 await guestFinish.getByText('Connected completion confirmed.',{exact:false}).waitFor();
 assert.equal((await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).viewer.status,'finished');
 assert.equal((await b.p.evaluate(async()=> (await journal.inspect(identity())).operations[0])).status,'closed');
 console.log('CONNECTED_TWO_BROWSER_UI_FINISH_RECOVERY_PASS');
 for(const [x,own,other,reps] of [[a,hostId,guestId,9],[b,guestId,hostId,11]]){
  const disk=await read(x.p),records=disk.sessions.filter(s=>s.id===own);
  assert.equal(records.length,1);assert.equal(disk.sessions.some(s=>s.id===other),false);
  assert.equal(records[0].exercises[0].sets[0].reps,reps);
  assert.equal(disk.activeWorkout,null);
 }
 console.log('CONNECTED_TWO_BROWSER_PRIVATE_HISTORY_PASS');
 // Confirm session closure after both participants finish. Drop the
 // response after commit, then recover from the persistent browser profile.
 await a.p.evaluate(()=>{window.loseCloseResponse=true});
 await reopenedFinish.getByRole('button',{name:'Retry shared session closure',exact:true}).click();
 await reopenedFinish.getByText('Shared session closure not confirmed.',{exact:false}).waitFor();
 const uncertainClose=await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[0]);
 assert.equal(uncertainClose.status,'closed');
 assert.equal(uncertainClose.sessionClosed,undefined);
 assert.equal(uncertainClose.closeCommand.type,'close');
 assert.equal((await b.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).status,'closed');
 await a.ctx.close();contexts.delete(a.ctx);
 a=await open(accounts[0],0,'host-close-reopen');
 const closePanel=a.p.locator('#connectedFinishPanel');
 await closePanel.getByRole('button',{name:'Retry shared session closure',exact:true}).click();
 await closePanel.getByText('Shared session closed.',{exact:false}).waitFor();
 const closedEntry=await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[0]);
 assert.equal(closedEntry.sessionClosed,true);
 assert.deepEqual(closedEntry.closeCommand,uncertainClose.closeCommand);
 console.log('CONNECTED_TWO_BROWSER_UI_SESSION_CLOSE_PASS');
 // Both people join a second session using the same accounts and local
 // histories. No deleting state, friendships, or earlier journal entries.
 {
  const oldHost=await read(a.p),oldGuest=await read(b.p);
  await a.p.evaluate(id=>{
   const completed=state.sessions.find(s=>s.id===id);
   if(!completed)throw Error('Missing completed workout');
   startRoutineFresh(completed.routineId,completed.programId);
  },hostId);
  const panel=a.p.locator('#connectedWorkoutDialog');
  await a.p.locator('#connectedWorkoutBtn').click();
  await panel.getByRole('button',{name:'Invite',exact:true}).click();
  await panel.getByText('Workout connected.',{exact:false}).waitFor();
  const secondSid=await a.p.evaluate(()=>state.activeWorkout.connectedLocalProof.association.sessionId);
  assert.notEqual(secondSid,sid);
  await panel.getByRole('button',{name:'Close',exact:true}).click();
  const incoming=b.p.locator('#incomingWorkoutDialog');
  await b.p.locator('#incomingWorkoutBtn').click();
  await incoming.getByRole('button',{name:'Join workout',exact:true}).click();
  await b.p.waitForFunction(()=>activeViewId()==='workout'&&!!state.activeWorkout&&!document.getElementById('incomingWorkoutDialog').open);
  const secondHost=await read(a.p),secondGuest=await read(b.p);
  assert.notEqual(secondHost.activeWorkout.id,hostId);
  assert.notEqual(secondGuest.activeWorkout.id,guestId);
  assert.equal(secondGuest.activeWorkout.connectedLocalProof.association.sessionId,secondSid);
  assert.deepEqual(secondHost.sessions,oldHost.sessions);
  assert.deepEqual(secondGuest.sessions,oldGuest.sessions);
  for(const x of [a,b]){
   const entries=await x.p.evaluate(async()=> (await journal.inspect(identity())).operations);
   assert.equal(entries.length,2);assert.equal(entries[0].status,'closed');assert.equal(entries[1].status,'attached');
   assert.equal(entries[1].receipt.sessionId,secondSid);
  }
  assert.equal((await a.p.evaluate(s=>net.session.snapshot(identity(),s),sid)).status,'closed');
  console.log('CONNECTED_TWO_BROWSER_UI_REPEAT_SESSION_PASS');
  // Guest leaves the second session; host remains active. Lose committed
  // acknowledgement, finish personally offline, reopen and recover at home.
  const guestDialog=b.p.locator('#connectedWorkoutDialog');
  const guestBaseline=await b.p.evaluate(()=>{
   updateSet(0,0,'weight','85');commitFirstExerciseWeightAutofill(0,0);updateSet(0,0,'reps','8');toggleSet(0,0);updateNotes(0,'Private departure note');save();
   window.departureRefs={w:state.activeWorkout,ex:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs};
   return structuredClone(state.activeWorkout);
  });
  await b.p.locator('#connectedWorkoutBtn').click();
  await guestDialog.getByRole('button',{name:'Leave Connected',exact:true}).click();
  await guestDialog.getByRole('button',{name:'Stay connected',exact:true}).click();
  await guestDialog.getByRole('button',{name:'Leave Connected',exact:true}).click();
  await b.p.evaluate(()=>{window.departureOffline=true});
  await guestDialog.getByRole('button',{name:'Leave and continue solo',exact:true}).click();
  await guestDialog.getByText('Departure not confirmed.',{exact:false}).waitFor();
  assert.equal((await b.p.evaluate(s=>net.session.snapshot(identity(),s),secondSid)).viewer.status,'active');
  assert.equal((await b.p.evaluate(async()=> (await journal.inspect(identity())).operations[1])).departureRequested,true);
  await b.p.evaluate(()=>{window.departureOffline=false;window.loseDepartureResponse=true});
  await guestDialog.getByRole('button',{name:'Retry departure',exact:true}).click();
  await guestDialog.getByText('Departure not confirmed.',{exact:false}).waitFor();
  assert.deepEqual((await read(b.p)).activeWorkout.exercises,guestBaseline.exercises);
  assert.equal(await b.p.evaluate(()=>{const q=window.departureRefs;return state.activeWorkout===q.w&&q.w.exercises[0]===q.ex&&q.ex.sets[0]===q.set&&restDeadlineMs===q.deadline}),true);
  assert.equal((await a.p.evaluate(s=>net.session.snapshot(identity(),s),secondSid)).viewer.status,'active');
  await guestDialog.getByRole('button',{name:'Close',exact:true}).click();
  await b.p.evaluate(()=>{finalizeWorkout(false);closeModal()});
  const savedDeparture=await read(b.p);
  await b.ctx.close();contexts.delete(b.ctx);
  b=await open(accounts[1],1,'guest-departure-reopen');
  const homeDeparture=b.p.locator('#connectedDepartureRecovery');
  await homeDeparture.getByRole('button',{name:'Retry departure',exact:true}).click();
  await homeDeparture.getByText('Previous Connected session left.',{exact:false}).waitFor();
  const departedEntry=await b.p.evaluate(async()=> (await journal.inspect(identity())).operations[1]);
  assert.equal(departedEntry.status,'closed');assert.equal(departedEntry.departureProof.status,'removed');
  const finalGuest=await read(b.p),departedWorkout=savedDeparture.sessions.find(x=>x.id===guestBaseline.id);
  assert.deepEqual(finalGuest.sessions,savedDeparture.sessions.map(x=>x.id===departedWorkout.id?{...x,connectedLocalProof:{...x.connectedLocalProof,association:null}}:x));
  assert.equal(finalGuest.activeWorkout,null);
  assert.deepEqual((await read(a.p)).activeWorkout.exercises,secondHost.activeWorkout.exercises);
  // Revoked access still permits a self-only departure, and the host
  // can continue the same local workout after the shared session ends.
  await a.p.evaluate(peer=>net.friends.block(identity(),peer),profiles[1].publicId);
  const hostBefore=await read(a.p);
  await a.p.locator('#connectedWorkoutBtn').click();
  await panel.getByText('Shared workout access is unavailable.',{exact:false}).waitFor();
  await panel.getByRole('button',{name:'Leave Connected',exact:true}).click();
  await panel.getByRole('button',{name:'Leave and continue solo',exact:true}).click();
  await panel.getByText('Left Connected.',{exact:false}).waitFor();
  const hostAfter=await read(a.p);
  assert.equal(hostAfter.activeWorkout.id,hostBefore.activeWorkout.id);
  assert.deepEqual(hostAfter.activeWorkout.exercises,hostBefore.activeWorkout.exercises);
  assert.deepEqual(hostAfter.sessions,hostBefore.sessions);
  assert.equal(hostAfter.activeWorkout.connectedLocalProof.association,null);
  assert.equal((await a.p.evaluate(async()=> (await journal.inspect(identity())).operations[1])).departureProof.status,'removed');
  console.log('CONNECTED_TWO_BROWSER_UI_DEPARTURE_HOME_RESTART_PASS');
  console.log('CONNECTED_TWO_BROWSER_UI_DEPARTURE_REVOKED_PASS');
 }

 console.log('CONNECTED_TWO_BROWSER_CORE_PASS');
 // Separate two-slot fixture. No changes to either of the prior accounts.
 const h=await open(accounts[2],2,'batch-host'),g=await open(accounts[3],3,'batch-guest');
 const peers=[];
 for(const [i,x] of [h,g].entries()){
  peers.push(await x.p.evaluate(async i=>{
   const t=identity();
   await net.profile.create(t,{handle:'batch_fixture_'+i,optIn:true,discoverable:true});
   return (await net.profile.mine(t)).profile;
  },i));
 }
 const req=await h.p.evaluate(peer=>net.friends.request(identity(),peer),peers[1].publicId);
 await g.p.evaluate(r=>net.friends.respond(identity(),{requestId:r.requestId,revision:r.revision,action:'accept'}),req);
 const batchHost=await h.p.evaluate(async peer=>{
  const fixture=installRegressionFixturePlan(),r=fixture.routines[0];
  r.exercises=r.exercises.filter(e=>e.exerciseId==='lib_0');
  if(r.exercises.length!==1)throw Error('Missing fixture bench');
  r.exercises.push({...structuredClone(r.exercises[0]),exerciseId:'lib_2'});
  save();startRoutineFresh(r.id,fixture.program.id);
  const t=identity(),op=crypto.randomUUID(),entry=await host.prepare(t,op,peer);
  await journal.markSending(t,op);
  const proof=await net.dropin.promote(t,entry.intent);
  const {ownerId,operationId,sessionId,participantId,remoteWorkoutId}=proof;
  await journal.recordReceipt(t,op,{ownerId,operationId,sessionId,participantId,remoteWorkoutId});
  return {proof,result:await host.attach(t,op,proof)};
 },peers[1].publicId);
 assert.equal(batchHost.result.status,'attached');
 const batchSid=batchHost.proof.sessionId;
 // Host changes slot 1 before guest joins. The guest must start with
 // only current active slots and a complete historical baseline.
 const lateBaseline=await h.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),old=s.slots[1],slot={...old,slotId:crypto.randomUUID(),exerciseId:'lib_0'};
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'replace_slot',payload:{oldSlotId:old.slotId,slot}});
  return net.session.snapshot(t,sid);
 },batchSid);
 assert.equal(lateBaseline.planRevision,1);
 const batchGuest=await g.p.evaluate(async sid=>{
  const t=identity(),invite=(await net.dropin.list(t)).find(x=>x.lobbyId===sid),operationId=crypto.randomUUID();
  const intent={kind:'join',operationId,lobbyId:sid,revision:invite.revision};
  await journal.prepare(t,intent);await journal.markSending(t,operationId);
  const r=await net.dropin.join(t,intent);
  await journal.recordReceipt(t,operationId,{ownerId:t.ownerId,operationId,...r});
  const snapshot=await net.session.snapshot(t,sid);
  const malformed=structuredClone(snapshot);malformed.retired=[];
  let denied=false;
  try{bridge.launchGuest(t,{context:t,snapshot:malformed},operationId)}catch(e){denied=/retirement baseline/.test(e.message)}
  if(!denied||state.activeWorkout)throw Error('Invalid late join baseline must fail without local workout');
  const result=await guest.launch(t,operationId,{context:t,snapshot});
  updateSet(0,0,'weight','65');commitFirstExerciseWeightAutofill(0,0);updateSet(0,0,'reps','11');toggleSet(0,0);
  updateNotes(1,'Personal preference');save();
  return {result,operationId};
 },batchSid);
 assert.equal(batchGuest.result.status,'attached');
 const lateDisk=await read(g.p),lateAssociation=lateDisk.activeWorkout.connectedLocalProof.association;
 assert.equal(lateDisk.activeWorkout.exercises.length,2);
 assert.equal(lateAssociation.planRevision,1);
 assert.deepEqual(lateAssociation.retired,lateBaseline.retired);
 assert.equal(Object.keys(lateAssociation.untouchedBaselines).length,2);
 assert.deepEqual(lateAssociation.mapping.map(m=>m.slotId),lateBaseline.slots.map(s=>s.slotId));
 assert.equal(await g.p.evaluate(async sid=>bridge.reviewSharedReplacement(identity(),await net.session.snapshot(identity(),sid)).status,batchSid),'current');
 console.log('CONNECTED_TWO_BROWSER_LATE_JOIN_BASELINE_PASS');
 // First proposal is single-slot. The guest leaves it pending before
 // host modifies another slot, then replaces the first slot again.
 const singlePlan=await h.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),old=s.slots[0],slot={...old,slotId:crypto.randomUUID(),exerciseId:'lib_2'};
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'replace_slot',payload:{oldSlotId:old.slotId,slot}});
  return net.session.snapshot(t,sid);
 },batchSid);
 const singleReview=await g.p.evaluate(async sid=>bridge.reviewSharedReplacement(identity(),await net.session.snapshot(identity(),sid)),batchSid);
 assert.equal(singleReview.status,'review-required');
 const finalPlan=await h.p.evaluate(async sid=>{
  const t=identity();
  for(const [index,exerciseId] of [[1,'lib_2'],[0,'lib_0']]){
   const s=await net.session.snapshot(t,sid),old=s.slots[index],slot={...old,slotId:crypto.randomUUID(),exerciseId};
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'replace_slot',payload:{oldSlotId:old.slotId,slot}});
  }
  return net.session.snapshot(t,sid);
 },batchSid);
 // Cannot accept a new batch without first observing it.
 await assert.rejects(g.p.evaluate(async sid=>bridge.reviewSharedBatch(identity(),await net.session.snapshot(identity(),sid),{planRevision:4,choices:[]}),batchSid),/Observe newer batch/);
 const proposal=await g.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid);
  window.batchRefs={w:state.activeWorkout,exercises:[...state.activeWorkout.exercises],deadline:restDeadlineMs};
  return bridge.reviewSharedBatch(t,s);
 },batchSid);
 assert.equal(proposal.status,'review-required');assert.equal(proposal.items.length,2);
 assert.equal((await read(g.p)).activeWorkout.connectedLocalProof.association.pendingReplacement,null);
 await assert.rejects(g.p.evaluate(s=>bridge.reviewSharedReplacement(identity(),s,'accept'),singlePlan),/Local structure requires review/);
 console.log('CONNECTED_TWO_BROWSER_SINGLE_TO_BATCH_PASS');
 assert.deepEqual(proposal.items.map(x=>x.replacement.slotId),finalPlan.slots.map(x=>x.slotId));
 const decisions={planRevision:proposal.planRevision,choices:proposal.items.map((x,i)=>({retiredSlotId:x.retiredSlotId,replacementSlotId:x.replacement.slotId,decision:i===0?'accept':'decline'}))};
 const invalid=structuredClone(decisions);invalid.choices[1]=invalid.choices[0];
 await assert.rejects(g.p.evaluate(async ({sid,invalid})=>bridge.reviewSharedBatch(identity(),await net.session.snapshot(identity(),sid),invalid),{sid:batchSid,invalid}),/Invalid batch choices/);
 const batchResult=await g.p.evaluate(async ({sid,decisions})=>{
  const t=identity(),snapshot=await net.session.snapshot(t,sid),storage=SwoleCatRuntime.getService('storage'),original=storage.setItem;
  // Flush ordinary delayed local writes before injecting the batch commit
  // failure; a separate scenario tests a failing preflight save.
  if(firstExerciseWeightSeedTimers.size)throw Error('Unexpected weight autofill before batch rollback');
  if(!save()||pendingStateSave)throw Error('Could not establish batch rollback baseline');
  const before=localStorage.getItem('overload_v3'),q=window.batchRefs;
  storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return original.call(this,k,v)};
  let failure;
  try{bridge.reviewSharedBatch(t,snapshot,decisions)}catch(e){failure=e.message}finally{storage.setItem=original}
  const rollback=localStorage.getItem('overload_v3')===before&&q.w.exercises.length===2;
  const result=bridge.reviewSharedBatch(t,snapshot,decisions);
  return {failure,rollback,result,preserved:q.w===state.activeWorkout&&q.exercises.every((e,i)=>q.w.exercises[i]===e)&&q.deadline===restDeadlineMs,
   repeat:bridge.reviewSharedBatch(t,snapshot)};
 },{sid:batchSid,decisions});
 assert.equal(batchResult.failure,'Local save failed');assert.equal(batchResult.rollback,true);assert.equal(batchResult.preserved,true);
 assert.equal(batchResult.result.accepted,1);assert.equal(batchResult.result.declined,1);
 assert.equal(batchResult.repeat.status,'current');
 const batchDisk=await read(g.p),batchAssociation=batchDisk.activeWorkout.connectedLocalProof.association;
 assert.equal(batchDisk.activeWorkout.exercises.length,3);
 assert.equal(batchDisk.activeWorkout.exercises[0].sets[0].reps,11);
 assert.equal(batchDisk.activeWorkout.exercises[1].notes,'Personal preference');
 assert.equal(batchAssociation.mapping[0].slotId,finalPlan.slots[0].slotId);
 assert.deepEqual(batchAssociation.mapping[1],{slotId:finalPlan.slots[1].slotId,occurrenceId:null,declined:true});
 assert.equal(batchAssociation.retired.length,4);
 assert.equal(batchAssociation.pendingBatch,null);
 await g.ctx.close();contexts.delete(g.ctx);
 const reopened=await open(accounts[3],3,'batch-guest-reopen');
 assert.deepEqual(await reopened.p.evaluate(op=>guest.recover(identity(),op),batchGuest.operationId),batchGuest.result);
 assert.deepEqual((await read(reopened.p)).activeWorkout.connectedLocalProof.association,batchAssociation);
 console.log('CONNECTED_TWO_BROWSER_MULTI_LINEAGE_BATCH_PASS');
 // Host accepts both replacements to establish two active mapped slots.
 const hostBatch=await h.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),p=bridge.reviewSharedBatch(t,s);
  return bridge.reviewSharedBatch(t,s,{planRevision:p.planRevision,choices:p.items.map(x=>({retiredSlotId:x.retiredSlotId,replacementSlotId:x.replacement.slotId,decision:'accept'}))});
 },batchSid);
 assert.equal(hostBatch.accepted,2);
 const beforeStructure=await h.p.evaluate(()=>{
  const w=state.activeWorkout;
  updateSet(2,0,'weight','145');updateSet(2,0,'reps','9');toggleSet(2,0);
  updateSet(3,0,'reps','7');updateNotes(3,'Keep this draft');
  setWorkoutFocus(2,0);save();
  return {count:workingSetIndexes(w.exercises[2]).length,otherCount:workingSetIndexes(w.exercises[3]).length};
 });
 assert(beforeStructure.count>=1&&beforeStructure.count<20);
 const proposedStructure=await h.p.evaluate(async ({sid,count})=>{
  const t=identity(),s=await net.session.snapshot(t,sid);
  const command=async(type,payload)=>{
   const snap=await net.session.snapshot(t,sid);
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:snap.revision,type,payload});
  };
  await command('reorder_slots',{slotIds:[s.slots[1].slotId,s.slots[0].slotId]});
  await command('change_targets',{slotId:s.slots[0].slotId,workingSets:count+1,min:6,max:10});
  return net.session.structureSnapshot(t,sid);
 },{sid:batchSid,count:beforeStructure.count});
 await assert.rejects(h.p.evaluate(s=>bridge.reviewSharedStructure(identity(),s,{planRevision:s.snapshot.planRevision,choice:'accept'}),proposedStructure),/Observe exact structure/);
 const stagedStructure=await h.p.evaluate(s=>{
  const w=state.activeWorkout;
  if(!beginWorkoutSetEdit(2,0))throw Error('Missing set editor');
  workoutSetEditSession.draft.reps=13;
  return bridge.reviewSharedStructure(identity(),s);
 },proposedStructure);
 assert.equal(stagedStructure.status,'review-required');
 const accept={planRevision:stagedStructure.planRevision,choice:'accept'};
 const busy=await h.p.evaluate(({s,d})=>bridge.reviewSharedStructure(identity(),s,d),{s:proposedStructure,d:accept});
 assert.equal(busy.status,'controls-busy');
 assert.equal(await h.p.evaluate(()=>workoutSetEditSession.draft.reps),13);
 await h.p.evaluate(()=>{cancelWorkoutSetEdit();setWorkoutFocus(2,0);startRestTimer(120);save()});
 // Let any index-bound deferred input work settle before the safe commit.
 await h.p.waitForFunction(()=>!firstExerciseWeightSeedTimers.size&&!workoutIncomingExerciseCue&&!workoutSetAdvanceCue);

 // Exercise the preflight failure separately. A deferred private edit
 // remains in memory and scheduled for retry; shared order is unchanged.
 const preflight=await h.p.evaluate(({s,d})=>{
  const w=state.activeWorkout,first=w.exercises[2],second=w.exercises[3],set=second.sets[0];
  if(!save())throw Error('Fixture baseline save failed');
  const proof=w.connectedLocalProof;
  const storage=SwoleCatRuntime.getService('storage'),original=storage.setItem,before=localStorage.getItem('overload_v3');
  updateSet(3,0,'reps','7');
  if(!pendingStateSave)throw Error('Expected deferred private save');
  storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return original.call(this,k,v)};
  let failure;
  try{bridge.reviewSharedStructure(identity(),s,d)}catch(e){failure=e.message}finally{storage.setItem=original}
  const preserved=state.activeWorkout===w&&w.exercises[2]===first&&w.exercises[3]===second&&second.sets[0]===set&&set.reps===7&&w.connectedLocalProof===proof&&localStorage.getItem('overload_v3')===before;
  const pending=pendingStateSave;
  if(!save())throw Error('Fixture retry failed');
  return {failure,preserved,pending};
 },{s:proposedStructure,d:accept});
 assert.equal(preflight.failure,'Pending local save failed');assert.equal(preflight.preserved,true);assert.equal(preflight.pending,true);
 console.log('CONNECTED_TWO_BROWSER_STRUCTURE_PREFLIGHT_RETRY_PASS');
 const structureApplied=await h.p.evaluate(({s,d})=>{
  // An ordinary deferred input save can be scheduled after the previous
  // browser turn. Flush it in the same synchronous callback, BEFORE
  // injecting the structural commit failure. Otherwise the injection
  // tests the preflight autosave instead of the mutation rollback.
  if(pendingStateSave&&!save())throw Error('Fixture preflight save failed');
  if(pendingStateSave)throw Error('Fixture has outstanding autosave');
  const w=state.activeWorkout,array=w.exercises,first=array[2],second=array[3],set=first.sets[0],draft=second.sets[0],deadline=restDeadlineMs,config=first.config;
  const storage=SwoleCatRuntime.getService('storage'),original=storage.setItem,before=localStorage.getItem('overload_v3');
  storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return original.call(this,k,v)};
  let failure;
  try{bridge.reviewSharedStructure(identity(),s,d)}catch(e){failure=e.message}finally{storage.setItem=original}
  const rollback=localStorage.getItem('overload_v3')===before&&array[2]===first&&array[3]===second&&first.config===config&&w.focusExerciseIndex===2;
  const result=bridge.reviewSharedStructure(identity(),s,d);
  return {failure,rollback,result,preserved:state.activeWorkout===w&&w.exercises===array&&array[3]===first&&array[2]===second&&first.sets[0]===set&&set.reps===9&&second.sets[0]===draft&&draft.reps===7&&second.notes==='Keep this draft'&&w.focusExerciseIndex===3&&restDeadlineMs===deadline};
 },{s:proposedStructure,d:accept});
 assert.equal(structureApplied.failure,'Local save failed');assert.equal(structureApplied.rollback,true);
 assert.equal(structureApplied.result.status,'applied');assert.equal(structureApplied.result.reordered,true);
 assert.equal(structureApplied.result.addedSets,1);assert.equal(structureApplied.preserved,true);
 const afterStructure=await read(h.p);
 assert.equal(afterStructure.activeWorkout.exercises[3].config.minReps,6);
 assert.equal(afterStructure.activeWorkout.exercises[3].sets.filter(x=>x.type==='working').length,beforeStructure.count+1);
 assert.equal(afterStructure.activeWorkout.exercises[3].sets.at(-1).done,false);
 const reduced=await h.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid);
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'change_targets',payload:{slotId:s.slots[1].slotId,workingSets:1,min:5,max:8}});
  const full=await net.session.structureSnapshot(t,sid),p=bridge.reviewSharedStructure(t,full);
  const w=state.activeWorkout,e=w.exercises[3],sets=e.sets.slice();
  const result=bridge.reviewSharedStructure(t,full,{planRevision:p.planRevision,choice:'accept'});
  return {result,preserved:sets.length===e.sets.length&&sets.every((x,i)=>x===e.sets[i])};
 },batchSid);
 assert.equal(reduced.result.retainedExtraSets,beforeStructure.count);assert.equal(reduced.preserved,true);
 // Guest declines the entire same structural proposal. Personal exercise
 // data and saved routine stay intact; shared revision still advances.
 const beforeDecline=await read(reopened.p);
 const declinedStructure=await reopened.p.evaluate(async sid=>{
  const t=identity(),full=await net.session.structureSnapshot(t,sid),p=bridge.reviewSharedStructure(t,full);
  return bridge.reviewSharedStructure(t,full,{planRevision:p.planRevision,choice:'decline'});
 },batchSid);
 assert.equal(declinedStructure.status,'declined');
 const afterDecline=await read(reopened.p);
 assert.deepEqual(afterDecline.activeWorkout.exercises,beforeDecline.activeWorkout.exercises);
 assert.deepEqual(afterDecline.routines,beforeDecline.routines);
 assert.equal(afterDecline.activeWorkout.connectedLocalProof.association.planRevision,declinedStructure.planRevision);
 console.log('CONNECTED_TWO_BROWSER_LOCAL_STRUCTURE_PASS');
 // Mixed proposal: replacement -> target edit -> reorder -> another
 // replacement -> final target edit; never instantiate the intermediate.
 const mixed=await h.p.evaluate(async sid=>{
  const t=identity(),start=await net.session.snapshot(t,sid);
  const change=async(type,payload)=>{
   const s=await net.session.snapshot(t,sid);
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type,payload});
  };
  const old=start.slots[1],intermediate={...old,slotId:crypto.randomUUID(),exerciseId:'lib_2'};
  await change('replace_slot',{oldSlotId:old.slotId,slot:intermediate});
  await change('change_targets',{slotId:intermediate.slotId,workingSets:2,min:6,max:9});
  await change('reorder_slots',{slotIds:[intermediate.slotId,start.slots[0].slotId]});
  const terminal={...intermediate,slotId:crypto.randomUUID(),exerciseId:'lib_0'};
  await change('replace_slot',{oldSlotId:intermediate.slotId,slot:terminal});
  await change('change_targets',{slotId:terminal.slotId,workingSets:3,min:7,max:11});
  await change('change_targets',{slotId:start.slots[0].slotId,workingSets:4,min:8,max:10});
  return {full:await net.session.structureSnapshot(t,sid),oldId:old.slotId,intermediateId:intermediate.slotId,terminalId:terminal.slotId};
 },batchSid);
 const mixedReview=await h.p.evaluate(s=>bridge.reviewSharedStructure(identity(),s),mixed.full);
 assert.equal(mixedReview.status,'review-required');
 await h.p.waitForFunction(()=>!firstExerciseWeightSeedTimers.size&&!workoutIncomingExerciseCue&&!workoutSetAdvanceCue);
 const mixedResult=await h.p.evaluate(({full})=>{
  if(pendingStateSave&&!save())throw Error('Fixture preflight failed');
  const w=state.activeWorkout,old=[...w.exercises],completed=old[3].sets[0],draft=old[2].sets[0],deadline=restDeadlineMs,focus=old[w.focusExerciseIndex];
  const decision={planRevision:full.snapshot.planRevision,choice:'accept'};
  const storage=SwoleCatRuntime.getService('storage'),original=storage.setItem,before=localStorage.getItem('overload_v3');
  storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic quota failure');return original.call(this,k,v)};
  let failure;
  try{bridge.reviewSharedStructure(identity(),full,decision)}catch(e){failure=e.message}finally{storage.setItem=original}
  const rollback=localStorage.getItem('overload_v3')===before&&old.length===w.exercises.length&&old.every((e,i)=>e===w.exercises[i]);
  const result=bridge.reviewSharedStructure(identity(),full,decision);
  return {failure,rollback,result,preserved:old.every(e=>w.exercises.includes(e))&&old[3].sets[0]===completed&&completed.reps===9&&old[2].sets[0]===draft&&draft.reps===7&&restDeadlineMs===deadline&&w.exercises[w.focusExerciseIndex]===focus};
 },mixed);
 assert.equal(mixedResult.failure,'Local save failed');assert.equal(mixedResult.rollback,true);
 assert.equal(mixedResult.result.status,'applied');assert.equal(mixedResult.result.replacements,1);assert.equal(mixedResult.preserved,true);
 const mixedDisk=await read(h.p),ma=mixedDisk.activeWorkout.connectedLocalProof.association;
 assert.equal(mixedDisk.activeWorkout.exercises.length,5);
 assert.equal(ma.mapping[0].slotId,mixed.terminalId);
 assert(!ma.mapping.some(x=>x.slotId===mixed.intermediateId));
 const terminalExercise=mixedDisk.activeWorkout.exercises.find(e=>e.connectedOccurrence.id===ma.mapping[0].occurrenceId);
 assert.equal(terminalExercise.config.minReps,7);assert.equal(terminalExercise.config.maxReps,11);
 assert.equal(terminalExercise.sets.filter(s=>s.type==='working').length,3);
 assert(ma.personalContinuations.some(x=>x.slotId===mixed.oldId));
 const guestBeforeMixed=await read(reopened.p);
 const guestMixed=await reopened.p.evaluate(async sid=>{
  const t=identity(),full=await net.session.structureSnapshot(t,sid),p=bridge.reviewSharedStructure(t,full);
  return bridge.reviewSharedStructure(t,full,{planRevision:p.planRevision,choice:'decline'});
 },batchSid);
 assert.equal(guestMixed.status,'declined');assert.equal(guestMixed.replacements,1);
 const guestAfterMixed=await read(reopened.p),ga=guestAfterMixed.activeWorkout.connectedLocalProof.association;
 assert.deepEqual(guestAfterMixed.activeWorkout.exercises,guestBeforeMixed.activeWorkout.exercises);
 assert.deepEqual(ga.mapping[0],{slotId:mixed.terminalId,occurrenceId:null,declined:true});
 assert(ga.personalContinuations.some(x=>x.slotId===mixed.oldId));
 console.log('CONNECTED_TWO_BROWSER_UNIFIED_STRUCTURE_PASS');
 // Functional header integration on narrow Android-like viewports.
 await h.p.setViewportSize({width:360,height:800});
 await h.p.evaluate(()=>{go('workout');renderWorkout();updateActiveWorkoutChrome();connectedPanel.syncHeader()});
 const connectedButton=h.p.locator('#connectedWorkoutBtn');
 assert(await connectedButton.isVisible());
 assert.equal(await connectedButton.evaluate(n=>n.previousElementSibling.id==='resumeWorkoutBtn'&&n.nextElementSibling.classList.contains('settings-header-control')),true);
 assert.equal(await h.p.evaluate(()=>{
  const controls=['#resumeWorkoutBtn','#connectedWorkoutBtn','.settings-header-control'].map(sel=>document.querySelector(sel).getBoundingClientRect());
  return controls.every(x=>x.left>=0&&x.right<=innerWidth&&x.width>0)&&controls.every((x,i)=>!i||x.left>=controls[i-1].right);
 }),true);
 const beforePanel=await h.p.evaluate(()=>({id:state.activeWorkout.id,deadline:restDeadlineMs}));
 await connectedButton.click();
 const dialog=h.p.locator('#connectedWorkoutDialog');
 // Wait for a terminal response, then assert actual status rather than
 // hiding transport/authorization errors behind a long selector timeout.
 await h.p.waitForFunction(()=>{const n=document.querySelector('#connectedWorkoutDialog [role="status"]');return n&&n.textContent&&!n.textContent.includes('Refreshing shared workout')},{},{timeout:10000});
 assert.match(await dialog.locator('[role="status"]').textContent(),/Hosting an active shared workout\./);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await dialog.isVisible(),false);
 assert.equal(await h.p.evaluate(()=>document.activeElement.id),'connectedWorkoutBtn');
 // Authorized remote target modification followed by actual button clicks.
 await h.p.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),slot=s.slots[0];
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'change_targets',payload:{slotId:slot.slotId,workingSets:slot.workingSets,min:8,max:12}});
 },batchSid);
 await connectedButton.click();
 await dialog.getByRole('button',{name:'Apply changes'}).waitFor();
 assert.equal(await connectedButton.getAttribute('data-pending'),'true');
 await dialog.getByRole('button',{name:'Apply changes'}).click();
 await dialog.getByText('Shared changes applied.',{exact:false}).waitFor();
 assert.equal(await connectedButton.getAttribute('data-pending'),'false');
 assert.deepEqual(await h.p.evaluate(()=>({id:state.activeWorkout.id,deadline:restDeadlineMs})),beforePanel);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await dialog.isVisible(),false);
 console.log('CONNECTED_TWO_BROWSER_HEADER_PANEL_PASS');
 // Isolate edge scenarios from earlier journals and account relationships.
 for(const ctx of [...contexts]){await ctx.close();contexts.delete(ctx)}
 async function edgePair(index,label){
  const x=await open(accounts[index],index,label+'-host'),y=await open(accounts[index+1],index+1,label+'-guest');
  const peers=[];
  for(const [i,z] of [x,y].entries()){
   peers.push(await z.p.evaluate(async ({label,i})=>{
    const t=identity();
    await net.profile.create(t,{handle:label+'_fixture_'+i,optIn:true,discoverable:true});
    return (await net.profile.mine(t)).profile;
   },{label,i}));
  }
  const request=await x.p.evaluate(peer=>net.friends.request(identity(),peer),peers[1].publicId);
  await y.p.evaluate(r=>net.friends.respond(identity(),{requestId:r.requestId,revision:r.revision,action:'accept'}),request);
  await x.p.evaluate(()=>{
   const fixture=installRegressionFixturePlan(),r=fixture.routines[0];
   r.exercises=r.exercises.filter(e=>e.exerciseId==='lib_0');
   r.exercises.push({...structuredClone(r.exercises[0]),exerciseId:'lib_2'});
   save();startRoutineFresh(r.id,fixture.program.id);
  });
  const panel=x.p.locator('#connectedWorkoutDialog');
  await x.p.locator('#connectedWorkoutBtn').click();
  await panel.getByRole('button',{name:'Invite',exact:true}).click();
  await panel.getByText('Workout connected.',{exact:false}).waitFor();
  await panel.getByRole('button',{name:'Close',exact:true}).click();
  const sid=await x.p.evaluate(()=>state.activeWorkout.connectedLocalProof.association.sessionId);
  return {x,y,sid};
 }
 const declinedPair=await edgePair(4,'decline');
 const dguest=declinedPair.y.p;
 await dguest.evaluate(()=>{
  const fixture=installRegressionFixturePlan(),r=fixture.routines[0];
  r.exercises=r.exercises.filter(e=>e.exerciseId==='lib_0');
  save();startRoutineFresh(r.id,fixture.program.id);
  updateSet(0,0,'weight','75');commitFirstExerciseWeightAutofill(0,0);updateSet(0,0,'reps','8');toggleSet(0,0);save();
  go('home');
 });
 const beforeDeclineWorkout=await read(dguest);
 const declinePanel=dguest.locator('#incomingWorkoutDialog');
 await dguest.locator('#incomingWorkoutBtn').click();
 await declinePanel.getByText('@decline_fixture_0 invited you to a workout.').waitFor();
 assert.equal(await declinePanel.getByRole('button',{name:'Join workout',exact:true}).isDisabled(),true);
 assert(await declinePanel.getByText('Finish or cancel your existing workout before joining.').isVisible());
 assert.equal(await dguest.evaluate(async()=> (await journal.inspect(identity())).operations.length),0);
 await declinePanel.getByRole('button',{name:'Decline',exact:true}).click();
 await declinePanel.getByText('Invitation declined.',{exact:true}).waitFor();
 assert.equal((await dguest.evaluate(()=>net.dropin.list(identity()))).length,0);
 assert.deepEqual((await read(dguest)).activeWorkout,beforeDeclineWorkout.activeWorkout);
 assert.equal(await dguest.evaluate(async()=> (await journal.inspect(identity())).operations.length),0);
 await declinePanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await declinePanel.getByText('No pending workout invitations.',{exact:true}).waitFor();
 console.log('CONNECTED_TWO_BROWSER_UI_DECLINE_ACTIVE_WORKOUT_PASS');
 // Host retains the original active workout and can cancel the declined
 // invitation even though it disappeared from the incoming list.
 {
  const p=declinedPair.x.p,dialog=p.locator('#connectedWorkoutDialog');
  const baseline=await p.evaluate(()=>{
   updateSet(0,0,'weight','95');commitFirstExerciseWeightAutofill(0,0);updateSet(0,0,'reps','9');toggleSet(0,0);updateNotes(0,'Keep this private');save();
   window.cancelRefs={w:state.activeWorkout,ex:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs};
   return structuredClone(state.activeWorkout);
  });
  await p.locator('#connectedWorkoutBtn').click();
  await dialog.getByText('Invitation declined · Your workout stays active',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Cancel invitation',exact:true}).waitFor();
  await p.evaluate(()=>{window.loseCancelResponse=true});
  await dialog.getByRole('button',{name:'Cancel invitation',exact:true}).click();
  await dialog.getByText('Cancellation not confirmed.',{exact:false}).waitFor();
  const pending=await p.evaluate(async()=> (await journal.inspect(identity())).operations[0]);
  assert.equal(pending.cancelRequested,true);
  assert.equal(pending.cancelConfirmed,undefined);
  assert.deepEqual((await read(p)).activeWorkout.connectedLocalProof.association,baseline.connectedLocalProof.association);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await p.locator('#connectedWorkoutBtn').click();
  await dialog.getByRole('button',{name:'Retry cancellation',exact:true}).click();
  await dialog.getByText('Invitation cancelled.',{exact:false}).waitFor();
  const disk=await read(p);
  assert.equal(disk.activeWorkout.id,baseline.id);
  assert.deepEqual(disk.activeWorkout.exercises,baseline.exercises);
  assert.equal(disk.activeWorkout.connectedLocalProof.association,null);
  assert.equal(await p.evaluate(()=>{const q=window.cancelRefs;return state.activeWorkout===q.w&&q.w.exercises[0]===q.ex&&q.ex.sets[0]===q.set&&restDeadlineMs===q.deadline}),true);
  const terminal=await p.evaluate(async()=> (await journal.inspect(identity())).operations[0]);
  assert.equal(terminal.status,'closed');assert.equal(terminal.cancelConfirmed,true);
  await dialog.getByRole('button',{name:'Refresh',exact:true}).click();
  await dialog.getByRole('button',{name:'Invite',exact:true}).click();
  await dialog.getByText('Workout connected.',{exact:false}).waitFor();
  const next=await read(p);
  assert.equal(next.activeWorkout.id,baseline.id);
  assert.deepEqual(next.activeWorkout.exercises,baseline.exercises);
  assert.notEqual(next.activeWorkout.connectedLocalProof.association.sessionId,declinedPair.sid);
  assert.equal((await p.evaluate(async()=> (await journal.inspect(identity())).operations)).length,2);
  console.log('CONNECTED_TWO_BROWSER_UI_CANCEL_REINVITE_PASS');
  // Finish the original local workout while cancellation confirmation
  // is uncertain, restart, and recover from home without reopening it.
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await declinePanel.getByRole('button',{name:'Refresh',exact:true}).click();
  await declinePanel.getByRole('button',{name:'Decline',exact:true}).click();
  await declinePanel.getByText('Invitation declined.',{exact:true}).waitFor();
  await p.locator('#connectedWorkoutBtn').click();
  await dialog.getByText('Invitation declined · Your workout stays active',{exact:true}).waitFor();
  await p.evaluate(()=>{window.loseCancelResponse=true});
  await dialog.getByRole('button',{name:'Cancel invitation',exact:true}).click();
  await dialog.getByText('Cancellation not confirmed.',{exact:false}).waitFor();
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await p.evaluate(()=>{finalizeWorkout(false);closeModal()});
  const finishedBefore=await read(p);
  const oldOperation=await p.evaluate(async()=> (await journal.inspect(identity())).operations[1]);
  assert.equal(oldOperation.cancelRequested,true);assert.equal(oldOperation.cancelConfirmed,undefined);
  assert.equal(finishedBefore.activeWorkout,null);
  assert.equal(finishedBefore.sessions.filter(x=>x.id===baseline.id).length,1);
  await declinedPair.x.ctx.close();contexts.delete(declinedPair.x.ctx);
  const reopenedCancel=await open(accounts[4],4,'cancel-home-reopen');
  const homeRecovery=reopenedCancel.p.locator('#connectedInvitationRecovery');
  await homeRecovery.getByRole('button',{name:'Retry invitation cancellation',exact:true}).click();
  await homeRecovery.getByText('Previous invitation cleared.',{exact:false}).waitFor();
  const finalDisk=await read(reopenedCancel.p),finalEntry=await reopenedCancel.p.evaluate(async()=> (await journal.inspect(identity())).operations[1]);
  assert.equal(finalEntry.operationId,oldOperation.operationId);assert.equal(finalEntry.status,'closed');assert.equal(finalEntry.cancelConfirmed,true);
  assert.equal(finalDisk.activeWorkout,null);
  assert.equal(finalDisk.sessions.length,finishedBefore.sessions.length);
  const oldRecord=finishedBefore.sessions.find(x=>x.id===baseline.id),newRecord=finalDisk.sessions.find(x=>x.id===baseline.id);
  assert.deepEqual(newRecord,{...oldRecord,connectedLocalProof:{...oldRecord.connectedLocalProof,association:null}});
  console.log('CONNECTED_TWO_BROWSER_UI_CANCEL_HOME_RESTART_PASS');
  // Expire a real invitation using a separate disposable DB test driver,
  // never an application RPC. The host and guest retain their own workouts.
  const ep=reopenedCancel.p,expiryDialog=ep.locator('#connectedWorkoutDialog');
  await ep.evaluate(()=>{
   const r=state.routines[0];startRoutineFresh(r.id,state.programs[0].id);
   updateSet(0,0,'reps','10');toggleSet(0,0);updateNotes(0,'Private expiry note');save();
  });
  await ep.locator('#connectedWorkoutBtn').click();
  await expiryDialog.getByRole('button',{name:'Invite',exact:true}).click();
  await expiryDialog.getByText('Workout connected.',{exact:false}).waitFor();
  const expiryBefore=await read(ep),expirySid=expiryBefore.activeWorkout.connectedLocalProof.association.sessionId;
  const expire=spawnSync('python',['scripts/connected-expiry-fixture.py'],{input:JSON.stringify({sessionId:expirySid,ownerId:accounts[4].ownerId}),encoding:'utf8',timeout:10000});
  assert.equal(expire.status,0,expire.stderr||String(expire.error||''));
  await expiryDialog.getByRole('button',{name:'Refresh',exact:true}).click();
  await expiryDialog.getByText('Invitation expired · Your workout stays active',{exact:true}).waitFor();
  assert.deepEqual((await read(ep)).activeWorkout.exercises,expiryBefore.activeWorkout.exercises);
  await declinePanel.getByRole('button',{name:'Refresh',exact:true}).click();
  await declinePanel.getByText('No pending workout invitations.',{exact:true}).waitFor();
  assert.deepEqual((await read(dguest)).activeWorkout.exercises,beforeDeclineWorkout.activeWorkout.exercises);
  await expiryDialog.getByRole('button',{name:'Close',exact:true}).click();
  await ep.evaluate(()=>{finalizeWorkout(false);closeModal()});
  const expiredFinished=await read(ep),expiryEntry=await ep.evaluate(async sid=>(await journal.inspect(identity())).operations.find(x=>x.receipt?.sessionId===sid),expirySid);
  assert.equal(expiryEntry.status,'attached');assert.equal(expiredFinished.activeWorkout,null);
  await homeRecovery.getByRole('button',{name:'Check previous invitation',exact:true}).click();
  await homeRecovery.getByText('Invitation expired.',{exact:false}).waitFor();
  assert.equal((await ep.evaluate(async op=>(await journal.inspect(identity())).operations.find(x=>x.operationId===op),expiryEntry.operationId)).cancelRequested,undefined);
  // A detached button from a prior view cannot send a stale cancellation.
  await ep.evaluate(async()=>{window.oldExpiryAction=[...document.querySelectorAll('#connectedInvitationRecovery button')].find(x=>x.textContent==='Cancel previous invitation');await promotionRecoveryPanel.refresh();window.oldExpiryAction.click()});
  await homeRecovery.getByRole('button',{name:'Check previous invitation',exact:true}).waitFor();
  assert.equal((await ep.evaluate(async op=>(await journal.inspect(identity())).operations.find(x=>x.operationId===op),expiryEntry.operationId)).cancelRequested,undefined);
  await homeRecovery.getByRole('button',{name:'Check previous invitation',exact:true}).click();
  await homeRecovery.getByText('Invitation expired.',{exact:false}).waitFor();
  await homeRecovery.getByRole('button',{name:'Cancel previous invitation',exact:true}).click();
  await homeRecovery.getByText('Previous invitation cleared.',{exact:false}).waitFor();
  const afterExpiry=await read(ep),closedExpiry=await ep.evaluate(async op=>(await journal.inspect(identity())).operations.find(x=>x.operationId===op),expiryEntry.operationId);
  assert.equal(closedExpiry.status,'closed');assert.equal(closedExpiry.cancelConfirmed,true);
  assert.deepEqual(afterExpiry.sessions,expiredFinished.sessions.map(x=>x.id===expiryEntry.localWorkoutId?{...x,connectedLocalProof:{...x.connectedLocalProof,association:null}}:x));
  assert.deepEqual(afterExpiry.routines,expiredFinished.routines);
  assert.equal(afterExpiry.activeWorkout,null);
  console.log('CONNECTED_TWO_BROWSER_UI_EXPIRED_HOME_CHECK_CANCEL_PASS');

 }

 for(const ctx of [...contexts]){await ctx.close();contexts.delete(ctx)}

 const latePair=await edgePair(6,'late');
 const expectedLate=await latePair.x.p.evaluate(async sid=>{
  const t=identity(),start=await net.session.snapshot(t,sid);
  const change=async(type,payload)=>{
   const s=await net.session.snapshot(t,sid);
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type,payload});
  };
  const old=start.slots[0],replacement={...old,slotId:crypto.randomUUID(),exerciseId:'lib_2'};
  await change('replace_slot',{oldSlotId:old.slotId,slot:replacement});
  await change('change_targets',{slotId:replacement.slotId,workingSets:2,min:6,max:9});
  await change('reorder_slots',{slotIds:[start.slots[1].slotId,replacement.slotId]});
  return net.session.structureSnapshot(t,sid);
 },latePair.sid);
 const lp=latePair.y.p,latePanel=lp.locator('#incomingWorkoutDialog');
 const staleCancelPanel=latePair.x.p.locator('#connectedWorkoutDialog');
 await latePair.x.p.locator('#connectedWorkoutBtn').click();
 await staleCancelPanel.getByRole('button',{name:'Cancel invitation',exact:true}).waitFor();
 await lp.locator('#incomingWorkoutBtn').click();
 await latePanel.getByRole('button',{name:'Join workout',exact:true}).click();
 await lp.waitForFunction(()=>activeViewId()==='workout'&&!!state.activeWorkout&&!document.getElementById('incomingWorkoutDialog').open);
 const lateState=await read(lp),lateProof=lateState.activeWorkout.connectedLocalProof.association;
 assert.equal(lateProof.planRevision,3);
 assert.deepEqual(lateProof.slots,expectedLate.snapshot.slots);
 assert.deepEqual(lateProof.retired,expectedLate.snapshot.retired);
 assert.deepEqual(lateProof.planEvents,expectedLate.planEvents);
 assert.equal(lateState.activeWorkout.exercises.length,2);
 assert.deepEqual(lateState.activeWorkout.exercises.map(e=>e.exerciseId),expectedLate.snapshot.slots.map(e=>e.exerciseId));
 assert.equal(lateState.activeWorkout.exercises[1].config.minReps,6);
 assert.equal(lateState.activeWorkout.exercises[1].config.maxReps,9);
 assert.equal(lateState.activeWorkout.exercises[1].sets.filter(s=>s.type==='working').length,2);
 assert.equal(await lp.evaluate(async sid=>bridge.reviewSharedStructure(identity(),await net.session.structureSnapshot(identity(),sid)).status,latePair.sid),'current');
 console.log('CONNECTED_TWO_BROWSER_UI_MIXED_LATE_JOIN_PASS');
 await staleCancelPanel.getByRole('button',{name:'Cancel invitation',exact:true}).click();
 await staleCancelPanel.getByText('Invitation could not be cancelled.',{exact:false}).waitFor();
 assert.equal((await read(latePair.x.p)).activeWorkout.connectedLocalProof.association.sessionId,latePair.sid);
 assert.equal((await latePair.x.p.evaluate(async()=> (await journal.inspect(identity())).operations[0])).cancelRequested,undefined);
 assert.equal((await lp.evaluate(sid=>net.session.snapshot(identity(),sid),latePair.sid)).viewer.status,'active');
 await staleCancelPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await staleCancelPanel.getByText('You · Host',{exact:true}).waitFor();
 assert.equal(await staleCancelPanel.getByRole('button',{name:'Cancel invitation',exact:true}).count(),0);
 await staleCancelPanel.getByRole('button',{name:'Close',exact:true}).click();
 console.log('CONNECTED_TWO_BROWSER_UI_CANCEL_JOIN_RACE_PASS');
 // Host-only editor controls use the actual authorized roster revision.
 const hp=latePair.x.p,hostPanel=hp.locator('#connectedWorkoutDialog'),guestPanel=lp.locator('#connectedWorkoutDialog');
 const grant=hostPanel.getByRole('button',{name:'Allow shared workout editing',exact:true});
 const revoke=hostPanel.getByRole('button',{name:'Revoke shared workout editing',exact:true});
 // Complete the same first-weight autofill that a real weight input blur
 // commits, before taking the private-data baseline. Do not mask differences
 // from the subsequent permission operations by ignoring weight fields.
 await lp.evaluate(()=>{
  updateSet(0,0,'weight','65');commitFirstExerciseWeightAutofill(0,0);
  updateSet(0,0,'reps','11');toggleSet(0,0);
  if(firstExerciseWeightSeedTimers.size)throw Error('Unexpected pending weight autofill');
  if(!save())throw Error('Permission fixture baseline save failed');
 });
 const beforePermissions=await read(lp);
 await hp.locator('#connectedWorkoutBtn').click();
 await grant.waitFor();
 await lp.locator('#connectedWorkoutBtn').click();
 await guestPanel.getByText('You · Participant',{exact:true}).waitFor();
 assert.equal(await guestPanel.getByRole('button',{name:'Allow shared workout editing'}).count(),0);
 await guestPanel.getByRole('button',{name:'Close',exact:true}).click();
 // Make the displayed grant stale. No silent rebase or permission change.
 await hp.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),slot=s.slots[0];
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'change_targets',payload:{slotId:slot.slotId,workingSets:slot.workingSets,min:5,max:10}});
 },latePair.sid);
 await grant.click();
 await hostPanel.getByText('Session changed. Refresh before changing permissions.',{exact:true}).waitFor();
 assert.equal(await lp.evaluate(async sid=>(await net.session.snapshot(identity(),sid)).viewer.role,latePair.sid),'participant');
 await hostPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await grant.click();
 await revoke.waitFor();
 assert.equal(await lp.evaluate(async sid=>(await net.session.snapshot(identity(),sid)).viewer.role,latePair.sid),'editor');
 await lp.locator('#connectedWorkoutBtn').click();
 await guestPanel.getByText('You · Editor',{exact:true}).waitFor();
 assert.equal(await guestPanel.getByRole('button',{name:'Revoke shared workout editing'}).count(),0);
 await guestPanel.getByRole('button',{name:'Close',exact:true}).click();
 // An editor may change shared targets, but cannot change authority.
 const editorChange=await lp.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),slot=s.slots[1];
  try{
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'revoke_editor',payload:{participantId:s.viewer.participantId}});
   throw Error('Editor permission escalation accepted');
  }catch(e){if(e.code!=='42501')throw e}
  return net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'change_targets',payload:{slotId:slot.slotId,workingSets:slot.workingSets,min:7,max:10}});
 },latePair.sid);
 assert.equal(editorChange.resultCode,'accepted');
 await hostPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await revoke.click();
 await grant.waitFor();
 assert.equal(await lp.evaluate(async sid=>(await net.session.snapshot(identity(),sid)).viewer.role,latePair.sid),'participant');
 const denied=await lp.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),slot=s.slots[1];
  try{
   await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'change_targets',payload:{slotId:slot.slotId,workingSets:slot.workingSets,min:8,max:11}});
   return 'unexpected';
  }catch(e){return e.code}
 },latePair.sid);
 assert.equal(denied,'42501');
 const afterPermissions=await read(lp);
 assert.deepEqual(afterPermissions.activeWorkout.exercises,beforePermissions.activeWorkout.exercises);
 assert.deepEqual(afterPermissions.routines,beforePermissions.routines);
 await hostPanel.getByRole('button',{name:'Close',exact:true}).click();
 console.log('CONNECTED_TWO_BROWSER_UI_EDITOR_PERMISSIONS_PASS');
 // Publish all three structural command types via actual UI. The host
 // also reviews their own published changes, rather than mutating local
 // history at the point of publication.
 const hostEditor=hostPanel.locator('#connectedSharedEditor'),guestEditor=guestPanel.locator('#connectedSharedEditor');
 const originalHost=await read(hp),originalGuest=await read(lp);
 await hp.locator('#connectedWorkoutBtn').click();
 await hostEditor.getByRole('heading',{name:'Edit shared workout'}).waitFor();
 const base=await hp.evaluate(sid=>net.session.structureSnapshot(identity(),sid),latePair.sid);
 await hostEditor.getByLabel('Working sets',{exact:true}).fill('4');
 await hostEditor.getByLabel('Minimum reps',{exact:true}).fill('12');
 await hostEditor.getByLabel('Maximum reps',{exact:true}).fill('6');
 await hostEditor.getByRole('button',{name:'Publish targets',exact:true}).click();
 await hostPanel.getByText('Invalid shared edit:',{exact:false}).waitFor();
 assert.equal((await hp.evaluate(sid=>net.session.snapshot(identity(),sid),latePair.sid)).revision,base.snapshot.revision);
 await hostEditor.getByLabel('Minimum reps',{exact:true}).fill('8');
 await hostEditor.getByLabel('Maximum reps',{exact:true}).fill('12');
 await hostEditor.getByRole('button',{name:'Publish targets',exact:true}).click();
 await hostPanel.getByText('Shared change published.',{exact:false}).waitFor();
 const targets=await hp.evaluate(sid=>net.session.structureSnapshot(identity(),sid),latePair.sid);
 assert.equal(targets.snapshot.planRevision,base.snapshot.planRevision+1);
 assert.deepEqual([targets.snapshot.slots[0].workingSets,targets.snapshot.slots[0].min,targets.snapshot.slots[0].max],[4,8,12]);
 await hostEditor.getByRole('button',{name:'Publish move down',exact:true}).click();
 await hostPanel.getByText('Shared change published.',{exact:false}).waitFor();
 const reordered=await hp.evaluate(sid=>net.session.structureSnapshot(identity(),sid),latePair.sid);
 assert.deepEqual(reordered.snapshot.slots.map(x=>x.slotId),targets.snapshot.slots.map(x=>x.slotId).reverse());
 await hostEditor.getByLabel('Replacement exercise',{exact:true}).selectOption('lib_0');
 await hostEditor.getByRole('button',{name:'Publish replacement',exact:true}).click();
 await hostPanel.getByText('Shared change published.',{exact:false}).waitFor();
 const replaced=await hp.evaluate(sid=>net.session.structureSnapshot(identity(),sid),latePair.sid);
 assert.equal(replaced.snapshot.planRevision,base.snapshot.planRevision+3);
 assert.equal(replaced.snapshot.slots[0].exerciseId,'lib_0');
 assert.notEqual(replaced.snapshot.slots[0].slotId,reordered.snapshot.slots[0].slotId);
 assert.deepEqual((await read(hp)).activeWorkout.exercises,originalHost.activeWorkout.exercises);
 assert.deepEqual((await read(lp)).activeWorkout.exercises,originalGuest.activeWorkout.exercises);
 // Participant sees proposed plan but cannot author it.
 await lp.locator('#connectedWorkoutBtn').click();
 await guestPanel.getByRole('button',{name:'Apply changes'}).waitFor();
 assert.equal(await guestEditor.isVisible(),false);
 await guestPanel.getByRole('button',{name:'Close',exact:true}).click();
 // Grant role, author a change from guest UI, and revoke it while
 // their old editor view is open. Server must reject stale authority.
 await grant.click();
 await revoke.waitFor();
 await lp.locator('#connectedWorkoutBtn').click();
 await guestEditor.getByRole('heading',{name:'Edit shared workout'}).waitFor();
 await guestEditor.getByLabel('Minimum reps',{exact:true}).fill('9');
 await guestEditor.getByLabel('Maximum reps',{exact:true}).fill('13');
 await guestEditor.getByRole('button',{name:'Publish targets',exact:true}).click();
 await guestPanel.getByText('Shared change published.',{exact:false}).waitFor();
 const editorPublished=await lp.evaluate(sid=>net.session.structureSnapshot(identity(),sid),latePair.sid);
 assert.equal(editorPublished.snapshot.slots[0].min,9);
 assert.equal(editorPublished.snapshot.planRevision,replaced.snapshot.planRevision+1);
 await hostPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await revoke.click();
 await grant.waitFor();
 await guestEditor.getByLabel('Minimum reps',{exact:true}).fill('10');
 await guestEditor.getByLabel('Maximum reps',{exact:true}).fill('14');
 await guestEditor.getByRole('button',{name:'Publish targets',exact:true}).click();
 await guestPanel.getByText(/Shared plan changed|Shared editing is unavailable/).waitFor();
 assert.equal(await guestEditor.isVisible(),false);
 await guestPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await guestPanel.getByText('You · Participant',{exact:true}).waitFor();
 assert.equal(await guestEditor.isVisible(),false);
 const deniedPlan=await lp.evaluate(sid=>net.session.structureSnapshot(identity(),sid),latePair.sid);
 assert.equal(deniedPlan.snapshot.planRevision,editorPublished.snapshot.planRevision);
 assert.deepEqual(deniedPlan.snapshot.slots,editorPublished.snapshot.slots);
 assert.deepEqual((await read(lp)).activeWorkout.exercises,originalGuest.activeWorkout.exercises);
 assert.deepEqual((await read(hp)).activeWorkout.exercises,originalHost.activeWorkout.exercises);
 assert.deepEqual((await read(lp)).routines,originalGuest.routines);
 assert.deepEqual((await read(hp)).routines,originalHost.routines);
 console.log('CONNECTED_TWO_BROWSER_UI_SHARED_EDIT_AUTHORING_PASS');
 // Automatic read-only indicator, without re-rendering workout input or
 // overwriting the open shared editor's unsaved fields.
 await guestPanel.getByRole('button',{name:'Keep my workout',exact:true}).click();
 await guestPanel.getByText('Your personal workout was kept.',{exact:false}).waitFor();
 await guestPanel.getByRole('button',{name:'Close',exact:true}).click();
 await lp.evaluate(()=>{
  connectedPanel.startLiveUpdates();
  // Capture real active workout identity and a private draft.
  if(!beginWorkoutSetEdit(0,0))throw Error('Missing edit fixture');
  updateSet(0,0,'reps','14');
  window.liveRefs={w:state.activeWorkout,ex:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0],edit:workoutSetEditSession,deadline:restDeadlineMs};
 });
 const guestHeader=lp.locator('#connectedWorkoutBtn');
 await lp.waitForFunction(()=>document.getElementById('connectedWorkoutBtn').dataset.connection==='confirmed');
 assert.equal(await guestHeader.getAttribute('data-pending'),'false');
 assert.equal(await guestHeader.getAttribute('data-peer'),'joined');
 const beforeWatch=await read(lp);
 await hp.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid),slot=s.slots[0];
  return net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'change_targets',payload:{slotId:slot.slotId,workingSets:slot.workingSets,min:10,max:14}});
 },latePair.sid);
 await lp.waitForFunction(()=>document.getElementById('connectedWorkoutBtn').dataset.pending==='true');
 assert.equal(await lp.evaluate(()=>{
  const q=window.liveRefs;
  return state.activeWorkout===q.w&&state.activeWorkout.exercises[0]===q.ex&&q.ex.sets[0]===q.set&&workoutSetEditSession===q.edit&&q.edit.draft.reps===14&&restDeadlineMs===q.deadline;
 }),true);
 assert.deepEqual((await read(lp)).activeWorkout.exercises,beforeWatch.activeWorkout.exercises);
 assert.deepEqual((await read(lp)).activeWorkout.connectedLocalProof,beforeWatch.activeWorkout.connectedLocalProof);
 await lp.evaluate(()=>cancelWorkoutSetEdit());
 await guestHeader.click();
 await guestPanel.getByRole('button',{name:'Keep my workout',exact:true}).waitFor();
 await guestPanel.getByRole('button',{name:'Keep my workout',exact:true}).click();
 await guestPanel.getByText('Your personal workout was kept.',{exact:false}).waitFor();
 assert.equal(await guestHeader.getAttribute('data-pending'),'false');
 await guestPanel.getByRole('button',{name:'Close',exact:true}).click();

 // The watcher may alert about a changed revision while an editor is
 // open, but must not discard or silently rebase their draft.
 await hostPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await grant.click();
 await revoke.waitFor();
 await guestHeader.click();
 await guestEditor.getByRole('heading',{name:'Edit shared workout'}).waitFor();
 await guestEditor.getByLabel('Minimum reps',{exact:true}).fill('11');
 await guestEditor.getByLabel('Maximum reps',{exact:true}).fill('15');
 await hp.evaluate(async sid=>{
  const t=identity(),s=await net.session.snapshot(t,sid);
  await net.session.command(t,{version:1,sessionId:sid,operationId:crypto.randomUUID(),expectedRevision:s.revision,type:'revoke_editor',payload:{participantId:s.roster?.find(x=>x.role==='editor')?.participantId||(await net.session.participants(t,sid)).roster.find(x=>x.role==='editor').participantId}});
 },latePair.sid);
 await guestPanel.locator('#connectedLiveStatus').getByText('Session changed since this view opened.',{exact:false}).waitFor();
 assert.equal(await guestEditor.getByLabel('Minimum reps',{exact:true}).inputValue(),'11');
 assert.equal(await guestEditor.getByLabel('Maximum reps',{exact:true}).inputValue(),'15');
 await guestEditor.getByRole('button',{name:'Publish targets',exact:true}).click();
 await guestPanel.getByText(/Shared plan changed|Shared editing is unavailable/).waitFor();
 await guestPanel.getByRole('button',{name:'Refresh',exact:true}).click();
 await guestPanel.getByText('You · Participant',{exact:true}).waitFor();
 assert.equal(await guestEditor.isVisible(),false);
 await guestPanel.getByRole('button',{name:'Close',exact:true}).click();
 await lp.evaluate(()=>connectedPanel.stopLiveUpdates());
 assert.equal(await guestHeader.getAttribute('data-connection'),'unknown');
 console.log('CONNECTED_TWO_BROWSER_UI_LIVE_WATCH_PASS');
 // Departing host does not finish or alter the guest. Confirm the
 // remaining participant can save and close the orphaned session.
 {
  await hostPanel.getByRole('button',{name:'Close',exact:true}).click();
  const hostBefore=await hp.evaluate(()=>{
   save();window.leaveRefs={w:state.activeWorkout,ex:state.activeWorkout.exercises[0],set:state.activeWorkout.exercises[0].sets[0],deadline:restDeadlineMs};
   return structuredClone(state.activeWorkout);
  });
  const guestBefore=await read(lp);
  await hp.locator('#connectedWorkoutBtn').click();
  await hostPanel.getByRole('button',{name:'Leave Connected',exact:true}).click();
  await hostPanel.getByRole('button',{name:'Leave and continue solo',exact:true}).click();
  await hostPanel.getByText('Left Connected.',{exact:false}).waitFor();
  assert.equal(await hp.evaluate(()=>{const q=window.leaveRefs;return state.activeWorkout===q.w&&q.w.exercises[0]===q.ex&&q.ex.sets[0]===q.set&&restDeadlineMs===q.deadline}),true);
  const hostAfter=await read(hp);
  assert.equal(hostAfter.activeWorkout.id,hostBefore.id);
  assert.deepEqual(hostAfter.activeWorkout.exercises,hostBefore.exercises);
  assert.equal(hostAfter.activeWorkout.connectedLocalProof.association,null);
  assert.deepEqual((await read(lp)).activeWorkout.exercises,guestBefore.activeWorkout.exercises);
  assert.equal((await lp.evaluate(s=>net.session.snapshot(identity(),s),latePair.sid)).viewer.status,'active');
  await lp.evaluate(()=>connectedPanel.startLiveUpdates());
  await lp.waitForFunction(()=>document.getElementById('connectedWorkoutBtn').dataset.peer==='left');
  assert.equal(await guestHeader.getAttribute('data-connection'),'confirmed');
  await guestHeader.click();
  await guestPanel.getByText('You · Participant',{exact:true}).waitFor();
  await guestPanel.getByText('Left shared workout',{exact:false}).waitFor();
  await guestPanel.locator('#connectedLiveStatus').getByText('Partner left the shared workout.',{exact:false}).waitFor();
  assert.deepEqual((await read(lp)).activeWorkout.exercises,guestBefore.activeWorkout.exercises);
  await lp.evaluate(()=>connectedPanel.stopLiveUpdates());
  assert.equal(await guestHeader.getAttribute('data-peer'),'unknown');
  console.log('CONNECTED_TWO_BROWSER_UI_PARTNER_LEFT_PASS');
  assert.equal(await guestEditor.isVisible(),false);
  await guestPanel.getByRole('button',{name:'Close',exact:true}).click();
  await lp.evaluate(()=>{finalizeWorkout(false);closeModal()});
  const finish=lp.locator('#connectedFinishPanel');
  await finish.getByRole('button',{name:'Confirm Connected completion',exact:true}).click();
  await finish.getByText('Connected completion confirmed.',{exact:false}).waitFor();
  assert.equal((await lp.evaluate(s=>net.session.snapshot(identity(),s),latePair.sid)).status,'closed');
  assert.equal((await read(hp)).activeWorkout.id,hostBefore.id);
  console.log('CONNECTED_TWO_BROWSER_UI_HOST_DEPARTURE_PASS');
  // Actual remote join succeeds, but local launch fails. Home recovery
  // must appear without a local save or restart and release only the guest.
  await hostPanel.getByRole('button',{name:'Refresh',exact:true}).click();
  await hostPanel.getByRole('button',{name:'Invite',exact:true}).click();
  await hostPanel.getByText('Workout connected.',{exact:false}).waitFor();
  const newSid=await hp.evaluate(()=>state.activeWorkout.connectedLocalProof.association.sessionId);
  assert.notEqual(newSid,latePair.sid);
  await hostPanel.getByRole('button',{name:'Close',exact:true}).click();
  const prior=await read(lp),hostPrior=await read(hp);
  await lp.evaluate(()=>{
   const storage=SwoleCatRuntime.getService('storage'),original=storage.setItem;
   window.restoreFailedJoinStorage=()=>{storage.setItem=original};
   storage.setItem=function(k,v){if(k==='overload_v3')throw Error('Synthetic local launch failure');return original.call(this,k,v)};
  });
  await lp.locator('#incomingWorkoutBtn').click();
  await latePanel.getByRole('button',{name:'Join workout',exact:true}).click();
  await latePanel.getByText('Request could not be confirmed.',{exact:false}).waitFor();
  await lp.evaluate(()=>window.restoreFailedJoinStorage());
  assert.equal((await read(lp)).activeWorkout,null);
  assert.equal((await lp.evaluate(s=>net.session.snapshot(identity(),s),newSid)).viewer.status,'active');
  const incomplete=await lp.evaluate(async()=> (await journal.inspect(identity())).operations.find(x=>x.status==='committing'));
  assert(incomplete?.receipt);assert.equal(incomplete.localWorkoutId,null);
  await latePanel.getByRole('button',{name:'Close',exact:true}).click();
  const homeRecovery=lp.locator('#connectedDepartureRecovery');
  await homeRecovery.getByRole('button',{name:'Release incomplete Connected session',exact:true}).click();
  await homeRecovery.getByRole('button',{name:'Confirm departure',exact:true}).click();
  await homeRecovery.getByText('Previous Connected session left.',{exact:false}).waitFor();
  const cleared=await lp.evaluate(async op=> (await journal.inspect(identity())).operations.find(x=>x.operationId===op),incomplete.operationId);
  assert.equal(cleared.status,'closed');assert.equal(cleared.departureProof.status,'removed');
  assert.deepEqual((await read(lp)).sessions,prior.sessions);
  assert.equal((await read(lp)).activeWorkout,null);
  assert.deepEqual((await read(hp)).activeWorkout.exercises,hostPrior.activeWorkout.exercises);
  assert.equal((await hp.evaluate(s=>net.session.snapshot(identity(),s),newSid)).viewer.status,'active');
  assert.equal((await hp.evaluate(s=>net.session.participation(identity(),s),newSid)).peerStatus,'left');
  console.log('CONNECTED_TWO_BROWSER_UI_UNATTACHED_RELEASE_PASS');
  // Start a new invitation from the same host workout. Acceptance
  // commits remotely, but the guest never receives its receipt.
  await hp.locator('#connectedWorkoutBtn').click();
  await hostPanel.getByRole('button',{name:'Leave Connected',exact:true}).click();
  await hostPanel.getByRole('button',{name:'Leave and continue solo',exact:true}).click();
  await hostPanel.getByText('Left Connected.',{exact:false}).waitFor();
  await hostPanel.getByRole('button',{name:'Refresh',exact:true}).click();
  await hostPanel.getByRole('button',{name:'Invite',exact:true}).click();
  await hostPanel.getByText('Workout connected.',{exact:false}).waitFor();
  const receiptSid=await hp.evaluate(()=>state.activeWorkout.connectedLocalProof.association.sessionId);
  await hostPanel.getByRole('button',{name:'Close',exact:true}).click();
  const hostReceiptBefore=await read(hp);
  await lp.evaluate(()=>{window.loseJoinResponse=true});
  await lp.locator('#incomingWorkoutBtn').click();
  await latePanel.getByRole('button',{name:'Join workout',exact:true}).click();
  await latePanel.getByText('Request could not be confirmed.',{exact:false}).waitFor();
  const uncertain=await lp.evaluate(async()=> (await journal.inspect(identity())).operations.find(x=>x.status==='sending'));
  assert(uncertain);assert.equal(uncertain.receipt,null);assert.equal(uncertain.intent.lobbyId,receiptSid);
  assert.equal((await lp.evaluate(s=>net.session.snapshot(identity(),s),receiptSid)).viewer.status,'active');
  await latePanel.getByRole('button',{name:'Close',exact:true}).click();
  // A separate solo workout is started while the join is unresolved.
  await lp.evaluate(()=>{
   const fixture=installRegressionFixturePlan(),r=fixture.routines[0];
   r.exercises=r.exercises.filter(e=>e.exerciseId==='lib_0');
   save();startRoutineFresh(r.id,fixture.program.id);
   updateSet(0,0,'weight','75');commitFirstExerciseWeightAutofill(0,0);updateSet(0,0,'reps','9');toggleSet(0,0);updateNotes(0,'Keep solo note');save();go('home');
  });
  // Fixture routines omit archivedAt until ordinary startup normalization.
  // Establish canonical routine shape before taking a cross-restart baseline;
  // keep all subsequent comparisons exact, including routine metadata.
  await lp.evaluate(()=>{for(const r of state.routines)if(!Object.hasOwn(r,'archivedAt'))r.archivedAt=null;if(!save())throw Error('Could not settle routine fixture baseline')});
  const soloBefore=await read(lp);
  await lp.locator('#incomingWorkoutBtn').click();
  assert.equal(await latePanel.getByRole('button',{name:'Retry join',exact:true}).count(),0);
  await latePanel.getByRole('button',{name:'Release unconfirmed join',exact:true}).click();
  await latePanel.getByRole('button',{name:'Back',exact:true}).click();
  await latePanel.getByRole('button',{name:'Release unconfirmed join',exact:true}).click();
  await lp.evaluate(()=>{window.joinReleaseOffline=true});
  await latePanel.getByRole('button',{name:'Confirm release',exact:true}).click();
  await latePanel.getByText('Invitation release not confirmed.',{exact:false}).waitFor();
  assert.equal((await lp.evaluate(s=>net.session.snapshot(identity(),s),receiptSid)).viewer.status,'active');
  await lp.evaluate(()=>{window.joinReleaseOffline=false;window.loseJoinReleaseResponse=true});
  await latePanel.getByRole('button',{name:'Refresh',exact:true}).click();
  await latePanel.getByRole('button',{name:'Retry invitation release',exact:true}).click();
  await latePanel.getByText('Invitation release not confirmed.',{exact:false}).waitFor();
  assert.deepEqual((await read(lp)).activeWorkout.exercises,soloBefore.activeWorkout.exercises);
  assert.deepEqual((await read(hp)).activeWorkout.exercises,hostReceiptBefore.activeWorkout.exercises);
  assert.equal((await hp.evaluate(s=>net.session.snapshot(identity(),s),receiptSid)).viewer.status,'active');
  const pendingRelease=await lp.evaluate(async op=>(await journal.inspect(identity())).operations.find(x=>x.operationId===op),uncertain.operationId);
  assert.equal(pendingRelease.joinCancelRequested,true);
  assert.equal(pendingRelease.joinCancelProof,undefined);
  // Restart the guest's actual persistent browser context, revoke social
  // access, and recover the exact saved release without joining again.
  await latePair.y.ctx.close();contexts.delete(latePair.y.ctx);
  const reopenedRelease=await open(accounts[7],7,'guest-release-reopen');
  const afterOrdinaryRestart=await read(reopenedRelease.p);
  assert.deepEqual(afterOrdinaryRestart.routines,soloBefore.routines);
  assert.deepEqual(afterOrdinaryRestart.sessions,soloBefore.sessions);
  // Host saves and confirms personal completion before graph revocation.
  // Later closure authority can be relinquished from home, without
  // recreating the finished workout or modifying the guest's solo workout.
  await hp.evaluate(()=>{finalizeWorkout(false);closeModal()});
  const hostFinished=await read(hp),hostFinishPanel=hp.locator('#connectedFinishPanel');
  await hostFinishPanel.getByRole('button',{name:'Confirm Connected completion',exact:true}).click();
  await hostFinishPanel.getByText('Connected completion confirmed.',{exact:false}).waitFor();
  const hostSavedEntry=await hp.evaluate(async sid=>(await journal.inspect(identity())).operations.find(x=>x.receipt?.sessionId===sid),receiptSid);
  assert.equal(hostSavedEntry.status,'closed');assert.notEqual(hostSavedEntry.sessionClosed,true);
  const releasePeer=await reopenedRelease.p.evaluate(async()=> (await net.profile.mine(identity())).profile.publicId);
  await hp.evaluate(peer=>net.friends.block(identity(),peer),releasePeer);
  const reopenedPanel=reopenedRelease.p.locator('#incomingWorkoutDialog');
  await reopenedRelease.p.evaluate(()=>go('home'));
  await reopenedRelease.p.locator('#incomingWorkoutBtn').click();
  await reopenedPanel.getByRole('button',{name:'Retry invitation release',exact:true}).click();
  await reopenedPanel.getByText('Invitation released.',{exact:false}).waitFor();
  const releaseEntry=await reopenedRelease.p.evaluate(async op=>(await journal.inspect(identity())).operations.find(x=>x.operationId===op),uncertain.operationId);
  assert.equal(releaseEntry.status,'closed');assert.equal(releaseEntry.joinCancelProof.terminal,true);
  assert.equal(releaseEntry.joinCancelProof.sessionId,receiptSid);
  const soloAfter=await read(reopenedRelease.p);
  assert.equal(soloAfter.activeWorkout.id,soloBefore.activeWorkout.id);
  assert.deepEqual(soloAfter.activeWorkout.exercises,soloBefore.activeWorkout.exercises);
  assert.deepEqual(soloAfter.sessions,soloBefore.sessions);
  assert.deepEqual(soloAfter.routines,afterOrdinaryRestart.routines);
  assert.deepEqual((await read(hp)).sessions,hostFinished.sessions);
  console.log('CONNECTED_TWO_BROWSER_UI_JOIN_RELEASE_RESTART_PASS');
  const finishedHostRecovery=hp.locator('#connectedDepartureRecovery');
  await finishedHostRecovery.getByRole('button',{name:'Release finished host membership',exact:true}).click();
  await finishedHostRecovery.getByRole('button',{name:'Confirm departure',exact:true}).click();
  await finishedHostRecovery.getByText('Previous Connected session left.',{exact:false}).waitFor();
  const hostRecovered=await read(hp),hostRecoveredEntry=await hp.evaluate(async op=>(await journal.inspect(identity())).operations.find(x=>x.operationId===op),hostSavedEntry.operationId);
  assert.equal(hostRecoveredEntry.status,'closed');assert.equal(hostRecoveredEntry.departureProof.status,'finished');assert.equal(hostRecoveredEntry.departureCompleted,true);
  assert.deepEqual(hostRecovered.sessions,hostFinished.sessions.map(x=>x.id===hostSavedEntry.localWorkoutId?{...x,connectedLocalProof:{...x.connectedLocalProof,association:null}}:x));
  assert.equal(hostRecovered.activeWorkout,null);
  assert.deepEqual((await read(reopenedRelease.p)).activeWorkout.exercises,soloBefore.activeWorkout.exercises);
  console.log('CONNECTED_TWO_BROWSER_UI_FINISHED_HOST_REVOKED_RELEASE_PASS');
 }







}finally{
 for(const ctx of contexts)await ctx.close().catch(()=>{});
 await fs.rm(tmp,{recursive:true,force:true});
}
