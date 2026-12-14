// Actual Friends controller and request adapter on real disposable Data API.
// Logical HTTPS origin maps only fixed RPCs to the guarded local fixture.
import {readFileSync} from 'node:fs';
import {createSupabaseFriendsTransport,createSupabaseProfileTransport} from '../src/connected/supabase-profile-transport.mjs';
import {createFriendsFlow} from '../src/connected/friends-flow.mjs';
const need=(v,l)=>{if(!v)throw Error(l)};
async function main(){
 need(process.env.GITHUB_ACTIONS==='true'&&process.env.CONNECTED_REAL_TRANSPORT_PROOF==='1','disposable CI only');
 const input=JSON.parse(readFileSync(0,'utf8')),origin='https://connected-proof.invalid';
 need(input.base==='http://127.0.0.1:54321'&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(input.key),'exact local provider');
 const routes=new Set(['create_profile','friends','own_blocks','find_handle','request_friend','respond_friend','block_friend','unblock_friend']);
 let current={ownerId:input.a.owner,generation:'a:1'},session={user:{id:input.a.owner},access_token:input.a.token},count=0;
 const ctx=()=>({...current});
 const switchTo=(actor,generation)=>{current={ownerId:actor.owner,generation};session={user:{id:actor.owner},access_token:actor.token}};
 const cfg={providerUrl:origin,publishableKey:input.key,getIdentity:ctx,readSession:async()=>session,isEnabled:()=>true,
 fetchImpl:async(url,o)=>{
  need(url.origin===origin&&!url.search&&!url.hash&&url.pathname.startsWith('/rest/v1/rpc/')&&routes.has(url.pathname.slice('/rest/v1/rpc/'.length)),'fixed routes');
  need(o.method==='POST'&&o.redirect==='error'&&o.credentials==='omit'&&o.headers.apikey===input.key&&o.headers['Content-Profile']==='connected_identity_api','wire constraints');
  count++;return fetch(input.base+url.pathname,o);
 }};
 const p=createSupabaseProfileTransport(cfg),t=createSupabaseFriendsTransport(cfg),f=createFriendsFlow({getIdentity:ctx,transport:t});
 const pa=await p.create(ctx(),{handle:'friends_wire_a',optIn:true,discoverable:true});
 switchTo(input.b,'b:1');const pb=await p.create(ctx(),{handle:'friends_wire_b',optIn:true,discoverable:true});
 switchTo(input.a,'a:2');need(await f.refresh(),'A refresh');
 need(await f.search('friends_wire_b',f.getState().view),'find B');need(await f.add(pb.publicId,f.getState().view),'request B');
 const row=f.getState().rows[0];need(row?.status==='pending'&&row.direction==='outgoing','outgoing row');
 const old=ctx(),oldView=f.getState().view;
 switchTo(input.b,'b:2');f.identityChanged();const n=count;
 need(!await f.respond(row.requestId,'cancel',oldView)&&count===n,'stale view no request');
 need(await f.refresh(),'B refresh');need(f.getState().rows[0]?.direction==='incoming','incoming row');
 need(await f.respond(row.requestId,'accept',f.getState().view),'explicit accept');
 need(f.invitationCandidates()[0]?.publicId===pa.publicId,'accepted candidate B');
 switchTo(input.a,'a:3');need(await f.refresh(),'A refresh accepted');
 need(f.invitationCandidates()[0]?.publicId===pb.publicId,'accepted candidate A');
 need(await f.block(pb.publicId,f.getState().view),'block B');need(f.invitationCandidates().length===0&&f.getState().blocked[0]?.publicId===pb.publicId,'block state');
 switchTo(input.b,'b:3');need(await f.refresh()&&f.getState().rows.length===0,'B hidden relationship');
 need(await f.search('friends_wire_a',f.getState().view)&&f.getState().result===null,'B cannot discover A');
 switchTo(input.a,'a:4');need(await f.refresh(),'A block refresh');need(await f.unblock(pb.publicId,f.getState().view),'unblock');
 need(f.getState().rows.length===0&&f.getState().blocked.length===0,'no resurrected friendship');
 let denied=false;const m=count;try{await t.list(old)}catch(e){denied=e.code==='STALE_IDENTITY'}need(denied&&count===m,'stale owner fenced');
 console.log('CONNECTED_REAL_JS_FRIENDS_FLOW_PASS');
}
main().catch(()=>{console.error('Connected real Friends flow proof failed (details withheld)');process.exitCode=1});
