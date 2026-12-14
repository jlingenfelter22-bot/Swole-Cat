import assert from 'node:assert/strict';
import {createSupabaseFriendsTransport,createSupabaseProfileTransport} from '../src/connected/supabase-profile-transport.mjs';
import {createFriendsFlow} from '../src/connected/friends-flow.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',pub='44444444-4444-4444-8444-444444444444',rid='55555555-5555-4555-8555-555555555555';
const origin='https://connected-friends-test.invalid',now=1700000000000;
let identity={ownerId:a,generation:'g1'},enabled=true,override=null,hook=null,calls=[],row=null,blocks=[];
const token=(owner=a,claims={})=>[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:owner,iss:origin+'/auth/v1',session_id:sid,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:now/1000+60,...claims})).toString('base64url'),'fixtureSignature'].join('.');
const peer={publicId:pub,handle:'bravo'};
const ctx=()=>({...identity});
const cfg={providerUrl:origin,publishableKey:'sb_publishable_fixture',getIdentity:ctx,now:()=>now,isEnabled:()=>enabled,
 readSession:async()=>override??{user:{id:identity.ownerId},access_token:token(identity.ownerId)},
 fetchImpl:async(url,options)=>{
  const route=url.pathname.split('/').at(-1),body=JSON.parse(options.body);calls.push({route,body,options});
  if(hook)return hook(route,body,options);
  if(route==='friends')return Response.json(row?[row]:[]);
  if(route==='own_blocks')return Response.json(blocks);
  if(route==='find_handle')return Response.json(blocks.length?null:peer);
  if(route==='request_friend'){row={requestId:rid,revision:1,status:'pending',direction:'outgoing',profile:peer};return Response.json(row)}
  if(route==='respond_friend'){row=null;return Response.json({status:'cancelled'})}
  if(route==='block_friend'){row=null;blocks=[peer];return Response.json(true)}
  if(route==='unblock_friend'){blocks=[];return Response.json(true)}
  throw Error('unexpected route');
 }};
const t=createSupabaseFriendsTransport(cfg),f=createFriendsFlow({getIdentity:ctx,transport:t});
assert.deepEqual(Object.keys(createSupabaseProfileTransport(cfg)),['mine','create','update','participation','find']);
assert.equal(await f.refresh(),true);
assert.equal(await f.search('@Bravo',f.getState().view),true);
assert.equal(await f.add(pub,f.getState().view),true);
assert.equal(f.getState().rows[0].status,'pending');
assert.deepEqual(calls.find(x=>x.route==='request_friend').body,{p_public_id:pub});
assert.equal(await f.respond(rid,'cancel',f.getState().view),true);
assert.deepEqual(calls.find(x=>x.route==='respond_friend').body,{p_request:rid,p_revision:1,p_action:'cancel'});
assert.equal(await f.search('bravo',f.getState().view),true);
assert.equal(await f.block(pub,f.getState().view),true);
assert.equal(f.getState().blocked.length,1);
assert.equal(await f.unblock(pub,f.getState().view),true);
assert.deepEqual(f.getState().blocked,[]);
for(const c of calls){assert.equal(c.options.headers.Authorization,'Bearer '+token());assert.equal(c.options.headers['Content-Profile'],'connected_identity_api');assert.equal(c.options.redirect,'error');assert.equal(c.options.credentials,'omit');assert.equal(c.options.cache,'no-store');assert(!('ownerId' in c.body));}
let n=calls.length;
assert.throws(()=>t.request(ctx(),'not-a-uuid'),{code:'22023'});
assert.throws(()=>t.respond(ctx(),{requestId:rid,revision:1,action:'accept',ownerId:a}),{code:'22023'});
assert.equal(calls.length,n);
enabled=false;await assert.rejects(t.list(ctx()),{code:'42501'});assert.equal(calls.length,n);enabled=true;
override={user:{id:a},access_token:token(b)};
await assert.rejects(t.block(ctx(),pub),{code:'42501'});assert.equal(calls.length,n);override=null;
hook=async()=>Response.json({code:'PT409'},{status:409});await assert.rejects(t.respond(ctx(),{requestId:rid,revision:1,action:'accept'}),{code:'40001'});
hook=async()=>Response.json([{requestId:rid,revision:1,status:'pending',direction:'incoming',profile:{...peer,ownerId:b}}]);await assert.rejects(t.list(ctx()),{code:'UNCONFIRMED'});
hook=async()=>Response.json([{...peer},{...peer,publicId:pub.toUpperCase()}]);await assert.rejects(t.listBlocked(ctx()),{code:'UNCONFIRMED'});
hook=async()=>Response.json({status:'removed'});await assert.rejects(t.respond(ctx(),{requestId:rid,revision:1,action:'cancel'}),{code:'UNCONFIRMED'});
hook=async()=>Response.json(false);await assert.rejects(t.block(ctx(),pub),{code:'UNCONFIRMED'});
hook=async()=>{throw Error('lost response')};n=calls.length;await assert.rejects(t.request(ctx(),pub),{code:'UNCONFIRMED'});assert.equal(calls.length,n+1);
const old=ctx();hook=async()=>{identity={ownerId:b,generation:'g2'};return Response.json([])};
await assert.rejects(t.list(old),{code:'STALE_IDENTITY'});
n=calls.length;await assert.rejects(t.unblock(old,pub),{code:'STALE_IDENTITY'});assert.equal(calls.length,n);
console.log('CONNECTED_SUPABASE_FRIENDS_TRANSPORT_PASS');
