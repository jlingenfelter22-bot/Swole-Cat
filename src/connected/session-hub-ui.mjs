// Development-only session hub. No auth, network, storage or normal boot.
// Caller must supply an already guarded lifecycle bound to verified workspace.
// A view never grants authority; every action rechecks the captured context.
export function mountConnectedSessionHub({document,entryParent,getIdentity,getLifecycle,canUse=()=>false,hasActiveWorkout,subscribe=()=>()=>{},readPlans=()=>[],exerciseName=id=>id,onFriends=null}){
 if(!document||!entryParent||![getIdentity,getLifecycle,canUse,hasActiveWorkout,subscribe,readPlans,exerciseName].every(f=>typeof f==='function')||document.getElementById('connectedSessionHub'))throw Error('Hub adapters required');
 const el=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n};
 const entry=el('button','Connected','btn secondary');entry.type='button';entry.id='connectedSessionHubEntry';entry.setAttribute('aria-haspopup','dialog');entry.setAttribute('aria-expanded','false');entryParent.append(entry);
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
 #connectedSessionHub select{display:block;min-height:44px;width:100%;box-sizing:border-box}
 #connectedSessionHub p,#connectedSessionHub li{overflow-wrap:anywhere;line-height:1.45}
 #connectedSessionHub :focus-visible{outline:2px solid currentColor;outline-offset:3px}
 #connectedSessionHubEntry[hidden]{display:none!important}
 `;document.head.append(style);
 let disposed=false,epoch=0,opened=null,busy=false,rendered=0,renderedActive=null;
 const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 function context(){try{if(canUse()!==true)return null;const t=getIdentity(),flow=getLifecycle();return t&&flow?{t:{...t},flow}:null}catch{return null}}
 function valid(n){const c=context();return !disposed&&dialog.open&&n===epoch&&c&&opened&&same(c.t,opened.t)&&c.flow===opened.flow}
 function closeView(){epoch++;rendered++;opened=null;renderedActive=null;body.replaceChildren();error.textContent='';status.textContent='';entry.setAttribute('aria-expanded','false');if(dialog.open)dialog.close()}
 function changed(){const c=context();entry.hidden=!c;if(dialog.open&&!valid(epoch)){closeView();return}if(dialog.open&&!busy&&renderedActive!==null&&renderedActive!==(hasActiveWorkout()===true))void refresh(epoch)}
 function button(parent,label,fn,n,v,primary=false){
  const b=el('button',label,primary?'btn':'btn secondary');b.type='button';
  b.addEventListener('click',()=>{if(valid(n)&&rendered===v&&!busy)void fn()});parent.append(b);return b;
 }
 function section(label){const s=el('section');s.append(el('h3',label));body.append(s);return s}
 function select(parent,label,items){
  const l=el('label',label),n=el('select');n.setAttribute('aria-label',label);n.dataset.appSelectNative='1';
  for(const item of items){const o=el('option',item.label);o.value=item.value;n.append(o)}
  l.append(n);parent.append(l);return n;
 }
 async function perform(n,fn,{preview=false}={}){
  if(!valid(n)||busy)return;
  busy=true;rendered++;body.replaceChildren();error.textContent='';status.textContent='Checking Connected…';
  try{
   const result=await fn();
   if(!valid(n))return;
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
  let peers=[],plans=[];
  if(!active&&pending.status==='ready'&&!lobbies.length&&guest.status==='ready'&&!dropins.length){
   peers=await flow.prestart.candidates(t);if(!valid(n))return;
   plans=readPlans(t);if(!Array.isArray(plans))throw Error('Plans unavailable');
  }
  if(!valid(n))return;
  body.replaceChildren();const v=++rendered;
  status.textContent=active?'Your personal workout is active.':'Train together, at your own pace.';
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
 function refresh(n=epoch){return perform(n,async()=>{})}
 function open(){if(disposed||dialog.open||busy)return false;const c=context();if(!c)return false;opened=c;epoch++;entry.setAttribute('aria-expanded','true');dialog.showModal();void refresh(epoch);return true}
 entry.addEventListener('click',open);close.addEventListener('click',closeView);dialog.addEventListener('cancel',e=>{e.preventDefault();closeView()});
 dialog.addEventListener('close',()=>{if(!dialog.open&&opened)closeView()});
 const unsubscribe=subscribe(changed);changed();
 return Object.freeze({open,refreshView:changed,close(){if(disposed)return;closeView();disposed=true;unsubscribe();entry.remove();dialog.remove();style.remove()}});
}
