// Test-only bridge: exercise the unchanged production transport against actual
// disposable PostgREST. HTTP loopback is NOT a production HTTPS acceptance test.
import {readFileSync} from 'node:fs';
import {createSupabaseProfileTransport} from '../src/connected/supabase-profile-transport.mjs';
const need=(ok,label)=>{if(!ok)throw Error(label)};
const origin='https://connected-proof.invalid';
const routes=new Set(['mine','create_profile','update_profile','set_participation','find_handle']);
async function main(){
 need(process.env.GITHUB_ACTIONS==='true' && process.env.CONNECTED_REAL_TRANSPORT_PROOF==='1','disposable CI only');
 const input=JSON.parse(readFileSync(0,'utf8'));
 need(input.base==='http://127.0.0.1:54321','exact local API');
 need(/^sb_publishable_[A-Za-z0-9_-]+$/.test(input.key),'actual local publishable key required');
 const {a,b}=input;
 let current={ownerId:a.owner,generation:'a:1'},session={user:{id:a.owner},access_token:a.token},enabled=true,requests=0;
 const ctx=()=>({...current});
 function switchTo(actor,generation){current={ownerId:actor.owner,generation};session={user:{id:actor.owner},access_token:actor.token}}
 async function fetchImpl(url,options){
  need(url.origin===origin && !url.search && !url.hash && !url.username && !url.password,'exact logical origin');
  need(url.pathname.startsWith('/rest/v1/rpc/') && routes.has(url.pathname.slice('/rest/v1/rpc/'.length)),'fixed RPC route');
  need(options.method==='POST' && options.redirect==='error' && options.credentials==='omit','request constraints');
  need(options.headers.apikey===input.key && options.headers['Content-Profile']==='connected_identity_api' && options.headers['Accept-Profile']==='connected_identity_api','actual provider key and API schema');
  requests++;
  return fetch(input.base+url.pathname,options);
 }
 const transport=createSupabaseProfileTransport({providerUrl:origin,publishableKey:input.key,getIdentity:ctx,readSession:async()=>session,isEnabled:()=>enabled,fetchImpl});
 async function rejects(code,action){try{await action()}catch(e){need(e.code===code,'unexpected normalized error');return}throw Error('unexpected success')}
 enabled=false;await rejects('42501',()=>transport.mine(ctx()));need(requests===0,'disabled no network');enabled=true;
 const mine=await transport.mine(ctx());need(mine.eligible===true && mine.profile===null,'fresh A profile');
 const pa=await transport.create(ctx(),{handle:'wire_alpha',optIn:true,discoverable:false});
 need(pa.handle==='wire_alpha' && pa.discoverable===false,'A creation');
 const old=ctx();switchTo(b,'b:1');const before=requests;
 await rejects('STALE_IDENTITY',()=>transport.mine(old));need(requests===before,'old context no network');
 need((await transport.mine(ctx())).profile===null,'B isolated');
 await rejects('P1001',()=>transport.create(ctx(),{handle:'wire_alpha',optIn:true,discoverable:true}));
 const pb=await transport.create(ctx(),{handle:'wire_bravo',optIn:true,discoverable:true});
 need(await transport.find(ctx(),'wire_alpha')===null,'private A hidden');
 switchTo(a,'a:2');need((await transport.find(ctx(),'wire_bravo'))?.publicId===pb.publicId,'B discoverable');
 const edited=await transport.update(ctx(),{expectedRevision:pa.revision,discoverable:true});
 await rejects('40001',()=>transport.update(ctx(),{expectedRevision:pa.revision,discoverable:false}));
 need((await transport.mine(ctx())).profile.revision===edited.revision,'stale conflict leaves profile unchanged');
 const disabled=await transport.participation(ctx(),{expectedRevision:edited.revision,enabled:false});
 need(!disabled.optedIn && !disabled.discoverable,'opt-out hides profile');
 switchTo(b,'b:2');need(await transport.find(ctx(),'wire_alpha')===null,'B cannot discover opted-out A');
 const saved=session;session={user:{id:b.owner},access_token:a.token};const n=requests;
 await rejects('42501',()=>transport.mine(ctx()));need(requests===n,'foreign token rejected before HTTP');
 session=saved;
 const parts=b.token.split('.');parts[2]=(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);
 session={user:{id:b.owner},access_token:parts.join('.')};
 await rejects('42501',()=>transport.mine(ctx()));need(requests===n+1,'bad signature rejected by actual provider');
 session=saved;need((await transport.mine(ctx())).profile.publicId===pb.publicId,'valid token positive control');
 console.log('CONNECTED_REAL_JS_PROFILE_TRANSPORT_PASS');
}
main().catch(()=>{console.error('Connected real JavaScript transport proof failed (details withheld)');process.exitCode=1});
