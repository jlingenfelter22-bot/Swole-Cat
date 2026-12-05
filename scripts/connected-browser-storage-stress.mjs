import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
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
 // Crash the renderer after durable writes; then close/reopen the entire
 // browser profile. This is not an OS power-loss simulation.
 const cdp=await context.newCDPSession(p);
 const crashed=new Promise(resolve=>p.once('crash',resolve));
 const crashCommand=cdp.send('Page.crash').catch(()=>{});
 await Promise.race([crashed,new Promise((_,reject)=>setTimeout(()=>reject(Error('Renderer did not crash')),10000))]);
 await context.close();await crashCommand;context=null;
 p=await open();
 assert.equal(await boot(p,t2),'ready');
 const recovered=await p.evaluate(()=>host.recover(identity(),'host-op'));
 assert.deepEqual(recovered,{status:'attached',workoutId:interrupted.id});
 assert.equal((await read(p)).activeWorkout.exercises[0].sets[0].reps,9);
 console.log('CONNECTED_BROWSER_HOST_CRASH_REOPEN_PASS');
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
 console.log('CONNECTED_BROWSER_STORAGE_PASS');
}finally{
 await context?.close().catch(()=>{});
 await new Promise(resolve=>server.close(resolve));
 await fs.rm(profile,{recursive:true,force:true});
}
