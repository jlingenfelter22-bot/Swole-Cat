// Developer-only Connected header and review surface. Loaded only by
// isolated browser fixture; never part of the production bundle.
function mountConnectedWorkoutPanel({getIdentity,core,transport,friendsFlow=null,invitationFlow=null,dropin=null,createEditDraft=null,editCatalog=[],createWatch=null,watchIntervalMs=5000,autoWatch=true,cancelFlow=null,departureFlow=null,profileGate=null}){
 if(typeof transport?.structureSnapshot!=='function')throw Error('Session snapshot adapter required');
 if(document.getElementById('connectedWorkoutBtn'))throw Error('Connected panel already mounted');
 const pause=document.getElementById('resumeWorkoutBtn'),settings=document.querySelector('.settings-header-control');
 if(!pause||!settings||pause.parentElement!==settings.parentElement)throw Error('Missing workout header controls');
 const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
 const button=el('button','pill header-control connected-header-control');
 button.id='connectedWorkoutBtn';button.type='button';button.setAttribute('aria-label','Connected workout');button.title='Connected workout';
 button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-expanded','false');
 button.innerHTML='<svg class="header-control-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M17 12a5 5 0 0 1 4 5v3"/></svg><span class="connected-indicator" aria-hidden="true"></span>';
 pause.parentElement.insertBefore(button,settings);
 const style=el('style');style.textContent=`
 #connectedWorkoutBtn{position:relative;width:40px;min-width:40px;height:40px;padding:0;flex:none}
 #connectedWorkoutBtn[hidden]{display:none!important}
 #connectedWorkoutBtn .header-control-svg{width:21px;height:21px;stroke-width:1.7}
 #connectedWorkoutBtn .connected-indicator{display:none;position:absolute;right:4px;top:4px;width:7px;height:7px;border-radius:50%;background:var(--cyan,#22d3ee)}
 #connectedWorkoutBtn[data-connected="true"]{color:var(--cyan,#22d3ee);border-color:currentColor}
 #connectedWorkoutBtn[data-connected="true"] .connected-indicator{display:block}
 #connectedWorkoutBtn[data-pending="true"] .connected-indicator{display:block;border:1px solid currentColor;background:transparent;width:9px;height:9px}
 #connectedWorkoutBtn[data-connection="unconfirmed"] .connected-indicator,#connectedWorkoutBtn[data-connection="unavailable"] .connected-indicator{border:1px dashed currentColor;background:transparent}
 #connectedLiveStatus{font-size:.85rem;line-height:1.4;margin:8px 0}
 #connectedLiveStatus[hidden]{display:none!important}
 #connectedWorkoutDialog{box-sizing:border-box;width:min(420px,calc(100% - 24px));max-height:calc(100dvh - 32px);overflow:auto;margin:auto;padding:18px;background:#0b111d;color:#e8eff9;border:1px solid #406080;border-radius:12px;box-shadow:0 16px 60px #0009}
 #connectedWorkoutDialog::backdrop{background:#03060cb8}
 #connectedWorkoutDialog .connected-panel-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
 #connectedWorkoutDialog h2{font-size:1.12rem;margin:0}
 #connectedWorkoutDialog p{line-height:1.5;margin:10px 0;color:#b9c7d8}
 #connectedWorkoutDialog .connected-panel-list{list-style:none;padding:0;margin:12px 0;display:grid;gap:7px}
 #connectedWorkoutDialog .connected-panel-list li{padding:10px;border:1px solid #314258;border-radius:6px;background:#111b29}
 #connectedWorkoutDialog .connected-panel-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
 #connectedWorkoutDialog button{min-height:44px}
 #connectedWorkoutDialog button[hidden]{display:none!important}
 #connectedWorkoutDialog .connected-panel-close{min-width:44px}
 #connectedWorkoutDialog .connected-peer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
 #connectedWorkoutDialog .connected-peer span{overflow-wrap:anywhere;min-width:0;flex:1}
 #connectedSharedEditor{border:1px solid #314258;border-radius:8px;padding:10px;margin:12px 0}
 #connectedSharedEditor[hidden]{display:none!important}
 #connectedSharedEditor label{display:grid;gap:4px;margin:8px 0;min-width:0}
 #connectedSharedEditor input,#connectedSharedEditor select{width:100%;min-width:0;box-sizing:border-box}
 #connectedSharedEditor .edit-targets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
 #connectedSharedEditor .edit-actions{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
 @media(max-width:360px){#connectedWorkoutBtn{width:36px;min-width:36px;height:38px}}
 `;document.head.append(style);
 const dialog=el('dialog');dialog.id='connectedWorkoutDialog';dialog.setAttribute('aria-labelledby','connectedWorkoutTitle');
 const head=el('div','connected-panel-head'),title=el('h2',null,'Connected workout');title.id='connectedWorkoutTitle';
 const close=el('button','btn secondary connected-panel-close','Close');close.type='button';head.append(title,close);
 const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const live=el('p');live.id='connectedLiveStatus';live.setAttribute('aria-live','polite');live.hidden=true;
 const details=el('ul','connected-panel-list'),actions=el('div','connected-panel-actions');
 const permissions=el('ul','connected-panel-list');permissions.id='connectedParticipantPermissions';
 const editor=el('section');editor.id='connectedSharedEditor';editor.hidden=true;editor.setAttribute('aria-label','Shared workout editor');
 const refresh=el('button','btn secondary','Refresh'),accept=el('button','btn','Apply changes'),decline=el('button','btn secondary','Keep my workout');
 for(const b of [refresh,accept,decline])b.type='button';
 actions.append(refresh,accept,decline);dialog.append(head,status,live,permissions,editor,details,actions);document.body.append(dialog);
 let epoch=0,busy=false,review=null,opened=null,inviting=false,changingPermission=false,editing=false,cancelling=false,departing=false,watchResult=null,watch=null,displayedRevision=null;
 const association=()=>state.activeWorkout?.connectedLocalProof?.association;
 const ownContext=()=>{const t=getIdentity(),w=state.activeWorkout,a=association();return {ownerId:t.ownerId,generation:t.generation,workoutId:w?.id,sessionId:a&&!a.detached?a.sessionId:null,participantId:a?.participantId,remoteWorkoutId:a?.remoteWorkoutId}};
 const sameWorkout=(a,b)=>a&&b&&a.ownerId===b.ownerId&&a.generation===b.generation&&a.workoutId===b.workoutId;
 const same=(a,b)=>sameWorkout(a,b)&&a.sessionId===b.sessionId&&a.participantId===b.participantId&&a.remoteWorkoutId===b.remoteWorkoutId;
 function syncHeader(){
  const a=association(),ctx=ownContext();
  if(watchResult&&!same(watchResult.context,ctx))watchResult=null;
  button.hidden=!state.activeWorkout;
  button.dataset.connected=String(!!a&&!a.detached);
  const confirmed=watchResult?.status==='confirmed'&&watchResult.revision>=(a?.lastObservedRevision||0);
  const pending=!!(a?.pendingStructure||a?.pendingReplacement||a?.pendingBatch||(confirmed&&watchResult.planRevision>a?.planRevision));
  button.dataset.pending=String(pending);
  button.dataset.connection=watchResult?.status||'unknown';
  const peer=confirmed?(watchResult.peerStatus??(watchResult.activePeers?'active':watchResult.finishedPeers?'finished':'unknown')):'unknown';
  button.dataset.peer=peer==='active'?'joined':peer;
  const message=pending?'Connected workout, changes to review':a&&!a.detached?'Connected workout, active':'Connected workout';
  button.setAttribute('aria-label',message);
  const text=!watchResult?'':!confirmed?'Connection not confirmed. Refresh to check the latest session.':
   (({active:'Partner joined.',finished:'Partner finished.',left:'Partner left the shared workout.',removed:'Partner is no longer participating.',pending:'Invitation pending.',declined:'Invitation declined.',expired:'Invitation expired.',ended:'Invitation ended.'})[peer]||'Partner status not confirmed.')+
   (pending?' Shared changes available to review.':'')+
   (dialog.open&&displayedRevision!==null&&watchResult.revision>displayedRevision?' Session changed since this view opened. Refresh before editing.':'');
  live.hidden=!text;if(live.textContent!==text)live.textContent=text;
  if(dialog.open&&(!state.activeWorkout||!((inviting||cancelling||departing)?sameWorkout(opened,ownContext()):same(opened,ownContext()))))dialog.close();
 }
 function show(message,rows=[],proposal=null){
  displayedRevision=null;status.textContent=message;permissions.replaceChildren();editor.replaceChildren();editor.hidden=true;details.replaceChildren(...rows.map(x=>el('li',null,x)));
  review=proposal;accept.hidden=decline.hidden=!proposal;refresh.hidden=!opened?.sessionId&&!friendsFlow;
  accept.disabled=decline.disabled=refresh.disabled=busy;
 }
 function labels(slots){return slots.map(x=>{const name=exById(x.exerciseId)?.name||x.exerciseId;return name+' · '+x.workingSets+' sets · '+x.min+'–'+x.max+(x.measurement==='reps'?' reps':' target units')})}
 function present(full,result,participation=[]){
  const a=association();
  if(result.status==='review-required'){
   const before=labels(a.slots),after=labels(full.snapshot.slots);
   const lines=[...participation,'Current shared plan: '+before.join(' / '),'Proposed shared plan:',...after.map((x,i)=>(i+1)+'. '+x)];
   show('Shared plan update. Review the new order and targets. Your existing sets and private notes will be preserved.',lines,{planRevision:result.planRevision});
  }else show((a.role==='host'?'Hosting':'Participating in')+' an active shared workout. Your personal progress stays private.',[...participation,...labels(full.snapshot.slots)]);
 }
 async function participantRows(t,sid,projection=undefined){
  if(typeof transport.participation==='function'){
   const p=projection===undefined?await getRoster(t,sid):projection;
   if(!p||p.sessionId!==sid)return ['Partner status unavailable. Refresh to retry.'];
   const label=({active:'Joined workout',finished:'Finished workout',left:'Left shared workout',removed:'No longer participating',pending:'Invitation pending',declined:'Invitation declined',expired:'Invitation expired',ended:'Invitation ended'})[p.peerStatus];
   if(!label)return ['Partner status unavailable. Refresh to retry.'];
   // Names are presentation only. The invitation list cannot override
   // the authenticated participation projection (especially after exit).
   let name='Partner';
   try{const row=(await dropin?.list(t))?.find(x=>x.lobbyId===sid);if(typeof row?.peer?.displayName==='string'&&row.peer.displayName)name=row.peer.displayName}catch{}
   return [name+' · '+label];
  }
  if(!dropin)return [];
  try{const row=(await dropin.list(t)).find(x=>x.lobbyId===sid);
   if(!row)return ['Partner status unavailable.'];
   const label=row.joinState==='pending'?'Invitation pending':row.joinState==='joined'?'Joined workout':'Invitation '+row.joinState;
   return [row.peer.displayName+' · '+label];
  }catch{return ['Partner status unavailable. Refresh to retry.']}
 }
 // Permission controls use an independently authorized revisioned roster.
 // Never rebase a stale click onto a newer revision or infer grant from a
 // locally cached role. The fixture has at most one partner.
 function renderPermissions(captured,roster){
  permissions.replaceChildren();
  if(!roster||roster.status!=='active'||roster.sessionId!==captured.sessionId)return;
  const self=roster.roster.find(x=>x.participantId===roster.selfParticipantId);
  if(!self)return;
  const roleName=r=>r==='host'?'Host':r==='editor'?'Editor':'Participant';
  permissions.append(el('li',null,'You · '+roleName(self.role)));
  for(const peer of roster.roster.filter(x=>x.participantId!==self.participantId)){
   const li=el('li','connected-peer'),label=el('span',null,'Partner · '+roleName(peer.role)+(peer.status==='finished'?' · Finished':''));
   li.append(label);
   if(self.role==='host'&&self.status==='active'&&peer.status==='active'&&['participant','editor'].includes(peer.role)){
    const enabled=peer.role==='editor',control=el('button','btn small secondary',enabled?'Revoke editing':'Allow editing');
    control.type='button';control.setAttribute('aria-label',enabled?'Revoke shared workout editing':'Allow shared workout editing');
    control.addEventListener('click',()=>changePermission(captured,roster,peer));li.append(control);
   }
   permissions.append(li);
  }
 }
 // All editing is explicit and operates on the displayed shared plan,
 // not the user's local exercise array. Publish one revision at a time.
 function renderEditor(captured,full,roster){
  editor.replaceChildren();editor.hidden=true;
  if(typeof createEditDraft!=='function'||typeof transport.command!=='function')return;
  let draft;
  try{draft=createEditDraft({context:captured,full,roster,catalog:editCatalog})}catch{return}
  const slots=full.snapshot.slots;
  const name=x=>exById(x.exerciseId)?.name||x.exerciseId;
  const heading=el('h2',null,'Edit shared workout');
  const description=el('p',null,'Publish one shared change at a time. Personal sets, weights and notes stay separate; each participant reviews changes before applying them.');
  const field=(parent,label,input)=>{const l=el('label',null,label);l.append(input);parent.append(l);return input};
  const select=el('select');select.setAttribute('aria-label','Shared exercise');
  for(const [i,x] of slots.entries()){const option=el('option',null,(i+1)+'. '+name(x));option.value=x.slotId;select.append(option)}
  editor.append(heading,description);field(editor,'Shared exercise',select);
  const fields=el('div');editor.append(fields);
  function action(parent,text,fn){const b=el('button','btn small secondary',text);b.type='button';b.addEventListener('click',fn);parent.append(b);return b}
  function renderFields(){
   fields.replaceChildren();
   const i=slots.findIndex(x=>x.slotId===select.value),slot=slots[i];if(!slot)return;
   const reorder=el('div','edit-actions');
   for(const [offset,label] of [[-1,'Publish move up'],[1,'Publish move down']]){
    const b=action(reorder,label,()=>{
     const ids=slots.map(x=>x.slotId),j=i+offset;if(j<0||j>=ids.length)return;
     [ids[i],ids[j]]=[ids[j],ids[i]];publishEdit(captured,draft,{type:'reorder',slotIds:ids});
    });
    b.disabled=i+offset<0||i+offset>=slots.length;
   }
   fields.append(reorder);
   if(slot.measurement!=='reps'){fields.append(el('p',null,'Target and replacement editing currently supports repetition-based exercises only.'));return}
   const target=el('div','edit-targets');
   const number=(label,value,max)=>{const n=el('input');n.type='number';n.min='1';n.max=String(max);n.step='1';n.value=String(value);n.setAttribute('aria-label',label);return field(target,label,n)};
   const sets=number('Working sets',slot.workingSets,20),min=number('Minimum reps',slot.min,10000),max=number('Maximum reps',slot.max,10000);
   fields.append(target);
   const quantities=()=>({workingSets:sets.valueAsNumber,min:min.valueAsNumber,max:max.valueAsNumber});
   action(fields,'Publish targets',()=>publishEdit(captured,draft,{type:'targets',slotId:slot.slotId,...quantities()}));
   const replace=el('select');replace.setAttribute('aria-label','Replacement exercise');
   const placeholder=el('option',null,'Choose replacement');placeholder.value='';replace.append(placeholder);
   for(const ex of editCatalog.filter(x=>x.measurement==='reps'&&x.exerciseId!==slot.exerciseId)){const option=el('option',null,name(ex));option.value=ex.exerciseId;replace.append(option)}
   field(fields,'Replacement exercise',replace);
   const submit=action(fields,'Publish replacement',()=>publishEdit(captured,draft,{type:'replace',slotId:slot.slotId,newSlotId:crypto.randomUUID(),exerciseId:replace.value,...quantities()}));
   submit.disabled=true;replace.addEventListener('change',()=>submit.disabled=!replace.value);
  }
  select.addEventListener('change',renderFields);renderFields();editor.hidden=false;
 }
 function renderAuthority(captured,full,roster){
  displayedRevision=full.snapshot.revision;
  if(roster&&roster.revision===full.snapshot.revision){renderPermissions(captured,roster);renderEditor(captured,full,roster)}
 }
 async function publishEdit(captured,draft,change){
  if(busy||editing||!dialog.open||!same(captured,ownContext()))return;
  let command;try{command=draft.build(change,crypto.randomUUID())}catch(e){status.textContent='Invalid shared edit: '+e.message;return}
  const seq=++epoch,t={ownerId:captured.ownerId,generation:captured.generation};
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  busy=editing=true;show('Publishing shared workout change…');
  let confirmed=false;
  try{
   await transport.command(t,command);confirmed=true;
   if(!valid())return;
   const full=await transport.structureSnapshot(t,captured.sessionId);if(!valid())return;
   const roster=await getRoster(t,captured.sessionId);if(!valid())return;
   const participation=await participantRows(t,captured.sessionId,roster);if(!valid())return;
   const observed=core.reviewSharedStructure(t,full);
   present(full,observed,participation);renderAuthority(captured,full,roster);
   status.textContent='Shared change published. '+status.textContent;
  }catch(e){
   if(valid())show(confirmed?'Shared change published. Refresh to review the latest plan.':e?.code==='40001'?'Shared plan changed. Refresh before editing.':e?.code==='42501'?'Shared editing is unavailable. Refresh to check permissions.':'Shared change could not be confirmed. Refresh before editing again.');
  }finally{editing=false;if(seq===epoch){busy=false;accept.disabled=decline.disabled=refresh.disabled=false;syncHeader()}}
 }
 async function getRoster(t,sid){
  const read=transport.participation||transport.participants;
  if(typeof read!=='function')return null;
  try{return await read(t,sid)}catch{return null}
 }
 async function changePermission(captured,roster,peer){
  if(busy||changingPermission||!dialog.open||!same(captured,ownContext())||typeof transport.command!=='function')return;
  const seq=++epoch,t={ownerId:captured.ownerId,generation:captured.generation};
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  busy=changingPermission=true;show('Updating shared workout permissions…');
  const command={version:1,sessionId:captured.sessionId,operationId:crypto.randomUUID(),expectedRevision:roster.revision,type:peer.role==='editor'?'revoke_editor':'grant_editor',payload:{participantId:peer.participantId}};
  try{
   await transport.command(t,command);
   if(!valid())return;
   // A successful receipt is not a current role projection. Re-read.
   const fresh=await getRoster(t,captured.sessionId);
   if(!valid())return;
   const full=await transport.structureSnapshot(t,captured.sessionId);
   if(!valid())return;
   const participation=await participantRows(t,captured.sessionId,fresh);
   if(!valid())return;
   const observed=core.reviewSharedStructure(t,full);
   present(full,observed,participation);
   renderAuthority(captured,full,fresh);
   status.textContent='Permission update confirmed. '+status.textContent;
  }catch(e){
   if(valid())show(e?.code==='40001'?'Session changed. Refresh before changing permissions.':e?.code==='42501'?'Permission change is unavailable. Refresh to check access.':'Permission update could not be confirmed. Refresh to check current permissions.');
  }finally{changingPermission=false;if(seq===epoch){busy=false;accept.disabled=decline.disabled=refresh.disabled=false;syncHeader()}}
 }
 // Offer cancellation based on durable own operation, not disappearance
 // from an invitation list. Server decides whether joining has won.
 async function departureControls(captured,{pendingOnly=false}={}){
  if(!departureFlow)return false;
  const t={ownerId:captured.ownerId,generation:captured.generation},seq=epoch;
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  const e=(await departureFlow.pending(t)).find(x=>x.workoutId===captured.workoutId);
  if(!valid()||!e)return false;
  if(e.status==='departing'){
   show('Departure needs confirmation. Your personal workout remains available.');
   peerAction('Saved departure','Retry departure',()=>leaveConnected(captured,e.operationId));
   return true;
  }
  if(!pendingOnly&&captured.sessionId){
   peerAction('Keep training on your own','Leave Connected',()=>{
    if(busy||!valid())return;
    show('Leave Connected? Your personal workout stays active. If you are the host, shared editing will stop.');
    peerAction('Keep all personal progress','Leave and continue solo',()=>leaveConnected(captured,e.operationId));
    peerAction('Stay in the shared session','Stay connected',()=>request());
   });
  }
  return false;
 }
 async function leaveConnected(captured,op){
  if(busy||departing||!dialog.open||!same(captured,ownContext())||!departureFlow)return;
  const t={ownerId:captured.ownerId,generation:captured.generation},seq=++epoch;
  const valid=()=>dialog.open&&seq===epoch&&sameWorkout(captured,ownContext());
  busy=departing=true;show('Leaving Connected… Your personal workout remains available.');
  try{
   const result=await departureFlow.leave(t,op);if(!valid())return;
   opened=ownContext();
   if(result.status==='departed')show('Left Connected. Continue your personal workout.');
   else throw Error('Departure not confirmed');
  }catch(e){
   if(valid()){opened=ownContext();show('Departure not confirmed. Your personal workout remains available.');peerAction('Saved departure','Retry departure',()=>leaveConnected(opened,op))}
  }finally{departing=false;if(seq===epoch){busy=false;refresh.disabled=false;syncHeader()}}
 }
 async function cancellationControls(captured,roster=null){
  if(!cancelFlow)return false;
  const t={ownerId:captured.ownerId,generation:captured.generation},seq=epoch;
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  const entries=await cancelFlow.inspect(t);if(!valid())return false;
  const e=entries.find(x=>x.workoutId===captured.workoutId);
  if(!e)return false;
  if(e.status==='cancel-pending'){
   show('An invitation cancellation needs confirmation. Your personal workout remains available.');
   peerAction('Saved cancellation','Retry cancellation',()=>cancelInvitation(captured,e.operationId));return true;
  }
  if(roster?.roster.some(x=>x.participantId!==roster.selfParticipantId))return false;
  let stateLabel='Invitation status unconfirmed';
  try{
   const remote=await cancelFlow.status(t,e.operationId);if(!valid())return false;
   if(remote==='joined')return false;
   stateLabel=({pending:'Invitation pending',declined:'Invitation declined',expired:'Invitation expired',ended:'Invitation ended',cancelled:'Invitation cancelled remotely',unavailable:'Invitation unavailable',unknown:'Invitation not yet confirmed'})[remote]||stateLabel;
  }catch{if(!valid())return false}
  peerAction(stateLabel+' · Your workout stays active','Cancel invitation',()=>cancelInvitation(captured,e.operationId));
  return false;
 }
 async function cancelInvitation(captured,op){
  if(busy||cancelling||!dialog.open||!same(captured,ownContext())||!cancelFlow)return;
  const t={ownerId:captured.ownerId,generation:captured.generation},seq=++epoch;
  const valid=()=>dialog.open&&seq===epoch&&sameWorkout(captured,ownContext());
  busy=cancelling=true;show('Cancelling invitation… Your personal workout stays available.');
  try{
   const result=await cancelFlow.cancel(t,op);if(!valid())return;
   opened=ownContext();
   if(result.status==='cancelled')show('Invitation cancelled. Your personal workout is unchanged. Refresh to invite again.');
   else show('Invitation could not be cancelled. Your partner may have joined. Refresh to check the session.');
  }catch(e){
   if(valid()){opened=ownContext();show('Cancellation not confirmed. Your personal workout remains available.');peerAction('Saved cancellation','Retry cancellation',()=>cancelInvitation(opened,op))}
  }finally{cancelling=false;if(seq===epoch){busy=false;refresh.disabled=false;syncHeader()}}
 }
 function peerAction(label,name,fn){
  const li=el('li','connected-peer'),text=el('span',null,label),b=el('button','btn small',name);
  b.type='button';b.addEventListener('click',fn);li.append(text,b);details.append(li);
 }
 async function sendInvitation(captured,peer,operationId=null){
  if(busy||inviting||!dialog.open||!same(captured,ownContext())||!invitationFlow)return;
  const seq=++epoch,t={ownerId:captured.ownerId,generation:captured.generation};
  busy=true;inviting=true;show(operationId?'Recovering invitation…':'Sending invitation…');
  const valid=()=>dialog.open&&seq===epoch&&sameWorkout(captured,ownContext());
  try{
   if(!operationId&&profileGate&&!await profileGate.authorize(t)){if(valid())show('Connected profile not confirmed. Refresh before inviting.');return}
   if(!valid())return;
   const result=operationId?await invitationFlow.retry(t,captured.workoutId,operationId):await invitationFlow.invite(t,captured.workoutId,peer);
   if(!valid())return;
   if(result.status!=='attached'||result.workoutId!==captured.workoutId||!ownContext().sessionId){show('Invitation needs recovery. Your workout remains available. Refresh to check the saved request.');return}
   opened=ownContext();
   const rows=await participantRows(t,opened.sessionId);
   if(!valid())return;
   show('Workout connected. You can continue training while your partner responds.',rows);
   await cancellationControls(opened);
   await departureControls(opened);
  }catch(e){if(valid())show('Invitation could not be confirmed. Your workout remains available. Refresh to recover the original request.')}
  finally{inviting=false;if(seq===epoch){busy=false;refresh.disabled=false;syncHeader()}}
 }
 // Opening the picker is read-only; only a deliberate Invite or Retry
 // click can call the durable promotion coordinator.
 async function showFriends(){
  if(busy||!dialog.open||opened?.sessionId||!friendsFlow)return;
  const captured=opened,seq=++epoch;
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  busy=true;show('Loading your friends…');
  try{
   if(await departureControls(captured,{pendingOnly:true}))return;
   if(!valid())return;
   if(invitationFlow){
    const t={ownerId:captured.ownerId,generation:captured.generation},pending=await invitationFlow.inspect(t,captured.workoutId);
    if(!valid())return;
    if(pending.status!=='ready'){
     show('An existing invitation needs recovery before another can be sent.');
     if(pending.operationId&&['prepared','sending','received','committing','attached'].includes(pending.status))peerAction('Saved invitation · '+pending.status,'Retry invitation',()=>sendInvitation(captured,null,pending.operationId));
     await cancellationControls(captured);
     return;
    }
   }
   if(profileGate){
    const t={ownerId:captured.ownerId,generation:captured.generation};
    const allowed=await profileGate.authorize(t);if(!valid())return;
    if(!allowed){show('Confirm your Connected profile before inviting friends.');
     peerAction('Connected profile','Set up or check profile',()=>{if(!valid())return;dialog.close();profileGate.open(()=>{if(same(captured,ownContext()))button.click()})});return}
   }
   const ok=await friendsFlow.refresh();
   if(!valid())return;
   if(!ok){show('Could not confirm friends. Refresh to retry.');return}
   const peers=friendsFlow.invitationCandidates();
   show(peers.length?'Friends available to invite.':'No accepted friends available to invite.');
   for(const p of peers){const label=p.displayName+' (@'+p.handle+')';if(invitationFlow)peerAction(label,'Invite',()=>sendInvitation(captured,p.publicId));else details.append(el('li',null,label))}
  }catch(e){if(valid())show('Could not load friends. Refresh to retry.')}
  finally{if(seq===epoch){busy=false;refresh.disabled=false;syncHeader()}}
 }
 async function request(choice=null){
  if(busy||!dialog.open||!opened?.sessionId)return;
  const captured=opened,seq=++epoch,expected=review;
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  busy=true;show(choice?'Checking the latest plan…':'Refreshing shared workout…',[],null);
  try{
   const t={ownerId:captured.ownerId,generation:captured.generation};
   if(await departureControls(captured,{pendingOnly:true}))return;
   if(!valid())return;
   if(cancelFlow){const pending=(await cancelFlow.inspect(t)).find(e=>e.workoutId===captured.workoutId&&e.status==='cancel-pending');if(!valid())return;if(pending){await cancellationControls(captured);return}}
   const full=await transport.structureSnapshot(t,captured.sessionId);
   if(!valid())return;
   const roster=await getRoster(t,captured.sessionId);
   if(!valid())return;
   const participation=await participantRows(t,captured.sessionId,roster);
   if(!valid())return;
   const observed=core.reviewSharedStructure(t,full);
   if(!choice||observed.status!=='review-required'||expected?.planRevision!==observed.planRevision){present(full,observed,participation);renderAuthority(captured,full,roster);await cancellationControls(captured,roster);await departureControls(captured);return}
   if(choice==='accept'&&(workoutSetEditSession||workoutHoldClock||firstExerciseWeightSeedTimers.size)){
    present(full,observed);status.textContent='Finish your current set edit or hold timer before applying shared changes.';return;
   }
   const result=core.reviewSharedStructure(t,full,{planRevision:expected.planRevision,choice});
   if(result.status==='controls-busy'){present(full,observed);status.textContent='Workout controls are busy. Try again after your current input settles.';return}
   if(result.status==='applied'&&activeViewId()==='workout'){
    try{renderWorkout()}catch(e){show('Shared changes were saved. Reopen the workout view to refresh the display.',labels(full.snapshot.slots));return}
   }
   show(result.status==='declined'?'Your personal workout was kept.':'Shared changes applied. Your existing work was preserved.',labels(full.snapshot.slots));
  }catch(e){
   if(valid()){show(e?.code==='42501'?'Shared workout access is unavailable. Your personal workout is unchanged.':'Could not review the shared plan safely. Your personal workout is unchanged. Refresh to retry.');try{if(!await cancellationControls(captured))await departureControls(captured)}catch{}}
  }finally{
   if(seq===epoch){busy=false;accept.disabled=decline.disabled=refresh.disabled=false;syncHeader()}
  }
 }
 button.addEventListener('click',()=>{
  if(button.hidden||dialog.open||inviting||changingPermission||editing||cancelling||departing)return;
  opened=ownContext();button.setAttribute('aria-expanded','true');dialog.showModal();
  if(opened.sessionId)request();else if(friendsFlow)showFriends();else show('This is a personal workout. Invite controls will be added in the next Connected interface checkpoint.');
 });
 close.addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{epoch++;busy=false;opened=null;review=null;button.setAttribute('aria-expanded','false');if(!button.hidden)button.focus()});
 refresh.addEventListener('click',()=>opened?.sessionId?request():showFriends());
 accept.addEventListener('click',()=>request('accept'));
 decline.addEventListener('click',()=>request('decline'));
 SwoleCatRuntime.events.addEventListener('state:saved',syncHeader);
 const observer=new MutationObserver(syncHeader);observer.observe(pause,{attributes:true,attributeFilter:['class','data-state']});
 // No polling writes or renderWorkout calls; it only changes indicators.
 // Avoid background requests and do not replace open dialog fields.
 if(typeof createWatch==='function'&&typeof transport.participants==='function'){
  watch=createWatch({getContext:ownContext,canRead:()=>document.visibilityState==='visible'&&!busy&&!inviting&&!changingPermission&&!editing&&!cancelling&&!departing,read:transport.participation||transport.participants,publish:result=>{watchResult=result;syncHeader()},intervalMs:watchIntervalMs,maxIntervalMs:30000});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')watch.wake();else{watchResult=null;syncHeader();watch.wake()}});
  window.addEventListener('pagehide',()=>watch.stop());
  window.addEventListener('pageshow',()=>{if(autoWatch)watch.start()});
  if(autoWatch)watch.start();
 }
 syncHeader();
 return {syncHeader,startLiveUpdates:()=>watch?.start(),stopLiveUpdates:()=>{watch?.stop();watchResult=null;syncHeader()}};
}
