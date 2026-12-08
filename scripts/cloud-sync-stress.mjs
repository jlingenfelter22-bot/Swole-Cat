import fs from 'node:fs';
import assert from 'node:assert/strict';
import {webcrypto,createHash} from 'node:crypto';
import {TextEncoder} from 'node:util';
import {JSDOM} from 'jsdom';
import {createConnectedRuntimeIdentityBridge} from '../src/connected/runtime-identity-bridge.mjs';
import {createWorkspaceAttestation} from '../src/connected/workspace-attestation.mjs';

const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
const syncSource=fs.readFileSync('src/js/10f-cloud-sync.js','utf8');
const providerSource=fs.readFileSync('src/js/10g-supabase-sync-provider.js','utf8');
const migrationSource=fs.readFileSync('supabase/migrations/20261005_phase_8_3_sync_foundation.sql','utf8');
const settingsSource=fs.readFileSync('src/js/09-settings-ui-bootstrap.js','utf8');
const coreSource=fs.readFileSync('src/js/01-core-runtime.js','utf8');
const html=fs.readFileSync('/tmp/swole-cat-test.html','utf8');

assert.match(pkg.version,/^\d+\.\d+\.\d+$/,'package version should be a semantic x.y.z app version');
assert(Number.isInteger(pkg.swoleCat.androidVersionCode)&&pkg.swoleCat.androidVersionCode>=1,'Android versionCode should be a positive integer');
assert.match(syncSource,/SWOLE_CAT_SYNC_AUTO_DELAY_MS=4000/);
assert.match(syncSource,/SWOLE_CAT_SYNC_AUTO_REFRESH_MS=5\*60\*1000/);
assert.match(syncSource,/syncScheduleAuto\('save'\)/,'ordinary state saves should schedule background sync');
assert.match(syncSource,/window\.addEventListener\('online'/,'sync should retry when connectivity returns');
assert.match(syncSource,/document\.addEventListener\('visibilitychange'/,'sync should refresh after foregrounding');
assert.match(syncSource,/setInterval\(\(\)=>syncScheduleAuto\('periodic',250,true\),SWOLE_CAT_SYNC_AUTO_REFRESH_MS\)/,'sync should poll gently for changes from other devices');
assert.match(syncSource,/Automatic sync:/,'Cloud settings should show automatic sync status');

assert.match(syncSource,/SWOLE_CAT_SYNC_LOCAL_KEY='swolecat-sync-local-v1'/);
assert.match(syncSource,/state:saved/);
assert.match(syncSource,/syncScheduleCapture/);
assert.match(syncSource,/syncProjectState/);
assert.doesNotMatch(syncSource,/put\('active_workout'/,'active workout must stay local-only in the first sync pass');
assert.match(syncSource,/record-level sync/i);
assert.match(syncSource,/syncPullRemote/);
assert.match(syncSource,/syncPushQueue/);
assert.match(syncSource,/cloudSyncResolveConflict/);
assert.match(syncSource,/deleted/);
assert.doesNotMatch(syncSource,/service_role|SUPABASE_SERVICE_ROLE_KEY/);

assert.match(providerSource,/\.gt\('server_change_seq'/);
assert.match(providerSource,/\.eq\('record_version',mutation\.expectedVersion\)/);
assert.match(providerSource,/last_mutation_id/);
assert.match(providerSource,/23505/);
assert.match(providerSource,/collision:true/,'device registration must recover from primary-key collisions');
assert.match(syncSource,/swoleCatSyncInFlight/,'Sync Now must be single-flight');
const syncNowSource=syncSource.slice(syncSource.indexOf('async function cloudSyncNow'),syncSource.indexOf('function cloudSyncResetLocalMetadata'));
assert(syncNowSource.indexOf('syncPullRemote')<syncNowSource.indexOf('syncRegisterCurrentDevice'),'Sync Now must pull remote changes before device registration');
assert.doesNotMatch(syncSource,/crypto\.subtle/,'record sync must not depend on async Web Crypto hashing');
const pullFunctionSource=syncSource.slice(syncSource.indexOf('async function syncPullRemote'),syncSource.indexOf('async function syncPushQueue'));
assert(pullFunctionSource.indexOf('pullChanges')<pullFunctionSource.indexOf('syncProjectionWithHashes'),'remote pull must start before local projection hashing');
assert.doesNotMatch(providerSource,/service_role|SUPABASE_SERVICE_ROLE_KEY/);

assert.match(migrationSource,/alter table public\.devices enable row level security/i);
assert.match(migrationSource,/alter table public\.sync_records enable row level security/i);
assert.match(migrationSource,/server_change_seq/);
assert.match(migrationSource,/record_version/);
assert.match(migrationSource,/last_mutation_id/);
assert.match(migrationSource,/revoke all on table public\.sync_records from anon, authenticated/i);
assert.match(migrationSource,/grant update \(\s*payload_json/);
assert.doesNotMatch(migrationSource,/grant all on table public\.sync_records to authenticated/i);
assert.doesNotMatch(migrationSource,/grant truncate[^;]*authenticated/i);
assert.match(syncSource,/resetLocalMetadata:cloudSyncResetLocalMetadata/);
assert.match(settingsSource,/resetLocalMetadata/,'Erase all local data must clear local sync bookkeeping');
assert.match(coreSource,/resetLocalMetadata/,'corrupt-local-data erase must clear local sync bookkeeping');

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function baseState(name=''){
  return {
    schemaVersion:1,
    meta:{lastBackupAt:null,lastSavedAt:null,lastMigrationAt:null},
    profile:{name,unit:'lb'},
    customExercises:[],
    routines:[],
    programs:[],
    activeProgramId:null,
    sessions:[],
    activeWorkout:null,
    favorites:[],
    exercisePreferences:{},
    bodyweight:[],
    ui:{onboardingDone:true,haptics:false,keepAwake:false},
    settings:{defaultMin:8,defaultMax:12,defaultSets:3,defaultIncrement:5,coachAliases:{}}
  };
}

async function makeApp(initial){
  const dom=new JSDOM(html,{
    runScripts:'dangerously',
    url:'https://swole-cat.test/',
    pretendToBeVisual:true,
    beforeParse(window){
      Object.defineProperty(window,'crypto',{value:webcrypto,configurable:true});
      window.TextEncoder=TextEncoder;
      window.SWOLE_CAT_CLOUD_CONFIG={
        supabaseUrl:'https://example.supabase.co',
        supabasePublishableKey:'sb_publishable_test'
      };
      window.localStorage.setItem('overload_v3',JSON.stringify(initial));
      window.alert=()=>{};
      window.confirm=()=>true;
      window.scrollTo=()=>{};
      window.fetch=async()=>{throw new Error('Unexpected real network call');};
    }
  });
  await wait(120);
  const w=dom.window;
  if(w.HTMLElement)w.HTMLElement.prototype.scrollIntoView=()=>{};
  const identity=w.SwoleCatRuntime.getService('identity');
  const sync=w.SwoleCatRuntime.getService('cloudSync');
  assert(identity,'identity service missing');
  assert(sync,'cloudSync service missing');

  await identity.registerProvider({
    async restoreSession(){return {user:{id:'sync-user-1',email:'sync@example.com',provider:'google'}};},
    async signInWithGoogle(){return {user:{id:'sync-user-1',email:'sync@example.com',provider:'google'}};},
    async reauthenticateWithGoogle(){return {redirecting:true};},
    async deleteAccount(){return {ok:true};},
    async signOut(){if(w.__fakeSignOutFails)throw new Error('Sign-out provider unavailable');return {ok:true};}
  });
  assert.equal(identity.snapshot().signedIn,true);
  const probe={z:2,a:'hash compatibility'};
  const canonical=w.syncCanonical(probe);
  const expected=createHash('sha256').update(canonical).digest('hex');
  assert.equal(w.syncHashPayload(probe),expected,'synchronous sync SHA-256 must remain compatible with existing manifests');
  return {dom,w,identity,sync};
}

const backend={
  devices:new Map(),
  records:new Map(),
  seq:0,
  fail:false
};
const recordKey=(owner,type,id)=>owner+'|'+type+'|'+id;

function backendProvider(){
  return {
    async registerDevice({ownerId,device}){
      if(backend.fail)throw new Error('offline');
      backend.devices.set(device.id,{...device,owner_id:ownerId});
      return backend.devices.get(device.id);
    },
    async pullChanges({ownerId,afterSeq,limit=500}){
      if(backend.fail)throw new Error('offline');
      return [...backend.records.values()]
        .filter(row=>row.owner_id===ownerId&&row.server_change_seq>afterSeq)
        .sort((a,b)=>a.server_change_seq-b.server_change_seq)
        .slice(0,limit)
        .map(row=>structuredClone(row));
    },
    async getRecord({ownerId,type,id}){
      if(backend.fail)throw new Error('offline');
      const row=backend.records.get(recordKey(ownerId,type,id));
      return row?structuredClone(row):null;
    },
    async insertRecord({ownerId,deviceId,mutation,schemaVersion}){
      if(backend.fail)throw new Error('offline');
      const key=recordKey(ownerId,mutation.type,mutation.id);
      const existing=backend.records.get(key);
      if(existing){
        if(existing.last_mutation_id===mutation.mutationId)return {row:structuredClone(existing),idempotent:true};
        return {conflict:true,current:structuredClone(existing)};
      }
      const row={
        owner_id:ownerId,
        record_type:mutation.type,
        record_id:mutation.id,
        payload_json:mutation.deleted?null:structuredClone(mutation.payload),
        record_version:1,
        server_change_seq:++backend.seq,
        source_device_id:deviceId,
        client_updated_at:new Date().toISOString(),
        server_updated_at:new Date().toISOString(),
        deleted_at:mutation.deleted?new Date().toISOString():null,
        schema_version:schemaVersion,
        last_mutation_id:mutation.mutationId
      };
      backend.records.set(key,row);
      return {row:structuredClone(row)};
    },
    async updateRecord({ownerId,deviceId,mutation,schemaVersion}){
      if(backend.fail)throw new Error('offline');
      const key=recordKey(ownerId,mutation.type,mutation.id);
      const existing=backend.records.get(key);
      if(existing?.last_mutation_id===mutation.mutationId)return {row:structuredClone(existing),idempotent:true};
      if(!existing||existing.record_version!==mutation.expectedVersion){
        return {conflict:true,current:existing?structuredClone(existing):null};
      }
      const row={
        ...existing,
        payload_json:mutation.deleted?null:structuredClone(mutation.payload),
        record_version:existing.record_version+1,
        server_change_seq:++backend.seq,
        source_device_id:deviceId,
        client_updated_at:new Date().toISOString(),
        server_updated_at:new Date().toISOString(),
        deleted_at:mutation.deleted?new Date().toISOString():null,
        schema_version:schemaVersion,
        last_mutation_id:mutation.mutationId
      };
      backend.records.set(key,row);
      return {row:structuredClone(row)};
    }
  };
}

// Inbound pull must happen before device registration so a browser registration
// stall can never hide an already-existing cloud change.
const pullFirstApp=await makeApp(baseState(''));
const pullFirstEvents=[];
const pullFirstProvider=backendProvider();
const pullFirstBasePull=pullFirstProvider.pullChanges;
const pullFirstBaseRegister=pullFirstProvider.registerDevice;
pullFirstProvider.pullChanges=async args=>{
  pullFirstEvents.push('pull');
  return pullFirstBasePull(args);
};
pullFirstProvider.registerDevice=async args=>{
  pullFirstEvents.push('register-start');
  await wait(25);
  const result=await pullFirstBaseRegister(args);
  pullFirstEvents.push('register-end');
  return result;
};
await pullFirstApp.sync.registerProvider(pullFirstProvider);
await pullFirstApp.sync.syncNow();
assert.equal(pullFirstEvents[0],'pull','remote pull must start before device registration');
pullFirstApp.dom.window.close();

// Repeated/two-click Sync Now must share one in-flight operation instead of racing device registration.
const lockApp=await makeApp(baseState(''));
let lockRegisterCalls=0;
const lockProvider=backendProvider();
const lockBaseRegister=lockProvider.registerDevice;
lockProvider.registerDevice=async args=>{
  lockRegisterCalls++;
  await wait(35);
  return lockBaseRegister(args);
};
await lockApp.sync.registerProvider(lockProvider);
await Promise.all([lockApp.sync.syncNow(),lockApp.sync.syncNow()]);
assert.equal(lockRegisterCalls,1,'concurrent Sync Now calls must register the device only once');
lockApp.dom.window.close();

// A copied/stale device ID that collides with another installation must rotate locally and retry.
const collisionApp=await makeApp(baseState(''));
let collisionAttempts=[];
const collisionProvider=backendProvider();
const collisionBaseRegister=collisionProvider.registerDevice;
collisionProvider.registerDevice=async args=>{
  collisionAttempts.push(args.device.id);
  if(collisionAttempts.length===1)return {collision:true};
  return collisionBaseRegister(args);
};
await collisionApp.sync.registerProvider(collisionProvider);
await collisionApp.sync.syncNow();
assert.equal(collisionAttempts.length,2,'device collision should retry exactly once');
assert.notEqual(collisionAttempts[0],collisionAttempts[1],'device collision must rotate to a fresh installation ID');
collisionApp.dom.window.close();

backend.devices.clear();
backend.records.clear();
backend.seq=0;
backend.fail=false;

const stateA=baseState('Device A');
stateA.routines=[{id:'routine-1',name:'Shared Push',description:'',trainingMode:'progressive',archivedAt:null,exercises:[]}];
stateA.sessions=[{id:'session-1',date:'2026-10-05T12:00:00.000Z',routineName:'Shared Push',exercises:[]}];

const a=await makeApp(stateA);
await a.sync.registerProvider(backendProvider());
let result=await a.sync.syncNow();
assert.equal(result.conflicts,0);
assert(backend.devices.size===1,'Device A should register itself');
assert([...backend.records.values()].some(row=>row.record_type==='routine'&&row.record_id==='routine-1'));
assert([...backend.records.values()].some(row=>row.record_type==='session'&&row.record_id==='session-1'));
assert(![...backend.records.values()].some(row=>row.record_type==='active_workout'),'active workouts must not sync');

const localA=JSON.parse(a.w.localStorage.getItem('swolecat-sync-local-v1'));
assert.equal(localA.queue.length,0);
assert(localA.lastCursor>0);

const b=await makeApp(baseState(''));
await b.sync.registerProvider(backendProvider());
result=await b.sync.syncNow();
assert.equal(result.conflicts,0,'fresh Device B should adopt cloud data without fake conflicts');

let bState=JSON.parse(b.w.localStorage.getItem('overload_v3'));
assert.equal(bState.profile.name,'Device A');
assert.equal(bState.routines.find(r=>r.id==='routine-1').name,'Shared Push');
assert.equal(bState.sessions.length,1);
assert.equal(backend.devices.size,2,'Device B should register separately');

b.w.eval("state.routines.find(r=>r.id==='routine-1').name='Edited on B';save()");
await b.sync.captureLocalChanges();
assert(b.sync.snapshot().queued>0);
await b.sync.syncNow();
const remoteAfterB=backend.records.get(recordKey('sync-user-1','routine','routine-1'));
assert.equal(remoteAfterB.record_version,2);
assert.equal(remoteAfterB.payload_json.name,'Edited on B');

a.w.eval("state.routines.find(r=>r.id==='routine-1').name='Edited on A';save()");
await a.sync.captureLocalChanges();
await a.sync.syncNow();
assert.equal(a.sync.snapshot().conflicts,1,'same-record concurrent edit must surface a conflict');

let aState=JSON.parse(a.w.localStorage.getItem('overload_v3'));
assert.equal(aState.routines.find(r=>r.id==='routine-1').name,'Edited on A','conflict must not silently overwrite local state');

let aSyncLocal=JSON.parse(a.w.localStorage.getItem('swolecat-sync-local-v1'));
const conflictKey=Object.keys(aSyncLocal.conflicts)[0];
assert.equal(conflictKey,'routine:routine-1');
await a.sync.resolveConflict(conflictKey,'cloud');
aState=JSON.parse(a.w.localStorage.getItem('overload_v3'));
assert.equal(aState.routines.find(r=>r.id==='routine-1').name,'Edited on B');
assert.equal(a.sync.snapshot().conflicts,0);

b.w.eval("state.routines=state.routines.filter(r=>r.id!=='routine-1');save()");
await b.sync.captureLocalChanges();
await b.sync.syncNow();
const tombstone=backend.records.get(recordKey('sync-user-1','routine','routine-1'));
assert(tombstone.deleted_at,'deletion must become a tombstone');
assert.equal(tombstone.payload_json,null);

await a.sync.syncNow();
aState=JSON.parse(a.w.localStorage.getItem('overload_v3'));
assert(!aState.routines.some(r=>r.id==='routine-1'),'remote tombstone must remove an unchanged local record');

a.w.eval("state.activeWorkout={id:'local-workout-only',routineName:'Local only',exercises:[]};save()");
await a.sync.captureLocalChanges();
await a.sync.syncNow();
assert(![...backend.records.values()].some(row=>row.record_type==='active_workout'),'active workout remains device-local even after explicit sync');

b.w.eval("state.profile.name='Offline B';save()");
await b.sync.captureLocalChanges();
const beforeOffline=JSON.parse(b.w.localStorage.getItem('overload_v3'));
assert(b.sync.snapshot().queued>0);
backend.fail=true;
await assert.rejects(()=>b.sync.syncNow(),/offline/);
const afterOffline=JSON.parse(b.w.localStorage.getItem('overload_v3'));
assert.equal(afterOffline.profile.name,'Offline B');
assert.deepEqual(afterOffline,beforeOffline,'failed cloud sync must never mutate local workout state');
assert(b.sync.snapshot().queued>0,'queued local changes must survive a failed sync');
backend.fail=false;

await b.sync.syncNow();
assert.equal(b.sync.snapshot().queued,0);
assert.equal(backend.records.get(recordKey('sync-user-1','profile','singleton')).payload_json.name,'Offline B');

b.w.eval("state.routines.push({id:'never-synced',name:'Temporary',description:'',trainingMode:'progressive',archivedAt:null,exercises:[]});save()");
await b.sync.captureLocalChanges();
assert(b.sync.snapshot().queued>0,'new unsynced record should queue');
b.w.eval("state.routines=state.routines.filter(r=>r.id!=='never-synced');save()");
await b.sync.captureLocalChanges();
const bLocalAfterCreateDelete=JSON.parse(b.w.localStorage.getItem('swolecat-sync-local-v1'));
assert(!bLocalAfterCreateDelete.queue.some(item=>item.key==='routine:never-synced'),'create-then-delete before first sync must cancel the pending insert');
await b.sync.syncNow();
assert(!backend.records.has(recordKey('sync-user-1','routine','never-synced')),'deleted unsynced record must never be resurrected remotely');


 // Reproduce a remote write landing between our initial pull and our own push.
 // The local upload has a higher sequence, but must not skip the intervening row.
 const raceProvider=backendProvider();
 const baseUpdate=raceProvider.updateRecord;
 let injected=false;
 raceProvider.updateRecord=async args=>{
  if(!injected&&args.mutation.type==='profile'){
   injected=true;
   const remote={owner_id:args.ownerId,record_type:'routine',record_id:'interleaved-routine',
    payload_json:{id:'interleaved-routine',name:'Concurrent other-device routine',description:'',trainingMode:'guided',archivedAt:null,exercises:[]},
    record_version:1,server_change_seq:++backend.seq,source_device_id:'other-device',
    server_updated_at:new Date().toISOString(),deleted_at:null,schema_version:1,last_mutation_id:'interleaved-insert'};
   backend.records.set(recordKey(args.ownerId,'routine',remote.record_id),remote);
  }
  return baseUpdate(args);
 };
 await b.sync.registerProvider(raceProvider);
 b.w.eval("state.profile.name='Local concurrent edit';save()");
 await b.sync.captureLocalChanges();
 await b.sync.syncNow();
 assert(injected,'fixture must insert an intervening remote change');
 const raceState=JSON.parse(b.w.localStorage.getItem('overload_v3'));
 assert.equal(raceState.profile.name,'Local concurrent edit');
 assert(raceState.routines.some(r=>r.id==='interleaved-routine'),'own upload must not skip a lower-sequence unseen remote write');
 assert.equal(b.sync.snapshot().conflicts,0,'acknowledged own write must not create a conflict');
 assert.equal(b.sync.snapshot().queued,0);
 console.log('V095_SYNC_CURSOR_PASS: interleaved remote write remains visible after own upload');


 // A later page failure must not expose earlier pages or advance the cursor.
 const cursorBefore=JSON.parse(b.w.localStorage.getItem('swolecat-sync-local-v1')).lastCursor;
 const stateBefore=b.w.eval('JSON.stringify(state)');
 const rawBefore=b.w.localStorage.getItem('overload_v3');
 let pageCalls=0;
 const pageProvider=backendProvider();
 const fixtureRow=(id,seq,owner='sync-user-1')=>({owner_id:owner,record_type:'routine',record_id:id,
  payload_json:{id,name:'Synthetic '+id,trainingMode:'guided',exercises:[]},
  record_version:1,server_change_seq:seq,deleted_at:null,schema_version:1,last_mutation_id:'page-'+id});
 pageProvider.pullChanges=async ({afterSeq})=>{
  pageCalls++;
  if(pageCalls===1)return Array.from({length:500},(_,i)=>fixtureRow('page-'+i,afterSeq+i+1));
  throw Error('Synthetic second page interrupted');
 };
 await b.sync.registerProvider(pageProvider);
 await assert.rejects(()=>b.sync.syncNow(),/second page interrupted/);
 assert.equal(pageCalls,2);
 assert.equal(b.w.eval('JSON.stringify(state)'),stateBefore,'partial pull must not mutate live state');
 assert.equal(b.w.localStorage.getItem('overload_v3'),rawBefore);
 assert.equal(JSON.parse(b.w.localStorage.getItem('swolecat-sync-local-v1')).lastCursor,cursorBefore);
 await b.sync.registerProvider({...backendProvider(),async pullChanges(){return [fixtureRow('foreign',cursorBefore+1,'other-owner')];}});
 await assert.rejects(()=>b.sync.syncNow(),/mismatched cloud sync record/);
 assert.equal(b.w.eval('JSON.stringify(state)'),stateBefore,'foreign row must never be applied');
 // Server commits an upload, but its response is lost. User continues editing.
 const lost=backendProvider(),lostUpdate=lost.updateRecord;
 let ackLost=false,originalMutation;
 lost.updateRecord=async args=>{
  const result=await lostUpdate(args);
  if(!ackLost&&args.mutation.type==='profile'){
   ackLost=true;originalMutation=args.mutation.mutationId;
   b.w.eval("state.profile.name='Edited during lost acknowledgement';save()");
   await b.sync.captureLocalChanges();
   throw Error('Synthetic response lost after server commit');
  }
  return result;
 };
 await b.sync.registerProvider(lost);
 b.w.eval("state.profile.name='First upload before lost response';save()");
 await b.sync.captureLocalChanges();
 await assert.rejects(()=>b.sync.syncNow(),/response lost/);
 assert(ackLost);
 await b.sync.captureLocalChanges();
 const uncertain=JSON.parse(b.w.localStorage.getItem('swolecat-sync-local-v1'));
 assert.equal(uncertain.attempted['profile:singleton'].mutationId,originalMutation);
 assert.notEqual(uncertain.queue.find(m=>m.key==='profile:singleton').mutationId,originalMutation,'changed payload needs a new mutation identity');
 await b.sync.registerProvider(backendProvider());
 await b.sync.syncNow();
 assert.equal(backend.records.get(recordKey('sync-user-1','profile','singleton')).payload_json.name,'Edited during lost acknowledgement');
 assert.equal(b.sync.snapshot().conflicts,0);
 assert.equal(b.sync.snapshot().queued,0);
 // A local edit while a successful upload is outstanding must be queued again.
 const editing=backendProvider(),editingUpdate=editing.updateRecord;
 let edited=false;
 editing.updateRecord=async args=>{
  const result=await editingUpdate(args);
  if(!edited&&args.mutation.type==='profile'){
   edited=true;
   b.w.eval("state.profile.name='Newer edit during successful upload';save()");
   await b.sync.captureLocalChanges();
  }
  return result;
 };
 await b.sync.registerProvider(editing);
 b.w.eval("state.profile.name='Earlier edit in flight';save()");
 await b.sync.syncNow();
 assert(edited);
 assert.equal(b.sync.snapshot().queued,1,'newer edit must survive acknowledgement');
 await b.sync.registerProvider(backendProvider());
 await b.sync.syncNow();
 assert.equal(backend.records.get(recordKey('sync-user-1','profile','singleton')).payload_json.name,'Newer edit during successful upload');
 // Conflict resolution uses the current device value rather than an old preview.
 const conflictRemote=backend.records.get(recordKey('sync-user-1','profile','singleton'));
 backend.records.set(recordKey('sync-user-1','profile','singleton'),{...conflictRemote,
  payload_json:{...conflictRemote.payload_json,name:'Concurrent remote profile'},
  record_version:conflictRemote.record_version+1,server_change_seq:++backend.seq,last_mutation_id:'remote-conflict'});
 b.w.eval("state.profile.name='First conflicting local edit';save()");
 await b.sync.syncNow();
 assert.equal(b.sync.snapshot().conflicts,1);
 b.w.eval("state.profile.name='Latest local conflict edit';save()");
 await b.sync.resolveConflict('profile:singleton','local');
 await b.sync.syncNow();
 assert.equal(backend.records.get(recordKey('sync-user-1','profile','singleton')).payload_json.name,'Latest local conflict edit');
 assert.equal(b.sync.snapshot().conflicts,0);
 console.log('V095_SYNC_RECOVERY_PASS: interrupted pagination, foreign record rejection, lost acknowledgement, newer edits and current conflict resolution');


 // Legacy account unit changes must be rejected before any staged data is applied.
 const originalUnit=b.w.eval('state.profile.unit');
 const alternateUnit=originalUnit==='lb'?'kg':'lb';
 const unitRaw=b.w.localStorage.getItem('overload_v3');
 const unitCursor=JSON.parse(b.w.localStorage.getItem('swolecat-sync-local-v1')).lastCursor;
 b.w.openSettings();
 b.w.document.getElementById('pUnit').value=alternateUnit;
 b.w.saveSettings();
 assert.equal(b.w.localStorage.getItem('overload_v3'),unitRaw,'linked settings cannot convert weights in place');
 b.w.closeModal();
 assert.throws(()=>b.w.syncAssertWorkspaceUnit(alternateUnit),/locked for cloud-linked/);
 const profileKey=recordKey('sync-user-1','profile','singleton');
 const profileBefore=structuredClone(backend.records.get(profileKey));
 // An earlier routine in the same pull must also remain unapplied.
 const unitChangeRoutine=fixtureRow('legacy-unit-change-routine',++backend.seq);
 backend.records.set(recordKey('sync-user-1','routine',unitChangeRoutine.record_id),unitChangeRoutine);
 backend.records.set(profileKey,{...profileBefore,payload_json:{...profileBefore.payload_json,unit:alternateUnit},
  record_version:profileBefore.record_version+1,server_change_seq:++backend.seq,last_mutation_id:'legacy-unit-change'});
 await b.sync.registerProvider(backendProvider());
 await assert.rejects(()=>b.sync.syncNow(),/Cloud weight units differ/);
 assert.equal(b.w.localStorage.getItem('overload_v3'),unitRaw,'legacy conversion cannot partially change local history');
 assert.equal(JSON.parse(b.w.localStorage.getItem('swolecat-sync-local-v1')).lastCursor,unitCursor);
 assert(!b.w.eval('state.routines.some(r=>r.id==="legacy-unit-change-routine")'));
 backend.records.delete(recordKey('sync-user-1','routine',unitChangeRoutine.record_id));
 backend.records.set(profileKey,{...profileBefore,record_version:profileBefore.record_version+2,server_change_seq:++backend.seq,last_mutation_id:'legacy-unit-reverted'});
 await b.sync.syncNow();
 assert.equal(b.sync.snapshot().conflicts,0);
 console.log('V095_UNIT_CONTAINMENT_PASS: linked unit change refused, mismatched legacy batch quarantined, local cursor and history preserved');

a.dom.window.close();
b.dom.window.close();

// An established local account must never cross-upload history to another
// Google identity merely because the user signs out and signs in differently.
backend.devices.clear();
backend.records.clear();
backend.seq=0;
const accountState=baseState('Account A training');
accountState.sessions=[{id:'private-session-a',date:'2026-10-10T10:00:00.000Z',routineName:'Private A',exercises:[]}];
const accountApp=await makeApp(accountState);
// Fixture provenance is supplied independently of sync metadata: the
// known seeded A record and separately seeded B remote record below.
const {w:accountWindow}=accountApp;
const reviewedOwners=new Map([['sync-user-1','private-session-a'],['sync-user-2','private-session-b']]);
let allowReview=false,holdReview=null,reviewArrived=false;
const attestation=createWorkspaceAttestation({
 runtime:accountWindow.SwoleCatRuntime,environmentId:'fixture-cloud',makeEvent:name=>new accountWindow.Event(name),
 verifyBinding:async request=>{
  const expected=reviewedOwners.get(request.ownerId);
  const sessions=JSON.parse(accountWindow.localStorage.getItem('overload_v3')).sessions;
  const verified=allowReview&&sessions.length===1&&sessions[0].id===expected&&backend.records.has(recordKey(request.ownerId,'session',expected));
  if(holdReview){reviewArrived=true;await holdReview}
  return {...request,verified};
 }
});
const bridge=createConnectedRuntimeIdentityBridge({
 runtime:accountWindow.SwoleCatRuntime,environmentId:'fixture-cloud',
 expectedProviderUrl:'https://example.supabase.co',expectedPublishableKey:'sb_publishable_test',
 readVerifiedWorkspace:attestation.read
});
assert.equal(bridge.getIdentity(),null);
await assert.rejects(attestation.attest(),/not ready/); // freshly assigned owner metadata not enough
await accountApp.sync.registerProvider(backendProvider());
await accountApp.sync.syncNow();
assert(backend.records.has(recordKey('sync-user-1','session','private-session-a')),
  'initial cloud owner receives its own completed workout');

const rawA=accountApp.w.localStorage.getItem('overload_v3');
assert.equal(bridge.getIdentity(),null);
await assert.rejects(attestation.attest(),/not confirmed/);
allowReview=true;
await attestation.attest();
const initialConnected=bridge.getIdentity();
assert.equal(initialConnected.ownerId,'sync-user-1');
assert.equal(accountWindow.localStorage.getItem('overload_v3'),rawA);
// A malformed durable transition record must fail closed, not be
// interpreted as no pending exit by the permissive legacy parser.
accountWindow.localStorage.setItem('swolecat-account-exit-pending-v1','{');
assert.equal(bridge.getIdentity(),null);
accountWindow.localStorage.removeItem('swolecat-account-exit-pending-v1');
assert.notEqual(bridge.getIdentity().generation,initialConnected.generation);
const beforeRefusedExit=bridge.getIdentity();

// Refuse to switch when cloud is unavailable, or when the current workout is
// unfinished. Both refusals preserve the signed-in identity and local state.
backend.fail=true;
const rejectedExit=accountApp.identity.signOut();
assert.equal(bridge.getIdentity(),null,'exit must block before the first network await');
await assert.rejects(rejectedExit,/offline/);
// Beginning an account exit now durably invalidates prior workspace review.
// A refused exit preserves private state but cannot restore old authority.
assert.equal(bridge.getIdentity(),null);
assert.equal(accountApp.identity.snapshot().user.id,'sync-user-1');
assert.equal(accountApp.w.localStorage.getItem('overload_v3'),rawA);
await attestation.attest();
assert.equal(bridge.getIdentity().ownerId,'sync-user-1');
assert.notEqual(bridge.getIdentity().generation,beforeRefusedExit.generation);
assert.equal(accountApp.identity.snapshot().user.id,'sync-user-1');
assert.equal(accountApp.w.localStorage.getItem('overload_v3'),rawA);
backend.fail=false;

accountApp.w.eval("state.activeWorkout={id:'incomplete',status:'active',exercises:[]};save()");
await assert.rejects(()=>accountApp.identity.signOut(),/Finish your active workout/);
assert.equal(accountApp.identity.snapshot().user.id,'sync-user-1');
accountApp.w.eval('state.activeWorkout=null;save()');

// A provider sign-out failure must leave the old account live and its local
// training intact. The pending transaction is rolled back safely.
accountApp.w.__fakeSignOutFails=true;
await assert.rejects(()=>accountApp.identity.signOut(),/Sign-out provider unavailable/);
assert.equal(accountApp.identity.snapshot().user.id,'sync-user-1');
assert.equal(JSON.parse(accountApp.w.localStorage.getItem('overload_v3')).sessions[0].id,'private-session-a');
assert.equal(accountApp.w.localStorage.getItem('swolecat-account-exit-pending-v1'),null);
accountApp.w.__fakeSignOutFails=false;

// The second cloud owner already has unrelated real training.
const bSession={
  owner_id:'sync-user-2',record_type:'session',record_id:'private-session-b',
  payload_json:{id:'private-session-b',date:'2026-10-12T10:00:00.000Z',routineName:'Private B',exercises:[]},
  record_version:1,server_change_seq:++backend.seq,source_device_id:'other-device',
  client_updated_at:new Date().toISOString(),server_updated_at:new Date().toISOString(),
  deleted_at:null,schema_version:1,last_mutation_id:'other-mutation'
};
backend.records.set(recordKey('sync-user-2','session','private-session-b'),bSession);

// Generic recovery/undo snapshots must be replaced by the owner-specific
// safety copy rather than leaking into a different Google workspace.
accountApp.w.localStorage.setItem('overload_v3_recovery_v1',JSON.stringify({raw:'old A recovery'}));
accountApp.w.localStorage.setItem('overload_v3_pre_import_v1',JSON.stringify({raw:'old A import undo'}));
const beforeExit=accountApp.w.localStorage.getItem('overload_v3');
const syncBeforeExit=[...backend.records.values()].filter(row=>row.owner_id==='sync-user-1').length;
const exitingA=accountApp.identity.signOut();
assert.equal(bridge.getIdentity(),null);
await exitingA;
assert.equal(bridge.getIdentity(),null);
assert.equal(accountApp.identity.snapshot().signedIn,false,'sign-out should complete only after owner A sync');
assert.equal(JSON.parse(accountApp.w.localStorage.getItem('overload_v3')).sessions.length,0,'signed-out workspace has no A workouts');
const snapshotA=JSON.parse(accountApp.w.localStorage.getItem('swolecat-account-exit-snapshot-v1:sync-user-1'));
assert.equal(snapshotA.ownerId,'sync-user-1');
assert.equal(JSON.parse(snapshotA.raw).sessions[0].id,'private-session-a','A history is kept in a durable account-specific snapshot');
assert.equal(snapshotA.raw,beforeExit,'exit snapshot includes exactly the last synced device state');
assert.equal(accountApp.w.localStorage.getItem('swolecat-account-exit-pending-v1'),null);
assert.equal(accountApp.w.localStorage.getItem('overload_v3_recovery_v1'),null,'old generic recovery must not leak to B');
assert.equal(accountApp.w.localStorage.getItem('overload_v3_pre_import_v1'),null,'old import undo must not leak to B');
assert.equal(JSON.parse(accountApp.w.localStorage.getItem('swolecat-sync-local-v1')).ownerId,null,
 'new workspace cannot carry A sync bookkeeping into B');
assert([...backend.records.values()].filter(row=>row.owner_id==='sync-user-1').length>=syncBeforeExit,
 'A records remain in its own cloud without deletions');
const secondIdentityProvider={
  async restoreSession(){return {user:{id:'sync-user-2',email:'other@example.com',provider:'google'}};},
  async signInWithGoogle(){return {user:{id:'sync-user-2',email:'other@example.com',provider:'google'}};},
  async reauthenticateWithGoogle(){return {redirecting:true};},
  async deleteAccount(){return {ok:true};},
  async signOut(){return {ok:true};}
};
await accountApp.identity.registerProvider(secondIdentityProvider);
assert.equal(accountApp.identity.snapshot().user.id,'sync-user-2');
assert.equal(bridge.getIdentity(),null,'new identity alone must not authorize Connected');
await accountApp.sync.syncNow();
const stateB=JSON.parse(accountApp.w.localStorage.getItem('overload_v3'));
assert.deepEqual(stateB.sessions.map(s=>s.id),['private-session-b'],
  'B first imports only its own cloud sessions, never A local history');
assert(!backend.records.has(recordKey('sync-user-2','session','private-session-a')),
 'switching to B cannot upload A workout');
assert(accountApp.sync.canUse(),'fresh B workspace must sync without legacy account-mismatch errors');
assert.equal(bridge.getIdentity(),null,'sync success is not independent ownership proof');
await attestation.attest();
const connectedB=bridge.getIdentity();
assert.equal(connectedB.ownerId,'sync-user-2');
assert.throws(()=>bridge.assertCurrent(initialConnected),{code:'STALE_IDENTITY'});

// Switching back to A should first sync B, then create its own safety snapshot,
// and restore A only from A's cloud, with no B history crossing back.
await accountApp.identity.signOut();
const snapshotB=JSON.parse(accountApp.w.localStorage.getItem('swolecat-account-exit-snapshot-v1:sync-user-2'));
assert.equal(JSON.parse(snapshotB.raw).sessions[0].id,'private-session-b');
const firstProvider={
  ...secondIdentityProvider,
  async restoreSession(){return {user:{id:'sync-user-1',email:'sync@example.com',provider:'google'}};}
};
await accountApp.identity.registerProvider(firstProvider);
await accountApp.sync.syncNow();
const roundTrip=JSON.parse(accountApp.w.localStorage.getItem('overload_v3'));
assert.deepEqual(roundTrip.sessions.map(s=>s.id),['private-session-a'],'A cloud restores only A');
assert(!backend.records.has(recordKey('sync-user-1','session','private-session-b')),'B workout cannot leak into A');
assert.equal(bridge.getIdentity(),null);
await attestation.attest();
const returnedA=bridge.getIdentity();
assert.equal(returnedA.ownerId,'sync-user-1');
assert.notEqual(returnedA.generation,initialConnected.generation);
assert.throws(()=>bridge.assertCurrent(connectedB),{code:'STALE_IDENTITY'});
// A real workspace replacement signal during an in-flight review
// invalidates that review, even if the metadata later looks identical.
let releaseReview;holdReview=new Promise(r=>{releaseReview=r});
const pendingReview=attestation.attest();
assert.equal(reviewArrived,true);
accountWindow.SwoleCatRuntime.events.dispatchEvent(new accountWindow.Event('connectedWorkspace:invalidated'));
releaseReview();await assert.rejects(pendingReview,/changed or was not confirmed/);holdReview=null;
assert.equal(bridge.getIdentity(),null);
await attestation.attest();assert.equal(bridge.getIdentity().ownerId,'sync-user-1');
console.log('CONNECTED_ACTUAL_CORE_ACCOUNT_TRANSITION_PASS');

// Existing v0.87.9 erase protection still pauses automatic rehydration until
// a user deliberately selects Sync Now.
accountApp.sync.resetLocalMetadata();
assert.equal(bridge.getIdentity(),null,'erase invalidates prior review before replacing data');
accountApp.w.eval('state=freshState();save()');
let isolated=JSON.parse(accountApp.w.localStorage.getItem('swolecat-sync-local-v1'));
assert.equal(isolated.ownerId,'sync-user-1');
assert.equal(isolated.pausedAfterErase,true);
accountApp.sync.scheduleAuto('erase-test',5,true);
await wait(70);
assert.equal(JSON.parse(accountApp.w.localStorage.getItem('overload_v3')).sessions.length,0);
await accountApp.sync.syncNow();
isolated=JSON.parse(accountApp.w.localStorage.getItem('swolecat-sync-local-v1'));
assert.equal(isolated.pausedAfterErase,false);
assert.equal(bridge.getIdentity(),null,'explicit private re-sync must not silently re-attest');
bridge.close();attestation.close();
console.log('CONNECTED_ACTUAL_CORE_ERASE_FENCE_PASS');

// Assisted/bodyweight movements legitimately have no external-load Coach
// signal. They still need to render the complete Progress dashboard.
const assistanceExercise=accountApp.w.allExercises().find(ex=>ex.loadType==='assistance'||/assisted pull.?up/i.test(ex.name));
assert(assistanceExercise,'the movement library should include an assisted exercise');
accountApp.w.eval('state.sessions=[{id:"progress-assistance-fixture",date:new Date().toISOString(),routineName:"Training",exercises:[{exerciseId:'+JSON.stringify(assistanceExercise.id)+',sets:[{done:true,type:"working",weight:15,reps:12}]}]}];save()');
accountApp.w.renderAnalytics();
assert.match(accountApp.w.document.getElementById('analyticsArea').textContent,/Progress at a glance/,
 'assistance movements must show normal Progress, not a blank screen or recovery fallback');

// An unexpected analytics calculation must show a useful state instead of
// replacing the entire Progress area with a blank screen.
accountApp.w.eval("renderAnalyticsContent=()=>{throw new Error('Synthetic analytics mismatch')}");
accountApp.w.renderAnalytics();
const visible=accountApp.w.document.getElementById('analyticsArea').textContent;
assert.match(visible,/Progress could not display/);
assert.match(visible,/Synthetic analytics mismatch/);
assert.match(visible,/Export safety backup/);
assert.equal(accountApp.w.localStorage.getItem('overload_v3')!==null,true,
 'analytics fallback must never erase local workout data');
accountApp.dom.window.close();

console.log('Swole Cat v0.88.0 safe cloud account handoff, owner-specific snapshots, and Progress fallback PASS');
