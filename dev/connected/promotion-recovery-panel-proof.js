// Isolated recovery surface for invitations whose original workout is
// no longer active. Local discovery only; status and cancel are explicit.
function mountPromotionRecoveryPanel({getIdentity,flow}){
 const home=document.getElementById('home');
 if(!home||document.getElementById('connectedInvitationRecovery'))throw Error('Missing recovery home entry');
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const panel=el('section',null,'card');panel.id='connectedInvitationRecovery';panel.hidden=true;panel.setAttribute('aria-label','Invitation recovery');
 const title=el('h2','Connected invitation recovery'),status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const actions=el('div',null,'actions');panel.append(title,status,actions);home.insertBefore(panel,home.firstChild);
 const style=el('style');style.textContent='#connectedInvitationRecovery[hidden]{display:none!important}';document.head.append(style);
 let epoch=0,busy=false,dirty=false,owner=null;
 const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 const eligible=e=>e.workoutId!==state.activeWorkout?.id;
 const valid=(t,n,e=null)=>n===epoch&&same(t,getIdentity())&&(!e||eligible(e));
 function show(message){status.textContent=message;actions.replaceChildren();panel.hidden=false}
 function action(label,fn){const b=el('button',label,'btn secondary');b.type='button';b.addEventListener('click',fn);actions.append(b)}
 async function refresh(){
  if(busy){dirty=true;return}
  const t=getIdentity(),n=++epoch;
  if(!same(owner,t)){panel.hidden=true;actions.replaceChildren();owner=t}
  try{
   const rows=(await flow.inspect(t)).filter(eligible);if(!valid(t,n))return;
   if(!rows.length){panel.hidden=true;actions.replaceChildren();return}
   show('A previous invitation needs attention. Your personal workouts remain saved.');
   for(const e of rows){
    if(e.status==='cancel-pending')action('Retry invitation cancellation',()=>run(t,e,'cancel',n));
    else action('Check previous invitation',()=>run(t,e,'status',n));
   }
  }catch(e){if(valid(t,n)){show('Could not check previous invitations. Your personal history is unchanged.');action('Refresh recovery',refresh)}}
 }
 async function run(t,e,kind,expectedEpoch){
  if(busy||!valid(t,expectedEpoch,e))return;
  const n=++epoch;busy=true;dirty=false;
  show(kind==='status'?'Checking previous invitation…':'Recovering invitation cancellation…');
  try{
   if(kind==='status'){
    const remote=await flow.status(t,e.operationId);if(!valid(t,n,e))return;
    if(remote==='joined'){show('Your partner joined this session. Invitation cancellation is unavailable. Use Connected completion recovery if your workout is saved.');action('Check again',()=>run(t,e,'status',n));return}
    const label=({pending:'Invitation pending',declined:'Invitation declined',expired:'Invitation expired',ended:'Invitation ended',cancelled:'Invitation cancelled remotely',unavailable:'Invitation unavailable',unknown:'Invitation not yet confirmed'})[remote]||'Invitation status unconfirmed';
    show(label+'. You can cancel the original invitation without changing personal workout history.');
    action('Cancel previous invitation',()=>run(t,e,'cancel',n));
   }else{
    const result=await flow.cancel(t,e.operationId);if(!valid(t,n,e))return;
    if(result.status==='cancelled')show('Previous invitation cleared. Your personal workout history is unchanged.');
    else{show('Invitation could not be cancelled. Your partner may have joined.');action('Check again',()=>run(t,e,'status',n))}
   }
  }catch(err){
   if(valid(t,n,e)){show('Invitation recovery not confirmed. Your personal history is unchanged.');action(kind==='cancel'?'Retry invitation cancellation':'Check again',()=>run(t,e,kind,n))}
  }finally{
   busy=false;
   if(!valid(t,n,e)){panel.hidden=true;actions.replaceChildren();void refresh()}
   else if(dirty){dirty=false;/* Keep the result visible; next save/boot rediscovers journal. */}
  }
 }
 SwoleCatRuntime.events.addEventListener('state:saved',()=>{void refresh()});
 void refresh();
 return {refresh};
}
