// Developer-only Connected header and review surface. Loaded only by
// isolated browser fixture; never part of the production bundle.
function mountConnectedWorkoutPanel({getIdentity,core,transport,friendsFlow=null}){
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
 @media(max-width:360px){#connectedWorkoutBtn{width:36px;min-width:36px;height:38px}}
 `;document.head.append(style);
 const dialog=el('dialog');dialog.id='connectedWorkoutDialog';dialog.setAttribute('aria-labelledby','connectedWorkoutTitle');
 const head=el('div','connected-panel-head'),title=el('h2',null,'Connected workout');title.id='connectedWorkoutTitle';
 const close=el('button','btn secondary connected-panel-close','Close');close.type='button';head.append(title,close);
 const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const details=el('ul','connected-panel-list'),actions=el('div','connected-panel-actions');
 const refresh=el('button','btn secondary','Refresh'),accept=el('button','btn','Apply changes'),decline=el('button','btn secondary','Keep my workout');
 for(const b of [refresh,accept,decline])b.type='button';
 actions.append(refresh,accept,decline);dialog.append(head,status,details,actions);document.body.append(dialog);
 let epoch=0,busy=false,review=null,opened=null;
 const association=()=>state.activeWorkout?.connectedLocalProof?.association;
 const ownContext=()=>{const t=getIdentity(),w=state.activeWorkout,a=association();return {ownerId:t.ownerId,generation:t.generation,workoutId:w?.id,sessionId:a&&!a.detached?a.sessionId:null}};
 const same=(a,b)=>a&&b&&a.ownerId===b.ownerId&&a.generation===b.generation&&a.workoutId===b.workoutId&&a.sessionId===b.sessionId;
 function syncHeader(){
  const a=association();
  button.hidden=!state.activeWorkout;
  button.dataset.connected=String(!!a&&!a.detached);
  const pending=!!(a?.pendingStructure||a?.pendingReplacement||a?.pendingBatch);
  button.dataset.pending=String(pending);
  button.setAttribute('aria-label',pending?'Connected workout, changes to review':a&&!a.detached?'Connected workout, active':'Connected workout');
  if(dialog.open&&(!state.activeWorkout||!same(opened,ownContext())))dialog.close();
 }
 function show(message,rows=[],proposal=null){
  status.textContent=message;details.replaceChildren(...rows.map(x=>el('li',null,x)));
  review=proposal;accept.hidden=decline.hidden=!proposal;refresh.hidden=!opened?.sessionId&&!friendsFlow;
  accept.disabled=decline.disabled=refresh.disabled=busy;
 }
 function labels(slots){return slots.map(x=>{const name=exById(x.exerciseId)?.name||x.exerciseId;return name+' · '+x.workingSets+' sets · '+x.min+'–'+x.max+(x.measurement==='reps'?' reps':' target units')})}
 function present(full,result){
  const a=association();
  if(result.status==='review-required'){
   const before=labels(a.slots),after=labels(full.snapshot.slots);
   const lines=['Current shared plan: '+before.join(' / '),'Proposed shared plan:',...after.map((x,i)=>(i+1)+'. '+x)];
   show('Shared plan update. Review the new order and targets. Your existing sets and private notes will be preserved.',lines,{planRevision:result.planRevision});
  }else show((a.role==='host'?'Hosting':'Participating in')+' an active shared workout. Your personal progress stays private.',labels(full.snapshot.slots));
 }
 // Read-only friend picker is an independent UI slice. No promotion
 // or journal mutation until the invitation coordinator is verified.
 async function showFriends(){
  if(busy||!dialog.open||opened?.sessionId||!friendsFlow)return;
  const captured=opened,seq=++epoch;
  const valid=()=>dialog.open&&seq===epoch&&same(captured,ownContext());
  busy=true;show('Loading your friends…');
  try{
   const ok=await friendsFlow.refresh();
   if(!valid())return;
   if(!ok){show('Could not confirm friends. Refresh to retry.');return}
   const peers=friendsFlow.invitationCandidates();
   show(peers.length?'Friends available to invite. Invitation sending is not enabled in this development checkpoint.':'No accepted friends available to invite.',peers.map(p=>p.displayName+' (@'+p.handle+')'));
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
   const full=await transport.structureSnapshot(t,captured.sessionId);
   if(!valid())return;
   const observed=core.reviewSharedStructure(t,full);
   if(!choice||observed.status!=='review-required'||expected?.planRevision!==observed.planRevision){present(full,observed);return}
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
   if(valid())show(e?.code==='42501'?'Shared workout access is unavailable. Your personal workout is unchanged.':'Could not review the shared plan safely. Your personal workout is unchanged. Refresh to retry.');
  }finally{
   if(seq===epoch){busy=false;accept.disabled=decline.disabled=refresh.disabled=false;syncHeader()}
  }
 }
 button.addEventListener('click',()=>{
  if(button.hidden||dialog.open)return;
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
 syncHeader();
 return {syncHeader};
}
