import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
const root=process.cwd();
const shell=(await fs.readFile('www/index.html','utf8')).replace('<script src="./app.js"></script>','<script type="module" src="/dev/connected/browser-storage-proof.mjs"></script>');
assert(shell.includes('browser-storage-proof.mjs')&&!shell.includes('<script src="./app.js"></script>'));
const server=http.createServer(async(req,res)=>{
 try{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/www/connected-proof.html'){res.setHeader('Content-Type','text/html');res.end(shell);return}
  if(!/^\/(www\/|src\/connected\/|src\/measurement\/|dev\/connected\/|scripts\/test-runtime-fixture\.js$)/.test(pathname))throw Error('Not a fixture resource');
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep))throw Error('Outside fixture');
  const ext=path.extname(file),mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
  res.setHeader('Content-Type',mime[ext]||'application/octet-stream');res.end(await fs.readFile(file));
 }catch{res.statusCode=404;res.end('Not found')}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'swole-browser-proof-'));
let context;
async function open(){
 context=await chromium.launchPersistentContext(profile,{headless:true,serviceWorkers:'block',args:['--no-sandbox']});
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 return page();
}
async function page(){
 const p=await context.newPage();p.on('dialog',d=>d.accept());
 await p.goto(origin+'/www/connected-proof.html');
 await p.waitForFunction(()=>!!window.browserProof);return p;
}
const boot=(p,t)=>p.evaluate(t=>browserProof.boot(t),t);
const read=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('overload_v3')));
const t1={ownerId:'A',generation:'a1'},t2={ownerId:'A',generation:'a2'},t3={ownerId:'A',generation:'a3'};
/* Separate Linux-only failure-injection proof. Own the entire process group,
 * use a fresh disposable profile, and kill it without any browser close or
 * page unload. The application acknowledgement is not a disk-fsync barrier;
 * this gate deliberately checks recovery after a short storage settling
 * window. Immediate power-loss durability remains a separate claim. */
