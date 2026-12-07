// Developer-only home completion card. Local evidence lookup is read-only.
// No network on save, boot or display; sending requires an explicit action.
function mountConnectedFinishPanel({getIdentity,flow,closeFlow=null,onSettled=()=>{}}){
 const home=document.getElementById('home');
 if(!home||document.getElementById('connectedFinishPanel'))throw Error('Missing completion home entry');
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const panel=el('section',null,'card');panel.id='connectedFinishPanel';panel.hidden=true;panel.setAttribute('aria-label','Connected completion');
 const title=el('h2','Connected completion'),status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const actions=el('div',null,'actions');
 panel.append(title,status,actions);home.insertBefore(panel,home.firstChild);
 const style=el('style');style.textContent='#connectedFinishPanel[hidden]{display:none!important}';document.head.append(style);
 let epoch=0,busy=false,dirty=false,shown=null;
 const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 const current=(t,n)=>n===epoch&&same(t,getIdentity());
 function show(message){status.textContent=message;actions.replaceChildren();panel.hidden=false}
 function closeActions(t,entries){
  for(const entry of entries){
   const b=el('button',entry.status==='sending'?'Retry shared session closure':'Check and close shared session','btn secondary');
   b.type='button';b.addEventListener('click',()=>closeSession(t,entry.operationId));actions.append(b);
  }
 }
 async function refresh({keepMessage=false}={}){
  if(busy){dirty=true;return}
  const t=getIdentity(),n=++epoch;
  if(!same(shown,t)){panel.hidden=true;actions.replaceChildren();shown=t;keepMessage=false}
  try{
   const pending=await flow.pending(t);if(!current(t,n))return;
   const closable=closeFlow?await closeFlow.pending(t):[];if(!current(t,n))return;
   if(!pending.length&&!closable.length){if(!keepMessage){panel.hidden=true;actions.replaceChildren()}return}
   if(!pending.length){show('Your personal workout is saved. The host can close the shared session once everyone has finished.');closeActions(t,closable);return}
   show('Your workout is saved on this device. Confirm completion with Connected when you have a connection.');
   for(const entry of pending){
    const b=el('button',entry.status==='finishing'?'Retry Connected completion':'Confirm Connected completion','btn secondary');
    b.type='button';b.addEventListener('click',()=>finish(t,entry.operationId));actions.append(b);
   }
   closeActions(t,closable);
  }catch(e){if(current(t,n))show('Could not check saved Connected completion. Your workout history is unchanged.')}
 }
 async function finish(t,op){
  if(busy||!same(t,getIdentity()))return;
  const n=++epoch;busy=true;dirty=false;show('Confirming Connected completion… Your personal workout is already saved.');
  let retry=false;
  try{
   const result=await flow.reconcile(t,op);if(!current(t,n))return;
   if(result.status==='finished'){
    show('Connected completion confirmed. Your partner can finish independently.');
    const closable=closeFlow?await closeFlow.pending(t):[];if(current(t,n))closeActions(t,closable);
   }
   else{show('Session changed. Your workout is saved. Retry to confirm completion.');retry=true}
  }catch(e){
   if(current(t,n)){show('Connected completion not confirmed. Your workout is saved. Retry when available.');retry=true}
  }finally{
   busy=false;
   if(!current(t,n)){panel.hidden=true;actions.replaceChildren();void refresh();return}
   if(retry){
    const b=el('button','Retry Connected completion','btn secondary');b.type='button';b.addEventListener('click',()=>finish(t,op));actions.append(b);
   }
   if(dirty){dirty=false;if(!retry)void refresh({keepMessage:true})}
   onSettled();
  }
 }
 async function closeSession(t,op){
  if(busy||!same(t,getIdentity())||!closeFlow)return;
  const n=++epoch;busy=true;dirty=false;show('Checking shared session closure… Personal workouts remain saved.');
  let retry=false;
  try{
   const result=await closeFlow.reconcile(t,op);if(!current(t,n))return;
   if(result.status==='closed')show('Shared session closed. You can start another Connected workout.');
   else if(result.status==='partner-active'){show('Your partner is still training. The shared session remains open.');retry=true}
   else{show('Session changed. Check again before closing.');retry=true}
  }catch(e){if(current(t,n)){show('Shared session closure not confirmed. Personal workouts remain saved.');retry=true}}
  finally{
   busy=false;
   if(!current(t,n)){panel.hidden=true;actions.replaceChildren();void refresh();return}
   const changed=dirty;dirty=false;
   if(retry){
    const b=el('button','Retry shared session closure','btn secondary');
    b.type='button';b.addEventListener('click',()=>closeSession(t,op));actions.append(b);
   }else if(changed)void refresh({keepMessage:true});
   // Preserve access to other pending local operations, even if closure
   // for this operation cannot be confirmed.
   try{
    const pending=await flow.pending(t),closable=await closeFlow.pending(t);
    if(!current(t,n))return;
    for(const entry of pending){
     const b=el('button',entry.status==='finishing'?'Retry Connected completion':'Confirm Connected completion','btn secondary');
     b.type='button';b.addEventListener('click',()=>finish(t,entry.operationId));actions.append(b);
    }
    closeActions(t,closable.filter(e=>e.operationId!==op));
   }catch{}
   if(current(t,n))onSettled();
  }
 }
 // state:saved is emitted only after the ordinary local write succeeds.
 // Coalesce refreshes, never delay finalizeWorkout or its recap.
 SwoleCatRuntime.events.addEventListener('state:saved',()=>{void refresh()});
 void refresh();
 return {refresh};
}
