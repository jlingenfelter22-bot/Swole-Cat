import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {chromium} from 'playwright';
import {createGuardedCoreBoot,CORE_WRITER_LOCK} from '../src/connected/core-writer-bootstrap.mjs';
// Fault injection independent of Chromium.
let starts=0,installs=0;
const noLocks=createGuardedCoreBoot({locks:null,installGuard(){installs++},startCore(){starts++}});
assert.equal(await noLocks.boot(),'unsupported');assert.equal(starts,0);assert.equal(installs,0);
await assert.rejects(noLocks.boot());
const busy=createGuardedCoreBoot({locks:{request(name,options,cb){assert.equal(name,CORE_WRITER_LOCK);assert.equal(options.ifAvailable,true);return Promise.resolve(cb(null))}},installGuard(){installs++},startCore(){starts++}});
assert.equal(await busy.boot(),'writer-busy');assert.equal(starts,0);assert.equal(installs,0);
const root=process.cwd(),index=await fs.readFile('www/index.html','utf8');
const shell=index.replace('<script src="./app.js"></script>','<script type="module" src="/dev/connected/guarded-core-preview.mjs"></script>');
assert.notEqual(shell,index);assert(!shell.includes('<script src="./app.js"></script>'));
const server=http.createServer(async(req,res)=>{
 try{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/www/guarded-core.html'){res.setHeader('Content-Type','text/html');res.end(shell);return}
  if(pathname!=='/src/measurement/canonical-load.mjs'&&!/^\/(www\/|src\/connected\/|dev\/connected\/)/.test(pathname))throw Error('Not fixture resource');
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep))throw Error('Outside fixture');
  const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));
 }catch{res.statusCode=404;res.end('Not found')}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser,context;
