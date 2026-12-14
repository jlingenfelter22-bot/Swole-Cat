import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountConnectedSessionHub} from '../src/connected/session-hub-ui.mjs';
const dom=new JSDOM('<!doctype html><html><head></head><body><main id="home"></main></body></html>',{url:'https://fixture.invalid'});
const {document,HTMLDialogElement}=dom.window;
HTMLDialogElement.prototype.showModal=function(){this.open=true};
HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))};
let identity={ownerId:'A',generation:'g1'},enabled=false,active=false,pending={status:'ready'},lobbies=[],dropins=[],guest={status:'ready'},calls=[],held=null,listener=null;
const peer={publicId:'B',handle:'training_buddy'},slot={exerciseId:'bench',workingSets:3,min:8,max:12,measurement:'reps'},plan={id:'p',name:'Upper body',slots:[slot]};
const row={lobbyId:'lobby',revision:1,status:'pending',direction:'outgoing',peer};
const flow={prestart:{
 async inspect(){return pending},
 async list(){calls.push('list');if(held)await held.promise;return structuredClone(lobbies)},
 async candidates(){return [peer]},
 async invite(t,p,s){calls.push(['invite',t,p,s]);lobbies=[row];return row},
 async preview(t,id,rev){calls.push(['preview',t,id,rev]);return {slots:[slot]}},
 async respond(t,id,rev,action){calls.push(['respond',t,id,rev,action]);lobbies=[]},
 async start(t,id,rev){calls.push(['start',t,id,rev]);lobbies=[{...row,status:'started',revision:rev+1}]},
 async attach(t,id){calls.push(['attach',t,id]);active=true},
 async retryInvite(t,op){calls.push(['retry',t,op]);pending={status:'ready'}},
 async cancelUnconfirmed(t,op){calls.push(['cancel',t,op]);pending={status:'ready'}}
},guest:{
 async inspect(){return guest},async list(){return dropins},async join(t,id,rev){calls.push(['join',t,id,rev]);active=true;dropins=[]},
 async decline(){dropins=[]},async retry(){guest={status:'ready'}},async release(){guest={status:'ready'}}
}};
const hub=mountConnectedSessionHub({document,entryParent:document.querySelector('main'),getIdentity:()=>({...identity}),getLifecycle:()=>flow,canUse:()=>enabled,hasActiveWorkout:()=>active,subscribe:fn=>{listener=fn;return()=>{listener=null}},readPlans:()=>[plan],exerciseName:()=> 'Bench press'});
const entry=document.querySelector('#connectedSessionHubEntry'),dialog=document.querySelector('#connectedSessionHub');
const btn=label=>[...dialog.querySelectorAll('button')].find(b=>b.textContent===label);
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,2))}throw Error('Timed out waiting for view')}
async function click(label,next){assert(btn(label),label);btn(label).click();await until(next)}
try{
 assert(entry.hidden);assert.equal(hub.open(),false);assert.equal(calls.length,0);
 enabled=true;listener();assert(!entry.hidden);entry.click();await until(()=>btn('Send invitation'));
 await click('Send invitation',()=>btn('Preview workout'));assert.equal(calls.find(x=>Array.isArray(x)&&x[0]==='invite')[2],'B');
 await click('Preview workout',()=>btn('Back to invitations'));assert.match(dialog.textContent,/Bench press/);
 await click('Back to invitations',()=>btn('Cancel invitation'));
 const stale=btn('Cancel invitation');lobbies=[{...row,status:'accepted',revision:2}];await click('Refresh',()=>btn('Start shared session'));
 const before=calls.length;stale.click();assert.equal(calls.length,before);
 await click('Start shared session',()=>btn('Launch my workout'));assert(!active);
 await click('Launch my workout',()=>dialog.textContent.includes('Your personal workout is active.'));
 assert(active);assert(!btn('Launch my workout'));assert.equal(calls.filter(x=>Array.isArray(x)&&x[0]==='attach').length,1);
 lobbies=[];pending={status:'invite-unconfirmed',operationId:'op'};await click('Refresh',()=>btn('Cancel unresolved invitation'));assert(!btn('Retry invitation'));
 await click('Cancel unresolved invitation',()=>dialog.textContent.includes('No unresolved invitation or join.'));
 assert(active);assert(calls.some(x=>Array.isArray(x)&&x[0]==='cancel'));
 active=false;dropins=[{lobbyId:'drop',revision:5,peer}];await click('Refresh',()=>btn('Join ongoing workout'));
 await click('Join ongoing workout',()=>dialog.textContent.includes('Your personal workout is active.'));
 assert(calls.some(x=>Array.isArray(x)&&x[0]==='join'&&x[3]===5));
 // In-flight read after account/gate change never renders or mutates a new view.
 let release;held={promise:new Promise(r=>release=r)};btn('Refresh').click();await until(()=>dialog.textContent.includes('Checking Connected'));
 identity={ownerId:'C',generation:'g2'};listener();assert(!dialog.open);release();held=null;
 await until(()=>hub.open());await until(()=>btn('Refresh'));assert(!dialog.textContent.includes('@training_buddy'));
 enabled=false;listener();assert(!dialog.open);assert(entry.hidden);
 console.log('CONNECTED_SESSION_HUB_VIEW_FENCE_PASS');
}finally{hub.close();assert.equal(listener,null);assert(!document.querySelector('#connectedSessionHub'));dom.window.close()}
