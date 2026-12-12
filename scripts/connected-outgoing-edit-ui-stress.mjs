import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountConnectedSessionHub} from '../src/connected/session-hub-ui.mjs';
const dom=new JSDOM('<!doctype html><html><head></head><body><main id="home"></main></body></html>',{url:'https://fixture.invalid'});
const {document,HTMLDialogElement}=dom.window;
HTMLDialogElement.prototype.showModal=function(){this.open=true};
HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))};
let role='participant',identity={ownerId:'A',generation:'g1'},active=true,enabled=true,confirm=false,pending=[],changes=false,permissionPending=false,lose=false,listener,serial=0,invalidations=0;
dom.window.confirm=()=>confirm;
const calls=[],slots=[
 {slotId:'bench',exerciseId:'bench',measurement:'reps',workingSets:3,min:8,max:12},
 {slotId:'hold',exerciseId:'hold',measurement:'duration',workingSets:3,min:12500,max:30000},
 {slotId:'carry',exerciseId:'carry',measurement:'distance',workingSets:2,min:2500,max:5000}
],catalog=[{exerciseId:'bench',measurement:'reps',loadType:'external'},{exerciseId:'curl',measurement:'reps',loadType:'external'},{exerciseId:'hold',measurement:'duration',loadType:'bodyweight'}];
const empty=async()=>[],flow={
 prestart:{inspect:async()=>({status:'ready'}),list:empty,candidates:empty},
 guest:{inspect:async()=>({status:'ready'}),list:empty},
 live:{inspect:async()=>({workoutId:'workout',recovery:{status:'attached'},session:{status:'confirmed',role,sessionStatus:'active',peerStatus:'active',changesAvailable:changes}})},
 finish:{pending:empty},close:{pending:empty},departure:{pending:empty},cancellation:{inspect:empty},
 permissions:{inspect:async()=>permissionPending?{status:'pending',operationId:'op'}:{status:'ready',operationId:'op',revision:3,participantId:'peer',role:'participant'}},
 edits:{
  pending:async()=>structuredClone(pending),invalidate(){invalidations++},
  async observe(){return {draftId:String(++serial),revision:3,slots:structuredClone(slots),catalog:structuredClone(catalog)}},
  async submit(t,draftId,change){calls.push({draftId,change:structuredClone(change)});if(lose){lose=false;pending=[{operationId:'op',type:'change_targets'}];throw Error('lost')}changes=true;return {status:'shared-edit-confirmed'}},
  async retry(t,op){calls.push({retry:op});pending=[];changes=true;return {status:'shared-edit-confirmed'}}
 }
};
const hub=mountConnectedSessionHub({document,entryParent:document.querySelector('main'),getIdentity:()=>({...identity}),getLifecycle:()=>flow,canUse:()=>enabled,hasActiveWorkout:()=>active,subscribe:fn=>{listener=fn;return()=>{listener=null}},exerciseName:x=>x});
const dialog=document.querySelector('#connectedSessionHub'),btn=name=>[...dialog.querySelectorAll('button')].find(b=>b.textContent===name);
const input=name=>dialog.querySelector('input[aria-label="'+name+'"]');
function choose(name,value){const n=dialog.querySelector('select[aria-label="'+name+'"]');assert(n);n.value=value;n.dispatchEvent(new dom.window.Event('change'))}
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,2))}throw Error('Timed out waiting for view')}
async function click(label,next){assert(btn(label),label);btn(label).click();await until(next)}
try{
 assert(hub.open());await until(()=>btn('Refresh'));
 assert(!btn('Edit shared workout'));assert.equal(calls.length,0);
 role='host';await click('Refresh',()=>btn('Edit shared workout'));
 permissionPending=true;await click('Refresh',()=>btn('Retry permission request'));assert(!btn('Edit shared workout'));
 permissionPending=false;await click('Refresh',()=>btn('Edit shared workout'));
 await click('Edit shared workout',()=>btn('Send target change'));assert(btn('Move exercise up').disabled);
 btn('Send target change').click();assert.match(dialog.textContent,/Targets are unchanged/);assert.equal(calls.length,0);
 input('Working sets').value='0';btn('Send target change').click();assert.match(dialog.textContent,/Enter valid targets/);assert.equal(calls.length,0);
 input('Working sets').value='4';btn('Send target change').click();assert.equal(calls.length,0);
 const oldButton=btn('Send target change');choose('Exercise to edit','hold');assert(!btn('Send replacement'));assert.equal(input('Minimum seconds').value,'12.5');
 confirm=true;oldButton.click();assert.equal(calls.length,0);
 assert(input('Minimum seconds').disabled);assert(!btn('Send target change'));
 choose('Exercise to edit','bench');input('Working sets').value='4';lose=true;
 await click('Send target change',()=>dialog.textContent.includes('Request not confirmed.'));
 assert.deepEqual(calls[0].change,{type:'targets',slotId:'bench',workingSets:4,min:8,max:12});
 await click('Refresh',()=>btn('Retry shared edit'));assert(!btn('Edit shared workout'));assert(!btn('Allow partner editing'));
 await click('Retry shared edit',()=>dialog.textContent.includes('Shared edit confirmed.'));
 assert.deepEqual(calls[1],{retry:'op'});assert(!btn('Edit shared workout'));
 changes=false;role='editor';await click('Refresh',()=>btn('Edit shared workout'));assert(!btn('Allow partner editing'));
 await click('Edit shared workout',()=>btn('Move exercise down'));choose('Exercise to edit','carry');assert(btn('Move exercise down').disabled);assert.equal(input('Minimum meters').value,'2.5');assert(input('Minimum meters').disabled);assert(!btn('Send target change'));
 await click('Move exercise up',()=>dialog.textContent.includes('Shared edit confirmed.'));
 assert.deepEqual(calls[2].change,{type:'reorder',slotIds:['bench','carry','hold']});
 changes=false;await click('Refresh',()=>btn('Edit shared workout'));await click('Edit shared workout',()=>btn('Send replacement'));
 choose('Replacement exercise','curl');await click('Send replacement',()=>dialog.textContent.includes('Shared edit confirmed.'));
 assert.match(calls[3].change.newSlotId,/^[0-9a-f-]{36}$/);
 assert.deepEqual({...calls[3].change,newSlotId:'new'},{type:'replace',slotId:'bench',newSlotId:'new',exerciseId:'curl',workingSets:3,min:8,max:12});
 changes=false;await click('Refresh',()=>btn('Edit shared workout'));await click('Edit shared workout',()=>btn('Send target change'));
 const stale=btn('Send target change');identity={ownerId:'B',generation:'g2'};listener();assert(!dialog.open);stale.click();assert.equal(calls.length,4);assert(invalidations>0);
 console.log('CONNECTED_OUTGOING_EDIT_UI_PASS');
}finally{hub.close();assert.equal(listener,null);dom.window.close()}
