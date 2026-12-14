// Phase 00.2b: pure recovery contract, not connected to runtime/storage.
// A COMPLETE consistent owner snapshot is mandatory. Absence is not a tombstone.
// Fingerprints are test tokens standing for validated canonical payload hashes.
import assert from 'node:assert/strict';
const clone=x=>structuredClone(x);
const absent={kind:'absent'};
const tomb={kind:'deleted'};
const live=hash=>({kind:'live',hash});
const same=(a,b)=>a.kind===b.kind&&(a.kind!=='live'||a.hash===b.hash);
function valid(x){return x&&['absent','deleted','live'].includes(x.kind)&&(x.kind!=='live'||typeof x.hash==='string'&&x.hash.length>0)}
function reconcile({ownerId,epoch,local,baseline,pending,snapshot}){
  if(!ownerId||snapshot.ownerId!==ownerId||snapshot.epoch!==epoch||snapshot.complete!==true||!Number.isSafeInteger(snapshot.boundary)||snapshot.boundary<0)throw Error('unverified owner snapshot');
  const remote=new Map();
  for(const row of snapshot.records){
    if(row.ownerId!==ownerId||typeof row.key!=='string'||!row.key||remote.has(row.key)||!valid(row.value)||row.value.kind==='absent'||!Number.isSafeInteger(row.version)||row.version<1)throw Error('invalid snapshot record');
    remote.set(row.key,row);
  }
  const keys=new Set([...Object.keys(local),...Object.keys(baseline),...Object.keys(pending),...remote.keys()]);
  const actions=[];
  for(const key of keys){
    const l=Object.hasOwn(local,key)?local[key]:absent;
    const base=Object.hasOwn(baseline,key)?baseline[key]:absent;
    const row=remote.get(key);
    const r=row?.value||absent;
    if(!valid(l)||!valid(base))throw Error('invalid local value');
    const queued=Object.hasOwn(pending,key);
    // Lack of a row cannot prove a known remote record was deleted. Retain
    // local data and block mutation pending further investigation.
    if(!row&&base.kind!=='absent'){actions.push({key,kind:'conflict',reason:'missing_known_remote'});continue}
    if(same(l,r)){actions.push({key,kind:'acknowledge',version:row?.version??null});continue}
    // Local absence + no baseline + no pending intent permits recovering
    // a missed cloud record. Explicit pending edits/deletes take precedence.
    if(!queued&&same(l,base)){actions.push({key,kind:'apply_remote',value:clone(r),version:row?.version??null});continue}
    if(same(r,base)){
      // If the remote version changed while returning to the same contents,
      // do not silently rebase a queued mutation; require explicit review.
      const prior=pending[key];
      if(queued&&row&&prior.expectedVersion!==row.version){
        actions.push({key,kind:'conflict',reason:'version_changed'});continue
      }
      if(l.kind==='absent'){actions.push({key,kind:'conflict',reason:'unproven_local_deletion'});continue}
      actions.push({key,kind:'retain_local',expectedVersion:row?.version??null});continue
    }
    // No common baseline or both changed: never last-writer-wins.
    actions.push({key,kind:'conflict',reason:'divergent_or_unproven'});
  }
  return {ownerId,epoch,boundary:snapshot.boundary,actions};
}
const ownerId='owner-a',epoch=4;
const row=(key,value,version=1,owner=ownerId)=>({ownerId:owner,key,value,version});
const input={
 ownerId,epoch,
 local:{unchanged:live('old'),edited:live('local-new'),both:live('local'),deletedLocally:tomb,deletedRemotely:live('previous'),unknown:live('a'),localOnly:live('new'),missingKnown:live('keep'),same:live('equal'),aba:live('changed'),unprovenDelete:absent,queuedMissing:tomb},
 baseline:{unchanged:live('old'),edited:live('old'),both:live('base'),deletedLocally:live('prior'),deletedRemotely:live('previous'),missingKnown:live('keep'),same:live('old'),aba:live('base'),unprovenDelete:live('prior')},
 pending:{edited:{expectedVersion:2},both:{expectedVersion:1},deletedLocally:{expectedVersion:1},same:{expectedVersion:1},aba:{expectedVersion:1},queuedMissing:{expectedVersion:null}},
 snapshot:{ownerId,epoch,complete:true,boundary:200,records:[
  row('unchanged',live('new'),2),row('edited',live('old'),2),row('both',live('remote'),2),
  row('deletedLocally',live('prior')),row('deletedRemotely',tomb,2),row('unknown',live('b')),
  row('same',live('equal'),2),row('aba',live('base'),3),row('unprovenDelete',live('prior')),
  row('missed',live('recovered')),row('queuedMissing',live('remote'))]}
};
const original=clone(input);
const plan=reconcile(input), byKey=Object.fromEntries(plan.actions.map(x=>[x.key,x]));
assert.equal(byKey.missed.kind,'apply_remote');
assert.equal(byKey.unchanged.kind,'apply_remote');
assert.deepEqual(byKey.deletedRemotely.value,tomb);
assert.equal(byKey.edited.kind,'retain_local');
assert.equal(byKey.deletedLocally.kind,'retain_local');
assert.equal(byKey.localOnly.expectedVersion,null);
assert.equal(byKey.both.kind,'conflict');
assert.equal(byKey.unknown.kind,'conflict');
assert.equal(byKey.missingKnown.reason,'missing_known_remote');
assert.equal(byKey.same.kind,'acknowledge');
assert.equal(byKey.aba.reason,'version_changed');
assert.equal(byKey.unprovenDelete.reason,'unproven_local_deletion');
assert.equal(byKey.queuedMissing.kind,'conflict');
assert.deepEqual(input,original);
for(const bad of [
 {...input,snapshot:{...input.snapshot,complete:false}},
 {...input,snapshot:{...input.snapshot,ownerId:'owner-b'}},
 {...input,epoch:5},
 {...input,snapshot:{...input.snapshot,records:[...input.snapshot.records,row('foreign',live('secret'),1,'owner-b')]}},
 {...input,snapshot:{...input.snapshot,records:[...input.snapshot.records,row('missed',live('duplicate'))]}}
])assert.throws(()=>reconcile(bad));
console.log('CONNECTED_RECONCILIATION_MODEL_PASS: missed record, local edit, conflict, tombstone, unknown baseline, version change and owner boundary');
