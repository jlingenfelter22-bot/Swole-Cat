import assert from 'node:assert/strict';
import {createDurableWorkspaceProvenance} from '../src/connected/durable-workspace-provenance.mjs';
const env='workspace-test',key='receipt',a='owner-a',b='owner-b';
const events=new EventTarget(),data=new Map();
let actor=a,healthy=true,held=true,failRemove=false,failWrite=false,counter=0,hook=null,reviews=0;
let facts={ownerId:a,deviceId:'device-a',environmentId:env,snapshotDigest:'a'.repeat(64),lineageId:'lineage-a',storageHealthy:true,transitioning:false,pausedAfterErase:false};
const storage={getItem:k=>data.get(k)??null,setItem(k,v){if(failWrite)throw Error('write failure');data.set(k,v)},removeItem(k){if(failRemove)throw Error('remove failure');data.delete(k)}};
const options={storage,storageKey:key,environmentId:env,events,assertWriter(){if(!held)throw Error('no lease')},readFacts:()=>({...facts,storageHealthy:healthy}),readActor:()=>actor,makeBinding:()=> 'binding-'+(++counter),async verifySnapshot(f){reviews++;if(hook)await hook();return {verified:true,ownerId:f.ownerId,deviceId:f.deviceId,environmentId:f.environmentId,snapshotDigest:f.snapshotDigest,lineageId:f.lineageId,evidenceId:f.evidenceId??'review-1'}}};
const emit=name=>events.dispatchEvent(new Event(name));
let p=createDurableWorkspaceProvenance(options);
assert.equal(p.read(),null);await assert.rejects(p.resume());assert.equal(reviews,0);
const first=await p.review();assert.equal(first.ownerId,a);assert.equal(first.verified,true);
assert.deepEqual(Object.keys(JSON.parse(data.get(key))).sort(),['bindingId','deviceId','environmentId','evidenceId','lineageId','ownerId','snapshotDigest','version']);
p.close();p=createDurableWorkspaceProvenance(options);assert.equal(p.read(),null);
const restored=await p.resume();assert.notEqual(restored.bindingId,first.bindingId);assert.equal(restored.ownerId,a);
facts={...facts,snapshotDigest:'b'.repeat(64)};assert.equal(p.read(),null);await assert.rejects(p.resume());
const reviewed=await p.review();assert.notEqual(reviewed.bindingId,restored.bindingId);
actor=b;emit('identity:changed');assert.equal(p.read(),null);await assert.rejects(p.resume());
actor=a;emit('identity:changed');assert.equal(p.read(),null);await p.resume();
let release;const wait=new Promise(r=>release=r);hook=()=>wait;
const delayed=p.review();await Promise.resolve();actor=b;emit('identity:changed');actor=a;emit('identity:changed');release();
await assert.rejects(delayed);assert.equal(p.read(),null);hook=null;
await p.resume();held=false;assert.equal(p.read(),null);await assert.rejects(p.review());held=true;
await p.resume();p.invalidate();assert.equal(data.has(key),false);assert.equal(p.read(),null);
await p.review();failRemove=true;assert.throws(()=>p.invalidate());assert.equal(p.read(),null);await assert.rejects(p.resume());failRemove=false;p.invalidate();assert.equal(data.has(key),false);
failWrite=true;await assert.rejects(p.review());assert.equal(p.read(),null);failWrite=false;
await p.review();facts={...facts,lineageId:'replacement'};assert.equal(p.read(),null);await assert.rejects(p.resume());
await p.review();data.set(key,'not JSON');assert.equal(p.read(),null);await assert.rejects(p.resume());p.invalidate();
await p.review();healthy=false;assert.equal(p.read(),null);await assert.rejects(p.resume());healthy=true;
await p.resume();facts={...facts,transitioning:true};emit('connectedWorkspace:transition');facts={...facts,transitioning:false};assert.equal(p.read(),null);
await p.resume();p.close();assert.equal(p.read(),null);
console.log('CONNECTED_DURABLE_WORKSPACE_PROVENANCE_PASS');

 // Ordinary-save continuity: stable binding, no additional review, durable
 // pending marker before the exact private state write, no duplicate writes.
p=createDurableWorkspaceProvenance(options);
await p.resume();
const originalBinding=p.read().bindingId,originalReviews=reviews;
let writes=0;
const nextDigest='c'.repeat(64);
assert.equal(p.saveOrdinary(nextDigest,()=>{
 writes++;assert.equal(JSON.parse(data.get(key)).status,'pending-ordinary-save');
 assert.equal(p.read(),null);
 facts={...facts,snapshotDigest:nextDigest};
 return true;
}),true);
assert.equal(writes,1);assert.equal(reviews,originalReviews);
assert.equal(p.read().bindingId,originalBinding);
assert.equal(JSON.parse(data.get(key)).snapshotDigest,nextDigest);
p.close();p=createDurableWorkspaceProvenance(options);
assert.equal(p.read(),null);await p.resume();assert.equal(reviews,originalReviews+1);
 // Marker failure must not invoke private write.
failWrite=true;assert.throws(()=>p.saveOrdinary('d'.repeat(64),()=>{writes++;return true}));
assert.equal(writes,1);assert.equal(p.read(),null);failWrite=false;
await p.resume();
 // Private write commits, but receipt finalization fails: pending survives
 // restart, no automatic replay and no acceptance of a guessed digest.
assert.throws(()=>p.saveOrdinary('d'.repeat(64),()=>{
 writes++;facts={...facts,snapshotDigest:'d'.repeat(64)};failWrite=true;return true;
}));
assert.equal(writes,2);assert.equal(p.read(),null);
assert.equal(JSON.parse(data.get(key)).status,'pending-ordinary-save');
failWrite=false;p.close();p=createDurableWorkspaceProvenance(options);
await assert.rejects(p.resume());assert.equal(p.read(),null);
p.invalidate();await p.review();
 // Wrong digest or cross-account transition cannot finalize.
assert.throws(()=>p.saveOrdinary('e'.repeat(64),()=>{
 writes++;facts={...facts,snapshotDigest:'f'.repeat(64)};return true;
}));
assert.equal(p.read(),null);p.invalidate();await p.review();
assert.throws(()=>p.saveOrdinary('e'.repeat(64),()=>{
 writes++;facts={...facts,snapshotDigest:'e'.repeat(64)};actor=b;emit('identity:changed');actor=a;emit('identity:changed');return true;
}));
assert.equal(p.read(),null);assert.equal(writes,4);
p.invalidate();await p.review();
assert.throws(()=>p.saveOrdinary('a'.repeat(64),()=>{writes++;return false}));
assert.equal(writes,5);assert.equal(p.read(),null);
p.invalidate();await p.review();p.close();
console.log('CONNECTED_WORKSPACE_ORDINARY_SAVE_CONTINUITY_PASS');
