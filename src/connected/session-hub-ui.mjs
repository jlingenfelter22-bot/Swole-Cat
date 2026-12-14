// Development-only session hub. No auth, network, storage or normal boot.
// Caller must supply an already guarded lifecycle bound to verified workspace.
// A view never grants authority; every action rechecks the captured context.
export function mountConnectedSessionHub({document,entryParent,workoutHeader=null,getIdentity,getLifecycle,canUse=()=>false,hasActiveWorkout,subscribe=()=>()=>{},readPlans=()=>[],exerciseName=id=>id,onFriends=null}){
 if(!document||!entryParent||![getIdentity,getLifecycle,canUse,hasActiveWorkout,subscribe,readPlans,exerciseName].every(f=>typeof f==='function')||document.getElementById('connectedSessionHub'))throw Error('Hub adapters required');
 const el=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n};
 const entry=el('button','Connected','btn secondary');entry.type='button';entry.id='connectedSessionHubEntry';entry.setAttribute('aria-haspopup','dialog');entry.setAttribute('aria-expanded','false');entryParent.append(entry);
 const header=workoutHeader?el('button','','pill header-control connected-header-control'):null;
 if(header){
  header.id='connectedLiveHubEntry';header.type='button';header.title='Connected';header.setAttribute('aria-label','Connected workout');header.setAttribute('aria-haspopup','dialog');header.setAttribute('aria-expanded','false');
  header.innerHTML='<svg class="header-control-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M17 12a5 5 0 0 1 4 5v3"/></svg>';
  workoutHeader.parent.insertBefore(header,workoutHeader.before);
 }
 const dialog=el('dialog');dialog.id='connectedSessionHub';dialog.setAttribute('aria-labelledby','connectedSessionHubTitle');
 const title=el('h2','Connected');title.id='connectedSessionHubTitle';
 const head=el('header');const close=el('button','Close','btn secondary');close.type='button';head.append(title,close);
 const status=el('p'),body=el('section'),error=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');error.setAttribute('role','alert');
 dialog.append(head,status,error,body,el('p','Your sets, weights and personal workout history remain private.','mini'));document.body.append(dialog);
 const style=el('style');style.textContent=`
 #connectedSessionHub{box-sizing:border-box;width:min(440px,calc(100% - 24px));max-height:calc(100dvh - 32px);overflow:auto;margin:auto;padding:20px;background:#0b111d;color:#e8eff9;border:1px solid #406080;border-radius:14px}
 #connectedSessionHub::backdrop{background:#03060cb8}
 #connectedSessionHub header{display:flex;align-items:center;justify-content:space-between;gap:12px}
 #connectedSessionHub h2{margin:0;font-size:1.2rem}
 #connectedSessionHub h3{font-size:1rem;margin:0 0 8px}
 #connectedSessionHub section section{border-top:1px solid #314258;padding:14px 0}
 #connectedSessionHub button{min-height:44px;margin:4px 6px 4px 0;max-width:100%;white-space:normal}
 #connectedSessionHub label{display:block;margin:8px 0}
 #connectedSessionHub select,#connectedSessionHub input{display:block;min-height:44px;width:100%;box-sizing:border-box}
 #connectedSessionHub fieldset{min-width:0;border:1px solid #314258;border-radius:8px;padding:10px;margin:12px 0}
 #connectedSessionHub p,#connectedSessionHub li{overflow-wrap:anywhere;line-height:1.45}
 #connectedSessionHub :focus-visible{outline:2px solid currentColor;outline-offset:3px}
 #connectedSessionHubEntry[hidden],#connectedLiveHubEntry[hidden]{display:none!important}
 #connectedLiveHubEntry{width:40px;min-width:40px;height:40px;padding:0;flex:none}
 #connectedLiveHubEntry svg{width:21px;height:21px}
 `;document.head.append(style);
 let disposed=false,epoch=0,opened=null,busy=false,rendered=0,renderedActive=null,notice='';
 const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 function context(){try{if(canUse()!==true)return null;const t=getIdentity(),flow=getLifecycle();return t&&flow?{t:{...t},flow}:null}catch{return null}}
 function valid(n){const c=context();return !disposed&&dialog.open&&n===epoch&&c&&opened&&same(c.t,opened.t)&&c.flow===opened.flow}
 function closeView(){opened?.flow.review?.invalidate();opened?.flow.edits?.invalidate();epoch++;rendered++;opened=null;renderedActive=null;body.replaceChildren();error.textContent='';status.textContent='';entry.setAttribute('aria-expanded','false');header?.setAttribute('aria-expanded','false');notice='';if(dialog.open)dialog.close()}
 function changed(){const c=context();entry.hidden=!c;if(header)header.hidden=!c||hasActiveWorkout()!==true;if(dialog.open&&!valid(epoch)){closeView();return}if(dialog.open&&!busy&&renderedActive!==null&&renderedActive!==(hasActiveWorkout()===true))void refresh(epoch)}
 function button(parent,label,fn,n,v,primary=false){
  const b=el('button',label,primary?'btn':'btn secondary');b.type='button';
  b.addEventListener('click',()=>{if(b.isConnected&&valid(n)&&rendered===v&&!busy)void fn()});parent.append(b);return b;
 }
 function section(label){const s=el('section');s.append(el('h3',label));body.append(s);return s}
 function select(parent,label,items){
  const l=el('label',label),n=el('select');n.setAttribute('aria-label',label);n.dataset.appSelectNative='1';
  for(const item of items){const o=el('option',item.label);o.value=item.value;n.append(o)}
  l.append(n);parent.append(l);return n;
 }
 async function perform(n,fn,{preview=false,review=false,editDraft=false}={}){
  if(!valid(n)||busy)return;
  busy=true;rendered++;body.replaceChildren();error.textContent='';status.textContent='Checking Connected…';
  try{
   const result=await fn();
   if(!valid(n))return;
   if(editDraft){renderEditDraft(n,result);return}
   if(review&&result?.status==='review-required'){
    const v=++rendered;status.textContent='Review shared changes';const p=section('Proposed shared exercise plan');
    p.append(el('p','Review the new targets and order. Completed sets and personal history are preserved.'));
    const list=el('ul');
    for(const s of result.slots){const factor=s.measurement==='reps'?1:1000,unit=s.measurement==='reps'?'reps':s.measurement==='duration'?'seconds':'meters';list.append(el('li',exerciseName(s.exerciseId)+' · '+s.workingSets+' sets · '+s.min/factor+' to '+s.max/factor+' '+unit))}
    p.append(list);const {t,flow}=opened;
    button(p,'Accept shared changes',()=>perform(n,()=>flow.review.decide(t,result.reviewId,'accept')),n,v,true);
    button(p,'Keep my personal plan',()=>perform(n,()=>flow.review.decide(t,result.reviewId,'decline')),n,v);
    button(p,'Back without deciding',()=>{flow.review.invalidate();return refresh(n)},n,v);return;
   }
   if(preview){
    busy=false;const v=++rendered;status.textContent='Workout preview';const p=section('Shared exercise plan'),list=el('ul');
    for(const s of result.slots){
     const factor=s.measurement==='duration'?1000:s.measurement==='distance'?1000:1;
     const unit=s.measurement==='duration'?'seconds':s.measurement==='distance'?'meters':'reps';
     list.append(el('li',exerciseName(s.exerciseId)+' · '+s.workingSets+' sets · '+s.min/factor+' to '+s.max/factor+' '+unit));
    }
    p.append(list);button(p,'Back to invitations',()=>refresh(n),n,v);return;
   }
   if(!valid(n))return;
   notice=({'shared-edit-confirmed':'Shared edit confirmed. Review the shared plan before applying it locally.','permission-confirmed':'Permission request confirmed. Current access is shown below.',applied:'Shared changes applied. Personal progress preserved.',declined:'Shared changes declined. Your personal plan was kept.',current:'Your shared plan is current.',finished:'Your shared completion is confirmed.',closed:'Shared session closed.',departed:'You left the shared session. Personal training remains available.',cancelled:'Invitation cancelled.',released:'Unresolved join released.', 'partner-active':'Your partner is still training. Close the session after they finish.', 'refresh-required':'Session changed. Review and retry explicitly.', 'not-cancelled':'Invitation could not be cancelled. Refresh to check the session.', 'review-required':'Local membership requires review.'})[result?.status]||'';
   await load(n);
  }catch{
   if(valid(n)){status.textContent='Request not confirmed. Refresh before continuing.';error.textContent='Check your current workout and refresh before retrying.';const v=++rendered;button(body,'Refresh',()=>refresh(n),n,v)}
  }finally{busy=false;if(!valid(n)&&dialog.open)closeView()}
 }
 async function load(n){
  const {t,flow}=opened;
  const [pending,lobbies,guest,dropins]=await Promise.all([flow.prestart.inspect(t),flow.prestart.list(t),flow.guest.inspect(t),flow.guest.list(t)]);
  if(!valid(n))return;
  const active=hasActiveWorkout()===true;renderedActive=active;
  const live=flow.live?await flow.live.inspect(t):null;
  if(!valid(n))return;
  // Independent terminal lists: an inaccessible membership must not hide
  // an unrelated saved completion or cause an automatic retry.
  let terminals=[],unavailable=false;
  if(flow.live){
   const reads=await Promise.allSettled([flow.finish.pending(t),flow.close.pending(t),flow.departure.pending(t),flow.cancellation.inspect(t)]);
   if(!valid(n))return;
   terminals=reads.map(x=>x.status==='fulfilled'?x.value:[]);
   unavailable=reads.some(x=>x.status==='rejected');
  }
  let permissions=null,permissionUnavailable=false;
  if(flow.permissions&&live?.workoutId&&live.recovery?.status==='attached'&&(live.session?.role==='host'||live.session?.status==='unconfirmed')){
   try{permissions=await flow.permissions.inspect(t)}catch{permissionUnavailable=true}
   if(!valid(n))return;
  }
  let editPending=[],editUnavailable=false;
  if(flow.edits&&live?.workoutId&&live.recovery?.status==='attached'){
   try{editPending=await flow.edits.pending(t);if(!Array.isArray(editPending))throw Error('Invalid pending edits')}catch{editUnavailable=true}
   if(!valid(n))return;
  }
  let peers=[],plans=[];
  if((!active||live?.workoutId&&!live.recovery)&&pending.status==='ready'&&!lobbies.length&&guest.status==='ready'&&!dropins.length){
   peers=await flow.prestart.candidates(t);if(!valid(n))return;
   plans=readPlans(t);if(!Array.isArray(plans))throw Error('Plans unavailable');
  }
  if(!valid(n))return;
  body.replaceChildren();const v=++rendered;
  status.textContent=active?'Your personal workout is active.':'Train together, at your own pace.';
  if(notice)body.append(el('p',notice));
  button(body,'Refresh',()=>refresh(n),n,v);
  if(onFriends)button(body,'Friends',()=>{closeView();onFriends()},n,v);
  const recovery=section('Pending recovery');
  const run=(fn,opts)=>()=>perform(n,fn,opts);
  if(pending.status==='invite-unconfirmed'){
   recovery.append(el('p','An invitation could not be confirmed.'));
   if(!active)button(recovery,'Retry invitation',run(()=>flow.prestart.retryInvite(t,pending.operationId)),n,v);
   button(recovery,'Cancel unresolved invitation',run(()=>flow.prestart.cancelUnconfirmed(t,pending.operationId)),n,v);
  }else if(pending.status==='invite-cancel-pending'){
   recovery.append(el('p','Invitation cancellation not confirmed.'));
   button(recovery,'Retry cancellation',run(()=>flow.prestart.cancelUnconfirmed(t,pending.operationId)),n,v);
  }else if(guest.operationId&&['prepared','sending','received','committing','join-release-pending'].includes(guest.status)){
   recovery.append(el('p','A previous join requires review.'));
   if(!active&&guest.status!=='join-release-pending')button(recovery,'Recover join',run(()=>flow.guest.retry(t,guest.operationId)),n,v);
   if(['prepared','sending','join-release-pending'].includes(guest.status))button(recovery,'Release unresolved join',run(()=>flow.guest.release(t,guest.operationId)),n,v);
  }else recovery.append(el('p',guest.status==='review-required'?'An existing shared operation needs review.':'No unresolved invitation or join.'));
  if(live){
   const current=section('Live workout');
   const s=live.session;
   if(s?.status==='confirmed'){
    current.append(el('p',s.role==='host'?'Hosting shared workout':s.role==='editor'?'Shared workout · Editor':'Shared workout · Participant'));
    current.append(el('p',({active:'Partner joined.',finished:'Partner finished.',left:'Partner left.',pending:'Invitation pending.',declined:'Invitation declined.',expired:'Invitation expired.',ended:'Invitation ended.'})[s.peerStatus]||'Partner status unknown.'));
    if(s.changesAvailable||s.needsReview)current.append(el('p','Shared changes require review. Your personal progress stays local.'));
    if(flow.review&&s.sessionStatus==='active'&&!s.needsReview&&live.recovery?.status==='attached')button(current,'Review shared plan',run(()=>flow.review.observe(t),{review:true}),n,v);
   }else if(s?.status==='unconfirmed')current.append(el('p','Partner status not confirmed. Refresh to check.'));
   else if(active&&!live.recovery&&pending.status==='ready'&&guest.status==='ready'&&!lobbies.length&&!dropins.length&&peers.length){
    const partner=select(current,'Invite workout partner',peers.map(p=>({value:p.publicId,label:'@'+p.handle})));
    button(current,'Invite to current workout',run(()=>flow.host.invite(t,live.workoutId,partner.value)),n,v,true);
   }else if(active)current.append(el('p','Personal workout stays available.'));
   if(flow.edits&&live.workoutId&&live.recovery?.status==='attached'){
    const panel=section('Shared workout editing');
    if(editUnavailable)panel.append(el('p','Shared edit status not confirmed. Refresh to check.'));
    else if(editPending.length){
     panel.append(el('p','A previous shared edit is unresolved. Retry the original request before making another edit.'));
     for(const e of editPending)button(panel,'Retry shared edit',run(()=>flow.edits.retry(t,e.operationId)),n,v);
    }else if(permissions?.status==='pending')panel.append(el('p','Resolve the pending permission request first.'));
    else if(s?.status==='confirmed'&&['host','editor'].includes(s.role)&&s.sessionStatus==='active'){
     if(s.changesAvailable||s.needsReview)panel.append(el('p','Review the current shared plan before editing.'));
     else button(panel,'Edit shared workout',run(()=>flow.edits.observe(t),{editDraft:true}),n,v,true);
    }else panel.append(el('p','Shared editing requires active host or editor access.'));
   }
   if(permissions||permissionUnavailable){
    const panel=section('Partner editing permissions');
    if(permissionUnavailable)panel.append(el('p','Permissions not confirmed. Refresh to check.'));
    else if(permissions.status==='pending'){
     panel.append(el('p','A previous permission request is unresolved. Retry that request before changing permissions again.'));
     button(panel,'Retry permission request',run(()=>flow.permissions.retry(t,permissions.operationId)),n,v);
    }else if(editPending.length||editUnavailable)panel.append(el('p','Resolve shared edit status before changing permissions.'));
    else if(permissions.status==='ready'){
     const allow=permissions.role==='participant';
     panel.append(el('p',allow?'Your partner can track their own workout. Only you can edit the shared plan.':'Your partner can edit the shared workout plan.'));
     button(panel,allow?'Allow partner editing':'Revoke partner editing',async()=>{
      const message=allow?'Allow your partner to edit the shared workout plan?':'Return shared plan editing control to the host only?';
      if(document.defaultView?.confirm(message)!==true||!valid(n)||rendered!==v)return;
      await perform(n,()=>flow.permissions.change(t,{operationId:permissions.operationId,revision:permissions.revision,participantId:permissions.participantId,allow}));
     },n,v);
    }else panel.append(el('p','An active partner is required to change editing permissions.'));
   }
   const e=live.recovery;
   if(e?.kind==='promote'&&e.workoutId===live.workoutId&&['prepared','sending','received','committing'].includes(e.status))button(current,'Recover host invitation',run(()=>flow.host.retry(t,e.workoutId,e.operationId)),n,v);
   if(e?.kind==='prestart'&&e.status==='committing')button(current,'Recover shared launch',run(()=>flow.prestart.attach(t,e.lobbyId)),n,v);
   if(e?.kind==='join'&&e.status==='committing'&&active)button(current,'Recover joined workout',run(()=>flow.guest.retry(t,e.operationId)),n,v);
   const [finishes=[],closes=[],departures=[],cancels=[]]=terminals;
   const completion=section('Shared session recovery');
   if(unavailable)completion.append(el('p','Some recovery actions are unavailable. Refresh to check.'));
   if(!finishes.length&&!closes.length&&!departures.length&&!cancels.length)completion.append(el('p','No pending session actions.'));
   for(const e of finishes)button(completion,'Confirm shared completion',run(()=>flow.finish.reconcile(t,e.operationId)),n,v,true);
   for(const e of closes)button(completion,'Close shared session',run(()=>flow.close.reconcile(t,e.operationId)),n,v,true);
   for(const e of departures)button(completion,e.status==='departing'?'Retry departure':'Leave shared session',async()=>{
    if(document.defaultView?.confirm('Leave the shared session? Your personal training is kept.')===true&&valid(n)&&rendered===v)await perform(n,()=>flow.departure.leave(t,e.operationId));
   },n,v);
   for(const e of cancels)button(completion,e.status==='cancel-pending'?'Retry host cancellation':'Cancel host invitation',async()=>{
    if(document.defaultView?.confirm('Cancel this invitation?')===true&&valid(n)&&rendered===v)await perform(n,()=>flow.cancellation.cancel(t,e.operationId));
   },n,v);
  }
  const invites=section('Workout invitations');
  if(!lobbies.length&&!dropins.length)invites.append(el('p','No current invitations.'));
  for(const l of lobbies){
   const row=el('div');row.append(el('p','@'+l.peer.handle+' · '+({pending:'Pending',accepted:'Accepted',started:'Started'})[l.status]));invites.append(row);
   if(l.status==='started'){
    if(!active&&pending.status==='ready')button(row,'Launch my workout',run(()=>flow.prestart.attach(t,l.lobbyId)),n,v,true);
    continue;
   }
   button(row,'Preview workout',run(()=>flow.prestart.preview(t,l.lobbyId,l.revision),{preview:true}),n,v);
   if(pending.status!=='ready'||guest.status!=='ready')continue;
   if(l.direction==='incoming'){
    if(l.status==='pending'&&!active)button(row,'Accept invitation',run(()=>flow.prestart.respond(t,l.lobbyId,l.revision,'accept')),n,v,true);
    button(row,'Decline invitation',run(()=>flow.prestart.respond(t,l.lobbyId,l.revision,'decline')),n,v);
   }else{
    if(l.status==='accepted'&&!active)button(row,'Start shared session',run(()=>flow.prestart.start(t,l.lobbyId,l.revision)),n,v,true);
    button(row,'Cancel invitation',run(()=>flow.prestart.respond(t,l.lobbyId,l.revision,'cancel')),n,v);
   }
  }
  for(const l of dropins){
   const row=el('div');row.append(el('p','@'+l.peer.handle+' · Workout in progress'));invites.append(row);
   if(pending.status==='ready'&&guest.status==='ready'){
    if(!active)button(row,'Join ongoing workout',run(()=>flow.guest.join(t,l.lobbyId,l.revision)),n,v,true);
    button(row,'Decline ongoing invitation',run(()=>flow.guest.decline(t,l.lobbyId,l.revision)),n,v);
   }
  }
  if(!active&&pending.status==='ready'&&guest.status==='ready'&&!lobbies.length&&!dropins.length){
   const create=section('Start together');
   if(!peers.length||!plans.length)create.append(el('p','An accepted friend and a saved workout are needed.'));
   else{
    const peer=select(create,'Workout partner',peers.map(p=>({value:p.publicId,label:'@'+p.handle})));
    const plan=select(create,'Workout plan',plans.map(p=>({value:p.id,label:p.name})));
    button(create,'Send invitation',async()=>{
     const selected=plans.find(p=>p.id===plan.value);if(selected)await perform(n,()=>flow.prestart.invite(t,peer.value,structuredClone(selected.slots)));
    },n,v,true);
   }
  }
 }
 function renderEditDraft(n,draft){
  if(!draft?.draftId||!Array.isArray(draft.slots)||!draft.slots.length||!Array.isArray(draft.catalog))throw Error('Shared edit draft unavailable');
  const {t,flow}=opened,v=++rendered;
  status.textContent='Edit shared workout';
  const p=section('Choose one shared change');
  p.append(el('p','Changes update the shared plan, not anyone’s personal sets or weights. Review the plan again after sending.'));
  const label=s=>exerciseName(s.exerciseId);
  const chosen=select(p,'Exercise to edit',draft.slots.map((s,i)=>({value:s.slotId,label:(i+1)+'. '+label(s)})));
  const controls=el('div');p.append(controls);
  const msg=el('p');msg.setAttribute('role','alert');p.append(msg);
  const selected=()=>draft.slots.find(s=>s.slotId===chosen.value);
  const integer=(input,factor=1)=>{
   if(!input.value.trim()||!input.checkValidity())throw Error('Enter a valid target');
   const x=Number(input.value)*factor,y=Math.round(x);
   if(!Number.isSafeInteger(y)||y<1||Math.abs(x-y)>1e-6)throw Error('Enter a valid target');
   return y;
  };
  function numeric(parent,name,value,min,max,step){
   const l=el('label',name),input=el('input');input.type='number';input.required=true;input.min=String(min);input.max=String(max);input.step=String(step);input.value=String(value);input.setAttribute('aria-label',name);l.append(input);parent.append(l);return input;
  }
  function send(change,summary){
   if(!valid(n)||rendered!==v||busy)return;
   if(document.defaultView?.confirm(summary+'? Send this change to the shared plan?')!==true)return;
   if(!valid(n)||rendered!==v||busy)return;
   return perform(n,()=>flow.edits.submit(t,draft.draftId,change));
  }
  function rebuild(){
   controls.replaceChildren();msg.textContent='';const s=selected();if(!s)return;
   const index=draft.slots.indexOf(s),factor=s.measurement==='reps'?1:1000,unit=s.measurement==='reps'?'reps':s.measurement==='duration'?'seconds':'meters';
   const maximum=s.measurement==='reps'?10000:s.measurement==='duration'?86400:1000000;
   controls.append(el('p',label(s)+' · '+s.workingSets+' sets · '+s.min/factor+' to '+s.max/factor+' '+unit));
   const targets=el('fieldset');targets.append(el('legend','Shared targets'));controls.append(targets);
   const sets=numeric(targets,'Working sets',s.workingSets,1,20,1),min=numeric(targets,'Minimum '+unit,s.min/factor,1/factor,maximum,1/factor),max=numeric(targets,'Maximum '+unit,s.max/factor,1/factor,maximum,1/factor);
   const readTargets=()=>{
    const values={workingSets:integer(sets),min:integer(min,factor),max:integer(max,factor)};
    if(values.min>values.max)throw Error('Minimum must not exceed maximum');
    return values;
   };
   const checked=fn=>()=>{try{msg.textContent='';return fn()}catch{msg.textContent='Enter valid targets. Minimum cannot exceed maximum.'}};
   if(s.measurement!=='reps'){
    for(const field of [sets,min,max])field.disabled=true;
    targets.append(el('p','Shared duration and distance targets are read-only for now. Personal targets can still be edited locally.'));
   }else button(targets,'Send target change',checked(()=>{
    const values=readTargets();
    if(values.workingSets===s.workingSets&&values.min===s.min&&values.max===s.max){msg.textContent='Targets are unchanged.';return}
    return send({type:'targets',slotId:s.slotId,...values},'Update '+label(s)+' to '+values.workingSets+' sets, '+values.min/factor+' to '+values.max/factor+' '+unit);
   }),n,v);
   const order=el('fieldset');order.append(el('legend','Exercise order'));controls.append(order);
   const move=delta=>{
    const ids=draft.slots.map(x=>x.slotId),to=index+delta;
    if(to<0||to>=ids.length)return;
    [ids[index],ids[to]]=[ids[to],ids[index]];
    return send({type:'reorder',slotIds:ids},'Move '+label(s)+' to position '+(to+1));
   };
   button(order,'Move exercise up',()=>move(-1),n,v).disabled=index===0;
   button(order,'Move exercise down',()=>move(1),n,v).disabled=index===draft.slots.length-1;
   if(s.measurement==='reps'){
    const options=draft.catalog.filter(x=>x.measurement==='reps'&&x.exerciseId!==s.exerciseId).map(x=>({value:x.exerciseId,label:exerciseName(x.exerciseId)})).sort((a,b)=>a.label.localeCompare(b.label));
    if(options.length){
     const replace=el('fieldset');replace.append(el('legend','Replacement exercise'));controls.append(replace);
     const picker=select(replace,'Replacement exercise',options);
     replace.append(el('p','Replacement uses the targets above. Previous completed sets remain in your personal workout.'));
     button(replace,'Send replacement',checked(()=>{
      const values=readTargets(),id=document.defaultView.crypto.randomUUID();
      return send({type:'replace',slotId:s.slotId,newSlotId:id,exerciseId:picker.value,...values},'Replace '+label(s)+' with '+exerciseName(picker.value));
     }),n,v);
    }
   }
  }
  chosen.addEventListener('change',()=>{if(valid(n)&&rendered===v&&!busy)rebuild()});rebuild();
  button(p,'Back without sending',()=>{flow.edits.invalidate();return refresh(n)},n,v);
 }
 function refresh(n=epoch){opened?.flow.edits?.invalidate();return perform(n,async()=>{})}
 function open(){if(disposed||dialog.open||busy)return false;const c=context();if(!c)return false;opened=c;epoch++;entry.setAttribute('aria-expanded','true');header?.setAttribute('aria-expanded','true');dialog.showModal();void refresh(epoch);return true}
 entry.addEventListener('click',open);header?.addEventListener('click',open);close.addEventListener('click',closeView);dialog.addEventListener('cancel',e=>{e.preventDefault();closeView()});
 dialog.addEventListener('close',()=>{if(!dialog.open&&opened)closeView()});
 const unsubscribe=subscribe(changed);changed();
 return Object.freeze({open,refreshView:changed,close(){if(disposed)return;closeView();disposed=true;unsubscribe();entry.remove();header?.remove();dialog.remove();style.remove()}});
}
