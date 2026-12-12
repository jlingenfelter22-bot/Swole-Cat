import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {installGuardedConnectedOnboarding} from '../src/connected/guarded-onboarding.mjs';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',pid='44444444-4444-4444-8444-444444444444';
const providerUrl='https://onboarding.invalid',publishableKey='sb_publishable_fixture',environmentId='onboarding-fixture',time=1700000000000;
const hash=x=>createHash('sha256').update(x).digest('hex'),data=new Map([['overload_v3','private-snapshot']]),events=new EventTarget();
let enabled=false,actor=owner,held=true,consent=false,reads=0,calls=0,ids=0,record=null,confirmations=0,denyContinuation=false,unsynced=false;
const records=['profile','settings','favorites','exercise_preferences','bodyweight','app_state'].map(type=>({type,id:'singleton',hash:hash(type)}));
const token=()=>[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:actor,iss:providerUrl+'/auth/v1',session_id:sid,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:time/1000+60})).toString('base64url'),'fixtureSignature'].join('.');
const services={
 storage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},
 cloudConfig:{read:()=>({configured:true,provider:'supabase',supabaseUrl:providerUrl,supabasePublishableKey:publishableKey})},
 identity:{snapshot:()=>({signedIn:!!actor,status:actor?'signed_in':'signed_out',configured:true,providerReady:true,user:actor?{id:actor}:null})},
 cloudSync:{connectedDigestSerialized:hash,connectedWorkspaceFacts:()=>({ownerId:owner,deviceId:'device-a',storageHealthy:true,transitioning:false,pausedAfterErase:false,lastSyncAt:'2026-12-08T00:00:00Z'}),readConnectedReviewCandidate:()=>unsynced?null:({ownerId:owner,deviceId:'device-a',snapshotDigest:hash(data.get('overload_v3')),records:structuredClone(records)}),async readConnectedReviewPage({ownerId,afterSeq,limit}){reads++;assert.equal(ownerId,owner);return records.map((x,i)=>({...x,ownerId,seq:i+1,deleted:false})).filter(x=>x.seq>afterSeq).slice(0,limit)}},
 identityProviderLoader:{provider:'supabase',async readConnectedSession(){return {user:{id:actor},access_token:token()}}}
};
const runtime={events,getService:n=>services[n]??null,registerService(n,s){services[n]=s;return s}};
const options={runtime,environmentId,providerUrl,publishableKey,isEnabled:()=>enabled,assertWriter(){if(!held)throw Error('no writer')},confirmOwnership:async()=>{confirmations++;return consent},makeId:()=> 'id-'+(++ids),now:()=>time,fetchImpl:async(url,opts)=>{
 calls++;const p=JSON.parse(opts.body),route=url.pathname.split('/').at(-1);
 if(route==='mine'){if(denyContinuation)return Response.json({code:'42501'},{status:403});return Response.json({eligible:true,profile:record})}
 if(route==='create_profile'){record={publicId:pid,handle:p.p_handle,optedIn:true,discoverable:p.p_discoverable,revision:1};return Response.json(record)}
 if(route==='update_profile'){record={...record,discoverable:p.p_discoverable,revision:record.revision+1};return Response.json(record)}
 if(route==='find_handle')return Response.json({publicId:pid,handle:p.p_handle});
 if(route==='set_participation'){record={...record,optedIn:p.p_enabled,discoverable:false,revision:record.revision+1};return Response.json(record)}
 throw Error('unexpected RPC');
}};
let app=installGuardedConnectedOnboarding(options);
assert.equal(app.status().phase,'unavailable');assert.equal(await app.verify(),false);assert.equal(reads,0);assert.equal(calls,0);
enabled=true;app.flagChanged();assert.equal(app.status().phase,'workspace-review');assert.equal(await app.open(),false);assert.equal(confirmations,0);
assert.equal(await app.create({handle:'jake',optIn:true,discoverable:false}),false);
assert.equal(await app.verify(),false);assert.equal(confirmations,1);assert.equal(reads,0);
consent=true;assert.equal(await app.verify(),true);assert.equal(app.status().profile.phase,'create');assert.equal(confirmations,2);
assert.equal(await app.create({handle:'Jake',optIn:true,discoverable:false}),true);assert.equal(app.status().profile.profile.handle,'jake');
assert.equal(await app.privacy(true),true);assert.equal(app.status().profile.profile.discoverable,true);
assert.deepEqual(await app.find('jake'),{publicId:pid,handle:'jake'});
assert.equal(await app.participation(false),true);await assert.rejects(app.find('jake'));
assert.equal(await app.participation(true),true);
const receipt=JSON.parse(data.get('swolecat-connected-workspace-review-v1'));
assert.equal(services.connectedWorkspaceLifecycle.writeOrdinary('logged-set',()=>{data.set('overload_v3','logged-set');return true}),true);
assert.equal(JSON.parse(data.get('swolecat-connected-workspace-review-v1')).bindingId,receipt.bindingId);
const marker=JSON.parse(data.get('swolecat-connected-lineage-v1')),reviewReads=reads;
actor=null;events.dispatchEvent(new Event('identity:changed'));assert.equal(app.status().phase,'sign-in-required');
unsynced=true;
assert.equal(services.connectedWorkspaceLifecycle.writeOrdinary('offline-set',()=>{data.set('overload_v3','offline-set');return true}),true);
const detached=JSON.parse(data.get('swolecat-connected-workspace-review-v1'));
assert.equal(detached.snapshotDigest,hash('offline-set'));assert.equal(detached.continuity,true);assert.equal(detached.lineageId,marker.lineageId);
assert.equal(detached.evidenceId,receipt.evidenceId);assert.equal(await app.open(),false);assert.equal(reads,reviewReads);
app.close();app=installGuardedConnectedOnboarding(options);
actor=owner;events.dispatchEvent(new Event('identity:changed'));denyContinuation=true;
assert.equal(await app.open(),false);assert.equal(await app.verify(),false);
assert.deepEqual(JSON.parse(data.get('swolecat-connected-workspace-review-v1')),detached);
assert.deepEqual(JSON.parse(data.get('swolecat-connected-lineage-v1')),marker);
denyContinuation=false;assert.equal(await app.open(),true);assert.equal(app.status().profile.phase,'profile');assert.equal(confirmations,2);assert.equal(reads,reviewReads);
const resumed=JSON.parse(data.get('swolecat-connected-workspace-review-v1'));assert.notEqual(resumed.bindingId,receipt.bindingId);assert.equal(resumed.lineageId,marker.lineageId);assert.equal(resumed.evidenceId,receipt.evidenceId);
unsynced=false;
const before=calls;services.connectedWorkspaceLifecycle.beforeReplacement('restore');data.set('overload_v3','replacement');
assert.equal(app.status().phase,'workspace-review');assert.equal(await app.open(),false);assert.equal(calls,before);
actor=other;events.dispatchEvent(new Event('identity:changed'));assert.equal(await app.verify(),false);assert.equal(calls,before);
held=false;assert.equal(app.status().phase,'unavailable');assert.equal(await app.verify(),false);held=true;
app.close();assert.equal(services.connectedWorkspaceLifecycle,null);
console.log('CONNECTED_GUARDED_ONBOARDING_COMPOSITION_PASS');
