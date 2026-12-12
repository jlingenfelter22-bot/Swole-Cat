import assert from 'node:assert/strict';
import {createSharedEditDraft} from '../src/connected/shared-edit-draft.mjs';
import {MEASUREMENT_FORMAT,MEASUREMENT_VERSION} from '../src/connected/measurement.mjs';
const context={ownerId:'owner-a',generation:'one',workoutId:'local-a',sessionId:'session',participantId:'member-a',remoteWorkoutId:'remote-a'};
const slot=(slotId,exerciseId)=>({format:MEASUREMENT_FORMAT,version:MEASUREMENT_VERSION,slotId,exerciseId,loadType:'external',measurement:'reps',workingSets:3,min:8,max:12});
const full={version:2,snapshot:{version:1,sessionId:'session',revision:7,planRevision:0,status:'active',slots:[slot('s1','bench'),slot('s2','row')],retired:[],viewer:{ownerId:'owner-a',participantId:'member-a',workoutId:'remote-a',role:'host',status:'active',authorityRevision:0}},planEvents:[]};
const roster={sessionId:'session',revision:7,status:'active',selfParticipantId:'member-a',roster:[{participantId:'member-a',role:'host',status:'active'},{participantId:'member-b',role:'participant',status:'active'}]};
const catalog=[{exerciseId:'bench',measurement:'reps',loadType:'external'},{exerciseId:'row',measurement:'reps',loadType:'external'},{exerciseId:'curl',measurement:'reps',loadType:'external'},{exerciseId:'hold',measurement:'duration',loadType:'bodyweight'}];
const input={context,full,roster,catalog},before=structuredClone(input);
const draft=createSharedEditDraft(input);
assert.equal(draft.revision,7);
const command=(type,payload)=>({version:1,sessionId:'session',operationId:'op',expectedRevision:7,type,payload});
assert.deepEqual(draft.build({type:'reorder',slotIds:['s2','s1']},'op'),command('reorder_slots',{slotIds:['s2','s1']}));
assert.deepEqual(draft.build({type:'targets',slotId:'s1',workingSets:4,min:6,max:10},'op'),command('change_targets',{slotId:'s1',workingSets:4,min:6,max:10}));
const replacement={type:'replace',slotId:'s1',newSlotId:'s3',exerciseId:'curl',workingSets:3,min:8,max:12};
assert.deepEqual(draft.build(replacement,'op'),command('replace_slot',{oldSlotId:'s1',slot:slot('s3','curl')}));
assert.deepEqual(input,before);
for(const change of [
 {type:'reorder',slotIds:['s1','s1']},{type:'reorder',slotIds:['s1','s2']},{type:'reorder',slotIds:['s2','missing']},
 {type:'targets',slotId:'s1',workingSets:0,min:8,max:12},{type:'targets',slotId:'s1',workingSets:3,min:12,max:8},{type:'targets',slotId:'s1',workingSets:3,min:8,max:12},
 {type:'targets',slotId:'s1',workingSets:3,min:8,max:12,weight:65},
 {...replacement,newSlotId:'s2'},{...replacement,exerciseId:'unknown'},{...replacement,exerciseId:'hold'},{...replacement,notes:'private'},
 {type:'grant_editor',participantId:'member-b'}
])assert.throws(()=>draft.build(change,'op'));
const timed=structuredClone(input);timed.full.snapshot.slots[0]={...slot('s1','hold'),measurement:'duration',loadType:'bodyweight',min:10000,max:20000};assert.throws(()=>createSharedEditDraft(timed).build({type:'targets',slotId:'s1',workingSets:4,min:10000,max:20000},'op'),/measurement unsupported/);
const stale=structuredClone(input);stale.roster.revision=8;assert.throws(()=>createSharedEditDraft(stale),/Refresh/);
const foreign=structuredClone(input);foreign.context.remoteWorkoutId='other';assert.throws(()=>createSharedEditDraft(foreign),/unavailable/);
const guest=structuredClone(input);guest.full.snapshot.viewer.role='participant';guest.roster.roster[0].role='participant';assert.throws(()=>createSharedEditDraft(guest),/unavailable/);
const editor=structuredClone(input);editor.full.snapshot.viewer.role='editor';editor.roster.roster[0].role='editor';editor.roster.roster[1].role='host';
assert.equal(createSharedEditDraft(editor).build(replacement,'op').type,'replace_slot');
editor.roster.roster[1].status='finished';assert.throws(()=>createSharedEditDraft(editor),/unavailable/);
const retired=structuredClone(input);retired.full.snapshot.retired=[{slot:slot('s3','curl'),retiredRevision:1,replacedBy:'s1'}];assert.throws(()=>createSharedEditDraft(retired).build(replacement,'op'),/identity/);
input.full.snapshot.revision=8;input.full.snapshot.slots.reverse();assert.deepEqual(draft.build(replacement,'op'),command('replace_slot',{oldSlotId:'s1',slot:slot('s3','curl')}));
console.log('CONNECTED_SHARED_EDIT_DRAFT_PASS');
