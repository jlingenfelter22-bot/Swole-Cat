import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {createGuardedSessionRuntime} from '../src/connected/guarded-session-runtime.mjs';
import {encodePlanSlot} from '../src/connected/measurement.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const origin='https://guarded-session.invalid',now=1700000000000;
let t={ownerId:id(1),generation:'g1'},enabled=false,writer=true,eligible=true,refreshes=0,requests=[],held=null,loss=true;
const peer={publicId:id(2),handle:'training_buddy'};
const profile={getIdentity:()=>t&&({...t}),flow:{getState:()=>({phase:'profile',busy:false,eligible,profile:{optedIn:true}}),async refresh(){refreshes++;if(held)await held;return true}},async readSession(ctx){
 assert.deepEqual(ctx,t);
 const token=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:ctx.ownerId,iss:origin+'/auth/v1',session_id:id(3),role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+100})).toString('base64url'),'signature'].join('.');
 return {user:{id:ctx.ownerId},access_token:token};
}};
const slots=[encodePlanSlot({slotId:'bench',exerciseId:'lib_0',loadType:'external',measurement:'reps',workingSets:3,min:8,max:12,valueUnit:'reps'})];
let lineage='lineage-a';
const options={profile,readWorkspaceLineage:()=>t&&({ownerId:t.ownerId,deviceId:'device-'+t.ownerId,lineageId:lineage}),assertWriter:()=>{if(!writer)throw Error('Writer lost')},isEnabled:()=>enabled,indexedDB,environmentId:'fixture',providerUrl:origin,publishableKey:'sb_publishable_fixture',core:{},getWorkoutId:()=>null,hasActiveWorkout:()=>false,now:()=>now,makeOperationId:()=>id(4),fetchImpl:async(url,o)=>{
 const route=url.pathname.split('/').at(-1),p=JSON.parse(o.body);requests.push({route,p});
 if(route==='workout_lobbies')return Response.json([]);
 if(route==='friends')return Response.json([{requestId:id(5),revision:2,status:'accepted',direction:'outgoing',profile:peer}]);
 if(route==='invite_workout'){if(loss)throw Error('lost');return Response.json({lobbyId:id(6),revision:1,status:'pending',direction:'outgoing',expiresAt:'2026-12-11T20:00:00Z',peer})}
 throw Error('Unexpected route');
}};
let runtime=createGuardedSessionRuntime(options);
try{
 assert.equal(await runtime.activate(),false);assert.equal(refreshes,0);assert.equal(runtime.getIdentity(),null);
 enabled=true;writer=false;assert.equal(await runtime.activate(),false);assert.equal(requests.length,0);
 writer=true;eligible=false;assert.equal(await runtime.activate(),false);eligible=true;
 assert(await runtime.activate());const a=runtime.getIdentity(),flow=runtime.getLifecycle();
 assert.equal((await flow.prestart.inspect(a)).status,'ready');
 await assert.rejects(flow.prestart.invite(a,peer.publicId,slots),{code:'UNCONFIRMED'});
 assert.equal((await flow.prestart.inspect(a)).operationId,id(4));const original=requests.at(-1);
 // Even the same owner and unchanged profile generation cannot recover
 // an unresolved command after a replacement changes the workspace lineage.
 lineage='replacement-a';assert.equal(runtime.getIdentity(),null);
 assert.equal(await runtime.activate(),false);const count=requests.length;
 await assert.rejects(flow.prestart.retryInvite(a,id(4)));assert.equal(requests.length,count);
 // The old verified lineage can still recover its exact pending command.
 lineage='lineage-a';
 runtime.close();t={...t,generation:'g2'};runtime=createGuardedSessionRuntime(options);
 assert(await runtime.activate());const b=runtime.getIdentity(),next=runtime.getLifecycle();
 assert.notEqual(a.generation,b.generation);assert.equal((await next.prestart.inspect(b)).status,'invite-unconfirmed');
 loss=false;await next.prestart.retryInvite(b,id(4));assert.deepEqual(requests.at(-1),original);
 // Once all commands are settled a new verified lineage can bind.
 lineage='replacement-a';runtime.invalidate();assert(await runtime.activate());
 assert.equal((await runtime.getLifecycle().prestart.inspect(runtime.getIdentity())).status,'ready');
 t={ownerId:id(7),generation:'g3'};runtime.invalidate();assert.equal(runtime.getLifecycle(),null);
 assert(await runtime.activate());const c=runtime.getIdentity();assert.equal((await runtime.getLifecycle().prestart.inspect(c)).status,'ready');
 await assert.rejects(next.prestart.list(b));
 runtime.invalidate();let release;held=new Promise(r=>release=r);const delayed=runtime.activate();runtime.invalidate();release();held=null;
 assert.equal(await delayed,false);assert.equal(runtime.getIdentity(),null);
 assert(await runtime.activate());
 // Mid-activation lineage change is fenced even without an identity event.
 runtime.invalidate();let resume;held=new Promise(r=>resume=r);const changing=runtime.activate();lineage='replacement-b';resume();held=null;
 assert.equal(await changing,false);assert.equal(runtime.getIdentity(),null);assert(await runtime.activate());
 enabled=false;runtime.flagChanged();assert.equal(runtime.getIdentity(),null);
 console.log('CONNECTED_GUARDED_SESSION_RUNTIME_PASS');
}finally{runtime.close()}
