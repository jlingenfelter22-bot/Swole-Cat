import assert from 'node:assert/strict';
import {createMigrationCoordinator,migrationSha256} from '../src/measurement/canonical-migration.mjs';
import {projectCanonicalLoad} from '../src/measurement/canonical-load.mjs';

const ownerId='synthetic-owner-A';
const legacy={schemaVersion:1,profile:{name:'Synthetic',unit:'lb'},
 settings:{defaultIncrement:5},routines:[{id:'r1',exercises:[{increment:5}]}],
 sessions:[{id:'s1',exercises:[{config:{increment:5},sets:[{weight:100,reps:10,done:true}]}]}],
 bodyweight:[{value:150}],activeWorkout:null};
const raw=JSON.stringify(legacy);
const sourceSha256=await migrationSha256(raw);
const approval={sourceUnit:'lb',provenance:'Reviewed synthetic single-unit fixture',expectedSourceSha256:sourceSha256};
// A test adapter with genuine synchronous compare-and-swap semantics in this
// process. This is not an implementation for production localStorage or SQL.
function fixture(){
 let row={revision:0,ownerId,active:{format:'legacy',raw},journal:null};
 let failure=null,writeHook=null;
 const store={
  async read(){return structuredClone(row);},
  async compareAndSwap(revision,next){
   if(writeHook){const hook=writeHook;writeHook=null;hook();}
   if(row.revision!==revision)return false;
   if(failure==='before'){failure=null;throw Error('Synthetic interruption before write');}
   row=structuredClone(next);
   if(failure==='after'){failure=null;throw Error('Synthetic lost acknowledgement after write');}
   return true;
  }
 };
 return {store,open:(id=ownerId)=>createMigrationCoordinator(store,{ownerId:id}),
  get:()=>structuredClone(row),
  fail:mode=>{failure=mode;},
  race:hook=>{writeHook=hook;},
  edit:fn=>{fn(row);row.revision++;}};
}
async function stage(f){
 const c=f.open();
 await c.prepare(approval);
 await c.stage();
 return (await c.inspect()).candidateSha256;
}
const f=fixture();
assert.equal((await f.open().inspect()).phase,'not_started');
await assert.rejects(f.open().prepare({...approval,expectedSourceSha256:'a'.repeat(64)}),/differs/);
await assert.rejects(f.open().prepare({...approval,provenance:''}),/provenance/);
await assert.rejects(f.open().prepare({...approval,sourceUnit:'kg'}),/disagree/);
assert.equal(f.get().revision,0);
await assert.rejects(f.open('wrong-owner').prepare(approval),/owner changed/);
assert.equal(await f.open().prepare(approval),'prepared');
assert.equal(f.get().active.raw,raw);
assert.equal(await f.open().prepare(approval),'prepared');
assert.equal(f.get().revision,1,'duplicate prepare does not write');
assert.equal(await f.open().stage(),'staged');
const staged=f.get(),candidateSha256=staged.journal.candidate.sha256;
assert.equal(staged.active.format,'legacy');
assert.equal(staged.active.raw,raw,'staging never replaces the legacy source');
assert.equal(await f.open().stage(),'staged');
assert.equal(f.get().revision,2);
await assert.rejects(f.open().commit({approvedCandidateSha256:'wrong'}),/approval/);
assert.equal(await f.open().commit({approvedCandidateSha256:candidateSha256}),'committed');
assert.equal(f.get().active.format,'canonical');
assert.equal(f.get().revision,3);
assert.equal(await f.open().commit({approvedCandidateSha256:candidateSha256}),'committed');
assert.equal(f.get().revision,3);
assert.equal(projectCanonicalLoad(JSON.parse(f.get().active.raw),'kg').sessions[0].exercises[0].sets[0].weight,45.359237);
assert.equal((await f.open().inspect()).rollbackAllowed,true);
await assert.rejects(f.open().rollback({approvedSourceSha256:'wrong'}),/approval/);
assert.equal(await f.open().rollback({approvedSourceSha256:sourceSha256}),'rolled_back');
assert.equal(f.get().active.raw,raw,'rollback restores exact bytes, not a rounded reverse conversion');
assert.equal(await f.open().rollback({approvedSourceSha256:sourceSha256}),'rolled_back');
assert.equal(f.get().revision,4);
// Restart the coordinator after each synthetic failure, using the same durable
// fixture. The active pointer always matches the durable journal phase.
for(const phase of ['prepare','stage','commit','rollback']){
 for(const mode of ['before','after']){
  const x=fixture();
  let digest=null;
  if(phase==='stage')await x.open().prepare(approval);
  if(phase==='commit'||phase==='rollback')digest=await stage(x);
  if(phase==='rollback')await x.open().commit({approvedCandidateSha256:digest});
  const args=phase==='prepare'?approval:phase==='commit'?{approvedCandidateSha256:digest}:phase==='rollback'?{approvedSourceSha256:sourceSha256}:undefined;
  x.fail(mode);
  await assert.rejects(x.open()[phase](args),/Synthetic/);
  const expectedBefore={prepare:'not_started',stage:'prepared',commit:'staged',rollback:'committed'}[phase];
  const expectedAfter={prepare:'prepared',stage:'staged',commit:'committed',rollback:'rolled_back'}[phase];
  const status=await x.open().inspect();
  assert.equal(status.phase,mode==='before'?expectedBefore:expectedAfter);
  assert.equal(x.get().active.format,status.phase==='committed'?'canonical':'legacy');
  assert.equal(await x.open()[phase](args),expectedAfter);
  assert.equal((await x.open().inspect()).phase,expectedAfter);
 }
}
// Corruption checks: incorrect bytes, and internally consistent hashes for
// a candidate that no longer represents the original source.
const corrupt=fixture();await stage(corrupt);
corrupt.edit(row=>{row.journal.source.raw+=' ';});
await assert.rejects(corrupt.open().inspect(),/Source snapshot integrity/);
const corruptCandidate=fixture();await stage(corruptCandidate);
corruptCandidate.edit(row=>{row.journal.candidate.raw+=' ';});
await assert.rejects(corruptCandidate.open().commit({approvedCandidateSha256:corruptCandidate.get().journal.candidate.sha256}),/Candidate integrity/);
const forged=fixture();await stage(forged);
const altered=JSON.parse(forged.get().journal.candidate.raw);
altered.payload.sessions[0].exercises[0].sets[0].weight++;
const forgedRaw=JSON.stringify(altered),forgedHash=await migrationSha256(forgedRaw);
forged.edit(row=>{row.journal.candidate={raw:forgedRaw,sha256:forgedHash};});
await assert.rejects(forged.open().commit({approvedCandidateSha256:forgedHash}),/does not match verified source/);
assert.equal(forged.get().active.raw,raw);
// Concurrent edits before stage, before commit and between read/CAS.
const changed=JSON.stringify({...legacy,profile:{...legacy.profile,name:'New edit'}});
const newer=fixture();await newer.open().prepare(approval);
newer.edit(row=>{row.active.raw=changed;});
await assert.rejects(newer.open().stage(),/Source changed/);
await newer.open().abort();
assert.equal(newer.get().active.raw,changed);
assert.equal(newer.get().journal.source.raw,raw);
const stale=fixture(),staleDigest=await stage(stale);
stale.edit(row=>{row.active.raw=changed;});
await assert.rejects(stale.open().commit({approvedCandidateSha256:staleDigest}),/Source changed/);
assert.equal(stale.get().active.raw,changed);
const race=fixture(),raceDigest=await stage(race);
race.race(()=>race.edit(row=>{row.active.raw=changed;}));
await assert.rejects(race.open().commit({approvedCandidateSha256:raceDigest}),/concurrently/);
assert.equal(race.get().active.raw,changed);
assert.equal(race.get().journal.phase,'staged');
// Owner change at the atomic boundary and post-activation edit preservation.
const foreign=fixture(),foreignDigest=await stage(foreign);
foreign.race(()=>foreign.edit(row=>{row.ownerId='synthetic-owner-B';}));
await assert.rejects(foreign.open().commit({approvedCandidateSha256:foreignDigest}),/concurrently/);
await assert.rejects(foreign.open().inspect(),/owner changed/);
assert.equal(foreign.get().active.raw,raw);
const post=fixture(),postDigest=await stage(post);
await post.open().commit({approvedCandidateSha256:postDigest});
const newCanonical=JSON.parse(post.get().active.raw);
newCanonical.payload.sessions.push({id:'new-session',exercises:[]});
const editedCanonical=JSON.stringify(newCanonical);
post.edit(row=>{row.active.raw=editedCanonical;});
assert.equal((await post.open().inspect()).rollbackAllowed,false);
await assert.rejects(post.open().rollback({approvedSourceSha256:sourceSha256}),/rollback would lose/);
assert.equal(post.get().active.raw,editedCanonical);
assert.equal(post.get().journal.source.raw,raw);
console.log('V095_CANONICAL_MIGRATION_PASS: 8 interruption/restart cases, hash and semantic verification, owner/CAS guards, exact rollback and newer edit protection');