async function abruptProcessProof(){
 assert.equal(process.platform,'linux','Crash proof requires Linux process groups');
 const crashProfile=await fs.mkdtemp(path.join(os.tmpdir(),'swole-abrupt-proof-'));
 let child=null,exited=null,attached=null,reopened=null;
 async function kill(){
  if(!child)return;
  try{process.kill(-child.pid,'SIGKILL')}catch(e){if(e.code!=='ESRCH')throw e}
  const result=await exited;
  child=null;
  assert.equal(result.signal,'SIGKILL','Expected forced termination, not normal exit');
 }
 try{
  child=spawn(chromium.executablePath(),[
   '--headless=new','--no-sandbox','--disable-dev-shm-usage',
   '--disable-background-networking','--disable-extensions','--disable-sync',
   '--no-first-run','--no-default-browser-check','--remote-debugging-port=0',
   '--user-data-dir='+crashProfile,'about:blank'
  ],{detached:true,stdio:'ignore'});
  exited=new Promise((resolve,reject)=>{
   child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));
  });
  // Handle early startup failure without leaving an unhandled rejection.
  exited.catch(()=>{});
  let port;
  for(let n=0;n<200;n++){
   if(child.exitCode!==null||child.signalCode!==null)throw Error('Crash fixture Chromium exited before attachment');
   try{port=Number((await fs.readFile(path.join(crashProfile,'DevToolsActivePort'),'utf8')).split('\n')[0]);if(port>0)break}catch(e){if(e.code!=='ENOENT')throw e}
   await delay(50);
  }
  assert(port>0,'Chromium debugging port unavailable');
  attached=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:10000});
  const c=attached.contexts()[0];
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const p=await c.newPage();
  p.on('dialog',d=>d.accept());
  await p.goto(origin+'/www/connected-proof.html');
  await p.waitForFunction(()=>!!window.browserProof);
  const token={ownerId:'crash-owner',generation:'crash-a'};
  assert.equal(await boot(p,token),'ready');
  const before=await p.evaluate(async()=>{
   installRegressionFixturePlan();
   startRoutineFresh(state.routines[0].id,state.programs[0].id);
   const e=await host.prepare(identity(),'abrupt-host-op','peer-B');
   await journal.markSending(identity(),'abrupt-host-op');
   const receipt={ownerId:'crash-owner',operationId:'abrupt-host-op',sessionId:'abrupt-session',participantId:'abrupt-member',remoteWorkoutId:'abrupt-remote'};
   await journal.recordReceipt(identity(),'abrupt-host-op',receipt);
   updateSet(0,0,'reps','11');toggleSet(0,0);
   try{await hostWithLostConfirmation().attach(identity(),'abrupt-host-op',{...receipt,role:'host',status:'active',revision:0,planRevision:0,slots:e.intent.slots});throw Error('Expected interruption')}
   catch(e){if(!e.message.includes('Interrupted after core commit'))throw e}
   return {id:state.activeWorkout.id,status:(await journal.inspect(identity())).operations[0].status};
  });
  assert.equal(before.status,'committing');
  assert.equal((await read(p)).activeWorkout.connectedLocalProof.association.operationId,'abrupt-host-op');
  // Chromium localStorage writes can be buffered. This is not an immediate
  // crash or power-loss proof; do not silently turn it into a graceful close.
  await delay(8000);
  const disconnected=new Promise(resolve=>attached.once('disconnected',resolve));
  await kill();
  await Promise.race([disconnected,delay(10000).then(()=>{throw Error('No CDP disconnect after forced termination')})]);
  assert.equal(attached.isConnected(),false);
  console.log('CONNECTED_BROWSER_ABRUPT_PROCESS_TERMINATED_PASS');
  reopened=await chromium.launchPersistentContext(crashProfile,{headless:true,executablePath:chromium.executablePath(),serviceWorkers:'block',args:['--no-sandbox']});
  await reopened.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const q=await reopened.newPage();q.on('dialog',d=>d.accept());
  await q.goto(origin+'/www/connected-proof.html');
  await q.waitForFunction(()=>!!window.browserProof);
  assert.equal(await boot(q,{ownerId:'crash-owner',generation:'crash-b'}),'ready');
  assert.deepEqual(await q.evaluate(()=>host.recover(identity(),'abrupt-host-op')),{status:'attached',workoutId:before.id});
  const restored=await read(q);
  assert.equal(restored.activeWorkout.id,before.id);
  assert.equal(restored.activeWorkout.exercises[0].sets[0].reps,11);
  await q.evaluate(()=>{finalizeWorkout(false);finalizeWorkout(false)});
  assert.equal((await read(q)).sessions.filter(s=>s.id===before.id).length,1);
  console.log('CONNECTED_BROWSER_ABRUPT_HOST_RECOVERY_PASS');
 }finally{
  if(child)await kill().catch(()=>{});
  await reopened?.close().catch(()=>{});
  await fs.rm(crashProfile,{recursive:true,force:true});
 }
}

