// Isolated home entry, never bundled. Read on explicit open/refresh.
function mountIncomingWorkoutPanel({getIdentity,flow,onSettled=()=>{},profileGate=null}){
 const home=document.getElementById('home');
 if(!home||document.getElementById('incomingWorkoutBtn'))throw Error('Missing home entry');
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const button=el('button','Workout invitations','btn secondary');button.id='incomingWorkoutBtn';button.type='button';button.setAttribute('aria-haspopup','dialog');
 home.insertBefore(button,home.firstChild);
 const dialog=el('dialog');dialog.id='incomingWorkoutDialog';dialog.setAttribute('aria-labelledby','incomingWorkoutTitle');
 dialog.style.cssText='box-sizing:border-box;width:min(420px,calc(100% - 24px));max-height:85dvh;overflow:auto;margin:auto;padding:18px;background:#0b111d;color:#e8eff9;border:1px solid #406080;border-radius:12px';
 const title=el('h2','Workout invitations');title.id='incomingWorkoutTitle';
 const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const rows=el('div'),refresh=el('button','Refresh','btn secondary'),close=el('button','Close','btn secondary');
 refresh.type=close.type='button';dialog.append(title,status,rows,refresh,close);document.body.append(dialog);
 let epoch=0,busy=false,mutating=false,openedIdentity=null;
 const same=(a,b)=>a&&b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 function show(message){status.textContent=message;rows.replaceChildren();refresh.disabled=busy}
 function action(text,fn,parent){const b=el('button',text,'btn small');b.type='button';b.addEventListener('click',fn);parent.append(b);return b}
 async function load(){
  if(busy||mutating||!dialog.open)return;
  const t=getIdentity(),seq=++epoch,valid=()=>dialog.open&&seq===epoch&&same(t,getIdentity());
  busy=true;show('Checking invitations…');
  try{
   const pending=await flow.inspect(t);if(!valid())return;
   if(pending.status!=='ready'){
    show('A previous Connected operation needs recovery.');
    if(pending.operationId&&['prepared','sending','received','committing','attached'].includes(pending.status)&&!state.activeWorkout)action('Retry join',()=>{if(valid())void mutate(t,()=>flow.retry(t,pending.operationId),'join')},rows);
    if(pending.operationId&&typeof flow.release==='function'){
     if(pending.status==='join-release-pending'){
      show('Invitation release needs confirmation. Your personal workout is unchanged.');
      action('Retry invitation release',()=>{if(valid())void mutate(t,()=>flow.release(t,pending.operationId),'release')},rows);
     }else if(['prepared','sending'].includes(pending.status)){
      action('Release unconfirmed join',()=>{
       if(busy||mutating||!valid())return;
       show('Release this unconfirmed join? Your existing personal workouts will not change. If the server accepted the request, only your membership will end.');
       action('Confirm release',()=>{if(valid())void mutate(t,()=>flow.release(t,pending.operationId),'release')},rows);
       action('Back',()=>{if(valid())void load()},rows);
      },rows);
     }
    }
    return;
   }
   if(profileGate){
    const allowed=await profileGate.authorize(t);if(!valid())return;
    if(!allowed){show('Confirm your Connected profile before checking invitations.');
     action('Set up or check profile',()=>{if(!valid())return;dialog.close();profileGate.open(()=>{if(same(t,getIdentity()))button.click()})},rows);return}
   }
   const invites=await flow.list(t);if(!valid())return;
   show(invites.length?'Incoming workout invitations':'No pending workout invitations.');
   for(const r of invites){
    const card=el('div',null,'card');card.style.margin='8px 0';
    card.append(el('p',r.peer.displayName+' invited you to a workout.'));
    const join=action('Join workout',()=>mutate(t,()=>flow.join(t,r.lobbyId,r.revision),'join'),card);
    join.disabled=!!state.activeWorkout;
    if(state.activeWorkout)card.append(el('p','Finish or cancel your existing workout before joining.'));
    action('Decline',()=>mutate(t,()=>flow.decline(t,r.lobbyId,r.revision),'decline'),card);
    rows.append(card);
   }
  }catch(e){if(valid())show('Could not confirm invitations. Refresh to retry.')}
  finally{if(seq===epoch){busy=false;refresh.disabled=false}}
 }
 async function mutate(t,fn,kind){
  if(busy||mutating||!dialog.open||!same(t,getIdentity()))return;
  if(kind==='join'&&state.activeWorkout){show('Your current workout is still active. Finish it before joining. Refresh to review invitations.');return;}
  const seq=++epoch,valid=()=>dialog.open&&seq===epoch&&same(t,getIdentity());
  busy=mutating=true;show(kind==='release'?'Releasing saved invitation…':kind==='join'?'Joining workout…':'Declining invitation…');
  try{
   // Only new social actions require a fresh profile. Saved operations
   // retain their narrow recovery path after opt-out or revocation.
   if(profileGate&&kind!=='release'){
    const pending=await flow.inspect(t);if(!valid())return;
    if(pending.status==='ready'&&!await profileGate.authorize(t)){if(valid())show('Connected profile not confirmed. Refresh before responding.');return}
    if(!valid())return;
   }
   const result=await fn();if(!valid())return;
   if(kind==='release'){if(result.status!=='released')throw Error('Release unconfirmed');show('Invitation released. Your personal workout is unchanged. Refresh to check invitations.');return}
   if(kind==='decline'&&result===true){show('Invitation declined.');return}
   if(result.status==='attached'&&state.activeWorkout?.id===result.workoutId){
    show('Workout joined.');
    try{updateActiveWorkoutChrome();renderWorkout();go('workout');dialog.close()}
    catch(e){show('Workout joined and saved. Resume it from the workout header.')}
   }else show('Join needs recovery. Refresh to check the saved request.');
  }catch(e){if(valid())show(kind==='release'?'Invitation release not confirmed. Your personal workout is unchanged. Refresh to recover.':e?.code==='40001'?'Invitation changed. Refresh before responding.':e?.code==='42501'?'Invitation is no longer available. Refresh to check.':'Request could not be confirmed. Refresh to check or retry.')}
  finally{
   mutating=false;if(seq===epoch){busy=false;refresh.disabled=false}
   // A failed local launch may change only the journal, not core state.
   // Refresh recovery surfaces even without a state:saved event.
   if(same(t,getIdentity()))onSettled();
  }
 }
 button.addEventListener('click',()=>{if(!mutating&&!dialog.open){openedIdentity=getIdentity();dialog.showModal();load()}});
 refresh.addEventListener('click',load);close.addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{epoch++;busy=false;openedIdentity=null;if(button.isConnected&&activeViewId()==='home')button.focus()});
 SwoleCatRuntime.events.addEventListener('state:saved',()=>{if(dialog.open&&!same(openedIdentity,getIdentity()))dialog.close()});
 return {load};
}
