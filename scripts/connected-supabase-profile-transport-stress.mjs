import assert from 'node:assert/strict';
import {createSupabaseProfileTransport} from '../src/connected/supabase-profile-transport.mjs';
import {createProfileFlow} from '../src/connected/profile-flow.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',pub='44444444-4444-4444-8444-444444444444';
const origin='https://connected-test.invalid',time=1700000000000;
let identity={ownerId:a,generation:'g1'},enabled=true,calls=[],sessionOverride=null,readHook=null,fetchHook=null;
const token=(owner=a,over={})=>[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:sid,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:time/1000+60,...over})).toString('base64url'),'fixtureSignature'].join('.');
let record=null;
const config={providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity:()=>identity,now:()=>time,readSession:async()=>{if(readHook)await readHook();return sessionOverride??{user:{id:identity.ownerId},access_token:token(identity.ownerId)}},fetchImpl:async(url,opts)=>{
 const body=JSON.parse(opts.body);calls.push({url:String(url),opts,body});
 if(fetchHook)return fetchHook(url,opts);
 const route=url.pathname.split('/').at(-1);
 if(route==='mine')return Response.json({eligible:true,profile:record});
 if(route==='create_profile'){record={publicId:pub,handle:body.p_handle,optedIn:true,discoverable:body.p_discoverable,revision:1};return Response.json(record)}
 if(route==='update_profile'){record={...record,discoverable:body.p_discoverable,revision:record.revision+1};return Response.json(record)}
 if(route==='set_participation'){record={...record,optedIn:body.p_enabled,discoverable:false,revision:record.revision+1};return Response.json(record)}
 if(route==='find_handle')return Response.json({publicId:pub,handle:body.p_handle});
 throw Error('unexpected route');
}};
const blocked=createSupabaseProfileTransport(config);
await assert.rejects(blocked.mine(identity),{code:'42501'});assert.equal(calls.length,0);
const t=createSupabaseProfileTransport({...config,isEnabled:()=>enabled});
assert.throws(()=>createSupabaseProfileTransport({...config,providerUrl:'http://example.com'}));
assert.throws(()=>createSupabaseProfileTransport({...config,publishableKey:'sb_secret_fixture'}));
const flow=createProfileFlow({getIdentity:()=>identity,transport:t});
assert.equal(await flow.refresh(),true);assert.equal(flow.getState().phase,'create');
assert.equal(await flow.create({handle:'@Jake',optIn:true,discoverable:false}),true);
assert.equal(flow.getState().profile.handle,'jake');
assert.equal(await flow.update({discoverable:true}),true);
assert.equal(await flow.setParticipation(false),true);
assert.equal(flow.getState().phase,'disabled');
assert.equal(await flow.setParticipation(true),true);
assert.deepEqual(await t.find(identity,'@Jake'),{publicId:pub,handle:'jake'});
assert.deepEqual(calls.find(c=>c.url.endsWith('/create_profile')).body,{p_handle:'jake',p_opt_in:true,p_discoverable:false});
assert.deepEqual(calls.find(c=>c.url.endsWith('/update_profile')).body,{p_revision:1,p_discoverable:true});
for(const c of calls){assert.equal(c.opts.headers['Content-Profile'],'connected_identity_api');assert.equal(c.opts.headers['Accept-Profile'],'connected_identity_api');assert.equal(c.opts.headers.Authorization,'Bearer '+token());assert.equal(c.opts.redirect,'error');assert.equal(c.opts.credentials,'omit');assert.equal(c.opts.cache,'no-store');assert(!('ownerId' in c.body));}
let count=calls.length;
for(const over of [{iss:'https://wrong.invalid/auth/v1'},{sub:b},{exp:time/1000-1},{aud:'other'},{is_anonymous:true},{role:'anon'},{session_id:null}]){
 sessionOverride={user:{id:a},access_token:token(a,over)};await assert.rejects(t.mine(identity),{code:'42501'});assert.equal(calls.length,count);
}
sessionOverride={user:{id:b},access_token:token(a)};await assert.rejects(t.mine(identity),{code:'42501'});
sessionOverride=null;
const old={...identity};
readHook=async()=>{identity={ownerId:b,generation:'g2'}};
await assert.rejects(t.mine(old),{code:'STALE_IDENTITY'});assert.equal(calls.length,count);
readHook=null;identity={ownerId:a,generation:'g3'};
fetchHook=async()=>{identity={ownerId:b,generation:'g4'};return Response.json({eligible:true,profile:record})};
await assert.rejects(t.mine({...identity}),{code:'STALE_IDENTITY'});
identity={ownerId:a,generation:'g5'};
fetchHook=async()=>Response.json({code:'PT409'},{status:409});
await assert.rejects(t.update(identity,{expectedRevision:1,discoverable:false}),{code:'40001'});
fetchHook=async()=>Response.json({eligible:true,profile:{...record,ownerId:a}});
await assert.rejects(t.mine(identity),{code:'UNCONFIRMED'});
fetchHook=async()=>{throw Error('network failure')};
count=calls.length;await assert.rejects(t.mine(identity),{code:'UNCONFIRMED'});assert.equal(calls.length,count+1);
enabled=false;count=calls.length;await assert.rejects(t.mine(identity),{code:'42501'});assert.equal(calls.length,count);
console.log('CONNECTED_SUPABASE_PROFILE_TRANSPORT_PASS');