try{
 let p=await open();
 assert.equal(await boot(p,t1),'ready');
 const prepared=await p.evaluate(async()=>{
  installRegressionFixturePlan();
  startRoutineFresh(state.routines[0].id,state.programs[0].id);
  const e=await host.prepare(identity(),'host-op','peer-B');
  await journal.markSending(identity(),'host-op');
  const receipt={ownerId:'A',operationId:'host-op',sessionId:'host-session',participantId:'host-member',remoteWorkoutId:'host-remote'};
  await journal.recordReceipt(identity(),'host-op',receipt);
  return {intent:e.intent,proof:{...receipt,role:'host',status:'active',revision:0,planRevision:0,slots:e.intent.slots}};
 });
 const second=await page();
 assert.equal(await boot(second,t1),'writer-busy');
 assert.equal(await second.evaluate(()=>typeof window.startRoutineFresh),'undefined');
 // Browser-native Web Locks and IDB. No core loaded in the second tab.
 await second.close();
 const interrupted=await p.evaluate(async proof=>{
  updateSet(0,0,'reps','9');toggleSet(0,0);startRestTimer(120);
  const w=state.activeWorkout,set=w.exercises[0].sets[0],deadline=restDeadlineMs;
  try{await hostWithLostConfirmation().attach(identity(),'host-op',proof);throw Error('Expected interruption')}
  catch(e){if(!e.message.includes('Interrupted after core commit'))throw e}
  return {id:w.id,refs:state.activeWorkout===w&&w.exercises[0].sets[0]===set&&restDeadlineMs===deadline,reps:set.reps,status:(await journal.inspect(identity())).operations[0].status};
 },prepared.proof);
 assert.equal(interrupted.id,prepared.intent.workoutId);assert.equal(interrupted.refs,true);assert.equal(interrupted.reps,9);assert.equal(interrupted.status,'committing');
 assert.equal((await read(p)).activeWorkout.connectedLocalProof.association.operationId,'host-op');
 // Restart the complete browser profile after the intentionally interrupted
 // application confirmation. Abrupt renderer/OS crash is a separate gate:
 // Page.crash did not produce a verifiable event on the pinned CI browser.
 console.log('CONNECTED_BROWSER_WRITER_INTERRUPTION_PASS');
 await context.close();context=null;
 p=await open();
 assert.equal(await boot(p,t2),'ready');
 const recovered=await p.evaluate(()=>host.recover(identity(),'host-op'));
 assert.deepEqual(recovered,{status:'attached',workoutId:interrupted.id});
 assert.equal((await read(p)).activeWorkout.exercises[0].sets[0].reps,9);
 console.log('CONNECTED_BROWSER_HOST_REOPEN_PASS');
 // Preserve one completed history record and normal program advance.
 await p.evaluate(()=>{finalizeWorkout(false);finalizeWorkout(false)});
 assert.equal((await read(p)).sessions.filter(s=>s.id===interrupted.id).length,1);
 assert.equal((await p.evaluate(()=>host.recover(identity(),'host-op'))).workoutId,interrupted.id);
 // Explicit synthetic terminal confirmation. No actual remote endpoint.
 await p.evaluate(async()=>{
  await journal.cancel(identity(),'host-op');
  await journal.confirmTerminal(identity(),'host-op',{ownerId:'A',operationId:'host-op',terminal:true});
 });
 // Guest launch uses actual browser persistence and distinct personal ID.
 const guestHandoff=await p.evaluate(async slots=>{
  await journal.prepare(identity(),{kind:'join',operationId:'guest-op',lobbyId:'guest-session',revision:2});
  await journal.markSending(identity(),'guest-op');
  await journal.recordReceipt(identity(),'guest-op',{ownerId:'A',operationId:'guest-op',sessionId:'guest-session',participantId:'guest-member',remoteWorkoutId:'guest-remote'});
  return {context:identity(),snapshot:{sessionId:'guest-session',revision:2,planRevision:0,status:'active',slots,viewer:{ownerId:'A',participantId:'guest-member',workoutId:'guest-remote',role:'participant',status:'active',authorityRevision:2}}};
 },prepared.intent.slots);
 const guestId=await p.evaluate(async h=>{
  try{await guestWithLostConfirmation().launch(identity(),'guest-op',h);throw Error('Expected interruption')}
  catch(e){if(!e.message.includes('Interrupted after core commit'))throw e}
  return state.activeWorkout.id;
 },guestHandoff);
 assert.notEqual(guestId,interrupted.id);
 await p.close();
 // Another account cannot adopt the old primary workspace even after
 // exclusive writer releases. No automatic clearing or account merging.
 const foreign=await page();
 await assert.rejects(boot(foreign,{ownerId:'B',generation:'b1'}),/Foreign local workspace/);
 assert.equal((await read(foreign)).activeWorkout.id,guestId);
 await foreign.close();
 p=await page();assert.equal(await boot(p,t3),'ready');
 assert.deepEqual(await p.evaluate(()=>guest.recover(identity(),'guest-op')),{status:'attached',workoutId:guestId});
 assert.equal((await read(p)).activeWorkout.id,guestId);
 console.log('CONNECTED_BROWSER_WRITER_OWNER_PASS');
 // UI identity switching is simulated separately from the actual core
 // workspace binding. Never rebind the live private workspace to B.
 await p.evaluate(()=>go('home'));
 const beforeGate=await p.evaluate(()=>localStorage.getItem('overload_v3'));
 await p.addScriptTag({url:origin+'/dev/connected/profile-gate-proof.js'});
 await p.evaluate(async()=>{
  const {createProfileFlow}=await import('/src/connected/profile-flow.mjs');
  const {createMockIdentityTransport}=await import('/src/connected/mock-identity-transport.mjs');
  const {createFriendsFlow}=await import('/src/connected/friends-flow.mjs');
  const {createMockFriendsTransport}=await import('/src/connected/mock-friends-transport.mjs');
  let selected={ownerId:'A',generation:'ui-a1'},hold=null;
  const getIdentity=()=>selected&&structuredClone(selected);
  const mock=createMockIdentityTransport({getIdentity,accounts:['A','B']});
  const social=createMockFriendsTransport({getIdentity,accounts:[
   {ownerId:'A',publicId:'fixture-A',handle:'alpha',discoverable:true},
   {ownerId:'B',publicId:'fixture-B',handle:'bravo',discoverable:true}
  ]});
  const calls={create:0,mine:0,find:0};
  const gate=createProfileFlow({getIdentity,transport:{...mock,async mine(t){
   calls.mine++;const result=await mock.mine(t);
   if(hold){const h=hold;hold=null;h.arrived=true;await h.promise}
   return result;
  },async create(t,input){calls.create++;return mock.create(t,input)}}});
  const friends=createFriendsFlow({getIdentity,transport:{...social,async find(t,key){calls.find++;return social.find(t,key)}}});
  window.gateTest={calls,gate:mountConnectedProfileGate({getIdentity,profileFlow:gate,friendsFlow:friends}),
   switch(ownerId,generation){selected=ownerId?{ownerId,generation}:null;this.gate.identityChanged()},
   eligible(owner,enabled){mock.setEligible(owner,enabled)},
   hold(){let release;const promise=new Promise(r=>{release=r});const h={promise,release,arrived:false};hold=h;window.heldProfile=h},
   raw:()=>mock.mine(getIdentity())
  };
 });
 const setup=p.locator('#connectedProfileGate'),friendsButton=p.locator('#connectedFriendsBtn');
 await p.evaluate(()=>gateTest.eligible('A',false));
 await friendsButton.click();
 await setup.getByText('Connected access is unavailable.',{exact:false}).waitFor();
 assert.equal(await setup.getByRole('button',{name:'Create Connected profile'}).isVisible(),false);
 assert.equal(await setup.getByRole('button',{name:'Find',exact:true}).count(),0);
 await p.evaluate(()=>gateTest.eligible('A',true));
 await setup.getByRole('button',{name:'Refresh profile'}).click();
 await setup.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 await setup.getByLabel('Username',{exact:true}).fill('alpha');
 await setup.getByLabel('Enable Connected (my personal workout history remains private)').check();
 await p.evaluate(()=>gateTest.hold());
 await setup.getByRole('button',{name:'Create Connected profile'}).click();
 await p.waitForFunction(()=>heldProfile.arrived);
 // Profile write committed, confirmation read held. Close and reopen.
 await setup.getByRole('button',{name:'Close',exact:true}).click();
 await friendsButton.click();
 await p.evaluate(()=>heldProfile.release());
 await setup.getByText('Connected as @alpha',{exact:true}).waitFor();
 await setup.getByRole('button',{name:'Find',exact:true}).waitFor();
 assert.equal(await p.evaluate(()=>gateTest.calls.create),1);
 // Detached Friends search form must be inert after refresh.
 const beforeRefresh=await p.evaluate(()=>{window.oldSearch=document.getElementById('connectedFriendSearch').form;oldSearch.querySelector('input').value='bravo';return gateTest.calls.mine});
 await setup.getByRole('button',{name:'Refresh profile'}).click();
 // Require a genuinely new read and rendered form, not a pre-existing
 // Find button that was never removed because the refresh was inert.
 await p.waitForFunction(n=>gateTest.calls.mine>n&&!oldSearch.isConnected&&!!document.getElementById('connectedFriendSearch'),beforeRefresh);
 await setup.getByRole('button',{name:'Find',exact:true}).waitFor();
 await p.evaluate(()=>oldSearch.dispatchEvent(new Event('submit',{cancelable:true})));
 assert.equal(await p.evaluate(()=>gateTest.calls.find),0);
 // Begin an A read and switch to B, then back to A before the response.
 await setup.getByRole('button',{name:'Close',exact:true}).click();
 await p.evaluate(()=>gateTest.hold());
 await friendsButton.click();await p.waitForFunction(()=>heldProfile.arrived);
 await p.evaluate(()=>gateTest.switch('B','ui-b1'));
 assert.equal(await setup.isVisible(),false);
 await friendsButton.click();
 await setup.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 assert.equal(await setup.getByLabel('Username',{exact:true}).inputValue(),'');
 await setup.getByLabel('Username',{exact:true}).fill('bravo_draft');
 await p.evaluate(()=>gateTest.switch('A','ui-a2'));
 await friendsButton.click();
 await setup.getByText('Connected as @alpha',{exact:true}).waitFor();
 await p.evaluate(()=>heldProfile.release());
 await setup.getByRole('button',{name:'Find',exact:true}).waitFor();
 assert.equal(await setup.getByLabel('Username',{exact:true}).isVisible(),false);
 await p.evaluate(()=>gateTest.switch(null,null));
 assert.equal(await setup.isVisible(),false);
 await friendsButton.click();
 await setup.getByText('Sign in to your cloud account to use Connected.',{exact:true}).waitFor();
 assert.equal(await setup.getByRole('button',{name:'Find',exact:true}).count(),0);
 await setup.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await p.evaluate(()=>localStorage.getItem('overload_v3')),beforeGate);
 assert.equal(await p.evaluate(()=>identity().ownerId),'A');
 console.log('CONNECTED_BROWSER_PROFILE_GATE_IDENTITY_FENCE_PASS');

 // Actual backup import strips association. Recovery refuses to recreate
 // a missing association. The ordinary personal workout is still there.
 await p.evaluate(()=>{
  const blob=new File([JSON.stringify(createBackupEnvelope(undefined,false))],'fixture.json',{type:'application/json'});
  importBackup(blob);
 });
 await p.waitForFunction(()=>!JSON.parse(localStorage.getItem('overload_v3')).activeWorkout?.connectedLocalProof?.association);
 assert.deepEqual(await p.evaluate(()=>guest.recover(identity(),'guest-op')),{status:'review-required'});
 assert.equal((await read(p)).activeWorkout.id,guestId);
 assert.deepEqual(await p.evaluate(h=>guest.launch(identity(),'guest-op',h),guestHandoff),{status:'review-required'});
 assert.equal((await read(p)).activeWorkout.id,guestId);
 console.log('CONNECTED_BROWSER_IMPORT_RECOVERY_PASS');
 await context.close();context=null;
 await abruptProcessProof();
 console.log('CONNECTED_BROWSER_STORAGE_PASS');
}finally{
 await context?.close().catch(()=>{});
 await new Promise(resolve=>server.close(resolve));
 await fs.rm(profile,{recursive:true,force:true});
}