try{
 browser=await chromium.launch({headless:true});
 context=await browser.newContext({serviceWorkers:'block'});
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 const open=async()=>{
  const p=await context.newPage();p.on('dialog',d=>d.accept());
  await p.goto(origin+'/www/guarded-core.html');
  await p.waitForFunction(()=>!!window.guardedCoreStatus);
  return p;
 };
 const p=await open();assert.equal(await p.evaluate(()=>guardedCoreStatus),'ready');
 await p.evaluate(()=>{state.ui.onboardingDone=true;state.profile.name='Guarded fixture';if(!save())throw Error('fixture save failed')});
 const raw=await p.evaluate(()=>localStorage.getItem('overload_v3'));
 assert.equal(JSON.parse(raw).profile.name,'Guarded fixture');
 const q=await open();assert.equal(await q.evaluate(()=>guardedCoreStatus),'writer-busy');
 assert.equal(await q.evaluate(()=>typeof window.SwoleCatRuntime),'undefined');
 assert.equal(await q.evaluate(()=>localStorage.getItem('overload_v3')),raw);
 assert.match(await q.getByRole('status').textContent(),/Swole Cat is already open/);
 await q.close();await p.close();
 const r=await open();assert.equal(await r.evaluate(()=>guardedCoreStatus),'ready');
 assert.equal(await r.evaluate(()=>state.profile.name),'Guarded fixture');
 assert.equal(await r.evaluate(()=>JSON.parse(localStorage.getItem('overload_v3')).profile.name),'Guarded fixture');

 // Mount actual composed onboarding UI on the real guarded core, with
 // synthetic account/cloud adapters only. All external network is blocked.
 await r.evaluate(async()=>{
  closeModal();
  const {mountGuardedProfilePreview}=await import('/dev/connected/guarded-profile-preview.mjs');
  const rt=window.SwoleCatRuntime,original=rt.getService('cloudSync');
  const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',pid='44444444-4444-4444-8444-444444444444';
  const providerUrl='https://onboarding.invalid',publishableKey='sb_publishable_fixture',time=1700000000000;
  let actor=owner,enabled=true,socialEnabled=false,profile=null,held=null,relation=null,blocks=[];
  const peer={publicId:'55555555-5555-4555-8555-555555555555',handle:'training_buddy'},rid='66666666-6666-4666-8666-666666666666';
  const calls={mine:0,create:0,review:0,find:0,social:0,mutations:0};
  const records=['profile','settings','favorites','exercise_preferences','bodyweight','app_state'].map(type=>({type,id:'singleton',hash:original.connectedDigestSerialized(type)}));
  const b64=s=>btoa(s).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const token=()=>[b64('{}'),b64(JSON.stringify({sub:actor,iss:providerUrl+'/auth/v1',session_id:sid,role:'authenticated',aud:'authenticated',is_anonymous:false,exp:time/1000+60})),'fixtureSignature'].join('.');
  rt.registerService('cloudConfig',{read:()=>({configured:true,provider:'supabase',supabaseUrl:providerUrl,supabasePublishableKey:publishableKey})});
  rt.registerService('identity',{snapshot:()=>({signedIn:!!actor,status:actor?'signed_in':'signed_out',configured:true,providerReady:true,user:actor?{id:actor}:null}),canUseCloud:()=>false});
  rt.registerService('identityProviderLoader',{provider:'supabase',async readConnectedSession(){return {user:{id:actor},access_token:token()}}});
  rt.registerService('cloudSync',{...original,
   connectedWorkspaceFacts:()=>({ownerId:owner,deviceId:'device-a',storageHealthy:true,transitioning:false,pausedAfterErase:false,lastSyncAt:'2026-12-08T00:00:00Z'}),
   readConnectedReviewCandidate:()=>({ownerId:owner,deviceId:'device-a',snapshotDigest:original.connectedDigestSerialized(localStorage.getItem('overload_v3')),records:structuredClone(records)}),
   async readConnectedReviewPage({ownerId,afterSeq,limit}){calls.review++;return records.map((x,i)=>({...x,ownerId,seq:i+1,deleted:false})).filter(x=>x.seq>afterSeq).slice(0,limit)}
  });
  const preview=mountGuardedProfilePreview({providerUrl,publishableKey,environmentId:'guarded-browser-fixture',isEnabled:()=>enabled,isFriendsEnabled:()=>socialEnabled,now:()=>time,fetchImpl:async(url,opts)=>{
   const body=JSON.parse(opts.body),route=url.pathname.split('/').at(-1);
   if(route==='mine'){calls.mine++;return Response.json({eligible:true,profile})}
   if(route==='create_profile'){calls.create++;profile={publicId:pid,handle:body.p_handle,optedIn:true,discoverable:body.p_discoverable,revision:1};return Response.json(profile)}
   if(route==='update_profile'){profile={...profile,discoverable:body.p_discoverable,revision:profile.revision+1};return Response.json(profile)}
   if(route==='set_participation'){profile={...profile,optedIn:body.p_enabled,discoverable:false,revision:profile.revision+1};return Response.json(profile)}
   if(route==='find_handle'){calls.find++;if(held){const h=held;h.arrived=true;await h.promise}return Response.json(socialEnabled?(body.p_handle===peer.handle&&!blocks.length?peer:null):{publicId:pid,handle:body.p_handle})}
   if(route==='friends'){calls.social++;return Response.json(relation?[relation]:[])}
   if(route==='own_blocks'){calls.social++;return Response.json(blocks)}
   if(route==='request_friend'){calls.mutations++;relation={requestId:rid,revision:1,status:'pending',direction:'outgoing',profile:peer};return Response.json(relation)}
   if(route==='respond_friend'){calls.mutations++;if(body.p_action==='accept'){relation={...relation,status:'accepted',revision:relation.revision+1};return Response.json(relation)}relation=null;return Response.json({status:body.p_action==='cancel'?'cancelled':body.p_action==='decline'?'declined':'removed'})}
   if(route==='block_friend'){calls.mutations++;relation=null;blocks=[peer];return Response.json(true)}
   if(route==='unblock_friend'){calls.mutations++;blocks=[];return Response.json(true)}
   throw Error('unexpected RPC');
  }});
  window.onboardingTest={calls,preview,enableFriends(){socialEnabled=true},seedIncoming(){relation={requestId:rid,revision:1,status:'pending',direction:'incoming',profile:peer}},switch(id){actor=id;rt.events.dispatchEvent(new Event('identity:changed'))},owner,other,hold(){let release;const promise=new Promise(r=>release=r);held={promise,release,arrived:false};window.heldLookup=held},release(){held?.release();held=null}};
 });
 const dialog=r.locator('#connectedOnboardingDialog'),friends=r.locator('#connectedOnboardingEntry');
 const beforeSetup=await r.evaluate(()=>localStorage.getItem('overload_v3'));
 await friends.click();
 await dialog.getByRole('heading',{name:'Verify your workspace'}).waitFor();
 assert.equal(await r.evaluate(()=>onboardingTest.calls.review),0);
 assert.equal(await r.evaluate(()=>onboardingTest.calls.mine),0);
 await dialog.getByRole('button',{name:'Verify workspace'}).click();
 await dialog.getByRole('heading',{name:'Welcome to Connected'}).waitFor();
 await dialog.getByLabel('Username',{exact:true}).fill('Jake');
 await dialog.getByLabel('Enable Connected',{exact:true}).check();
 await dialog.getByRole('button',{name:'Create profile'}).click();
 await dialog.getByText('Connected as @jake',{exact:true}).waitFor();
 assert.equal(await r.evaluate(()=>onboardingTest.calls.create),1);
 await dialog.getByLabel('Allow exact-username discovery').check();
 await dialog.getByRole('button',{name:'Save privacy'}).click();
 await dialog.getByText('Connected as @jake',{exact:true}).waitFor();
 assert.equal(await dialog.getByLabel('Allow exact-username discovery').isChecked(),true);
 await dialog.getByLabel('Find by username').fill('training_buddy');
 await dialog.getByRole('button',{name:'Find',exact:true}).click();
 await dialog.getByText('@training_buddy',{exact:true}).waitFor();
 assert.equal(await dialog.getByRole('button',{name:'Add friend'}).count(),0);
 await r.evaluate(()=>{window.detachedSearch=document.getElementById('connectedLookupUsername').form;onboardingTest.hold()});
 await dialog.getByLabel('Find by username').fill('stale_buddy');
 await dialog.getByRole('button',{name:'Find',exact:true}).click();
 await r.waitForFunction(()=>heldLookup.arrived);
 await r.evaluate(()=>onboardingTest.switch(onboardingTest.other));
 assert.equal(await dialog.isVisible(),false);
 const priorChecks=await r.evaluate(()=>({review:onboardingTest.calls.review,mine:onboardingTest.calls.mine}));
 await r.evaluate(()=>onboardingTest.switch(onboardingTest.owner));
 await friends.click();
 await dialog.getByText('Checking your Connected account…',{exact:true}).waitFor();
 assert.equal(await dialog.getByText('@stale_buddy',{exact:true}).count(),0);
 await r.evaluate(()=>{onboardingTest.release();detachedSearch.dispatchEvent(new Event('submit',{cancelable:true}))});
 // D191 deliberately invalidates durable review on foreign auth. Returning
 // to the original actor requires explicit new ownership review, not
 // automatic adoption of the old receipt or stale lookup completion.
 await dialog.getByRole('heading',{name:'Verify your workspace',exact:true}).waitFor();
 await dialog.getByRole('button',{name:'Verify workspace',exact:true}).waitFor();
 assert.deepEqual(await r.evaluate(()=>({review:onboardingTest.calls.review,mine:onboardingTest.calls.mine})),priorChecks);
 assert.equal(await r.evaluate(()=>localStorage.getItem('swolecat-connected-workspace-review-v1')),null);
 await dialog.getByRole('button',{name:'Verify workspace',exact:true}).click();
 await dialog.getByText('Connected as @jake',{exact:true}).waitFor();
 await r.waitForFunction(prior=>onboardingTest.calls.review>prior.review&&onboardingTest.calls.mine>prior.mine,priorChecks);
 assert.equal(await dialog.getByText('@stale_buddy',{exact:true}).count(),0);
 assert.equal(await r.evaluate(()=>onboardingTest.calls.find),2);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await r.evaluate(()=>localStorage.getItem('overload_v3')),beforeSetup);
 // Enable the separately gated Friends panel only in this browser fixture.
 assert.equal(await r.evaluate(()=>onboardingTest.calls.social),0);
 await r.evaluate(()=>onboardingTest.enableFriends());
 await friends.click();
 await dialog.getByRole('button',{name:'Manage friends'}).click();
 await dialog.getByRole('heading',{name:'Accepted friends'}).waitFor();
 await dialog.getByLabel('Find by username').fill('training_buddy');
 await dialog.getByRole('button',{name:'Find',exact:true}).click();
 await dialog.getByRole('button',{name:'Add friend',exact:true}).click();
 await dialog.getByRole('button',{name:'Cancel request to @training_buddy'}).click();
 await dialog.getByRole('heading',{name:'Outgoing requests'}).waitFor();
 assert.equal(await dialog.getByRole('button',{name:'Cancel request to @training_buddy'}).count(),0);
 await r.evaluate(()=>onboardingTest.seedIncoming());
 await dialog.getByRole('button',{name:'Refresh friends'}).click();
 await dialog.getByRole('button',{name:'Accept @training_buddy'}).click();
 await dialog.getByRole('button',{name:'Remove @training_buddy'}).waitFor();
 await dialog.getByRole('button',{name:'Block @training_buddy'}).click();
 await dialog.getByRole('button',{name:'Unblock @training_buddy'}).waitFor();
 await dialog.getByRole('button',{name:'Unblock @training_buddy'}).click();
 await dialog.getByRole('heading',{name:'Blocked users'}).waitFor();
 assert.equal(await dialog.getByRole('button',{name:'Unblock @training_buddy'}).count(),0);
 assert.equal(await dialog.getByRole('button',{name:'Remove @training_buddy'}).count(),0);
 await dialog.getByLabel('Find by username').fill('training_buddy');
 await dialog.getByRole('button',{name:'Find',exact:true}).click();
 await dialog.getByRole('button',{name:'Add friend',exact:true}).waitFor();
 const writes=await r.evaluate(()=>{window.oldAdd=[...document.querySelectorAll('#connectedOnboardingDialog button')].find(b=>b.textContent==='Add friend');return onboardingTest.calls.mutations});
 await dialog.getByRole('button',{name:'Back to profile'}).click();
 await r.evaluate(()=>oldAdd.click());
 assert.equal(await r.evaluate(()=>onboardingTest.calls.mutations),writes);
 await dialog.getByRole('button',{name:'Manage friends'}).click();
 await dialog.getByRole('heading',{name:'Accepted friends'}).waitFor();
 await r.evaluate(()=>onboardingTest.switch(onboardingTest.other));
 assert.equal(await dialog.isVisible(),false);
 await r.evaluate(()=>onboardingTest.switch(onboardingTest.owner));
 await friends.click();
 await dialog.getByRole('button',{name:'Verify workspace',exact:true}).click();
 await dialog.getByRole('button',{name:'Manage friends'}).waitFor();
 assert.equal(await dialog.getByRole('heading',{name:'Accepted friends'}).count(),0);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await r.evaluate(()=>localStorage.getItem('overload_v3')),beforeSetup);
 console.log('CONNECTED_GUARDED_FRIENDS_UI_BROWSER_PASS');
 await r.evaluate(()=>onboardingTest.preview.close());
 console.log('CONNECTED_GUARDED_ONBOARDING_UI_BROWSER_PASS');
 await r.close();
 const unsupported=await context.newPage();
 await unsupported.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
 await unsupported.goto(origin+'/www/guarded-core.html');await unsupported.waitForFunction(()=>!!window.guardedCoreStatus);
 assert.equal(await unsupported.evaluate(()=>guardedCoreStatus),'unsupported');
 assert.equal(await unsupported.evaluate(()=>typeof window.SwoleCatRuntime),'undefined');
 assert.equal(await unsupported.evaluate(()=>JSON.parse(localStorage.getItem('overload_v3')).profile.name),'Guarded fixture');
 console.log('CONNECTED_GUARDED_CORE_WRITER_BROWSER_PASS');
}finally{
 await context?.close().catch(()=>{});await browser?.close().catch(()=>{});await new Promise(resolve=>server.close(resolve));
}
