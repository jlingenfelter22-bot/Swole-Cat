// Developer-only home recovery for a departure without its original
// active workout. Discovery is local; network mutation is explicit.
function mountDepartureRecoveryPanel({getIdentity,flow,onSettled=()=>{}}){
 const home=document.getElementById('home');
 if(!home||document.getElementById('connectedDepartureRecovery'))throw Error('Missing departure home entry');
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const panel=el('section',null,'card');panel.id='connectedDepartureRecovery';panel.hidden=true;panel.setAttribute('aria-label','Connected departure recovery');
 const title=el('h2','Connected departure recovery'),status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const actions=el('div',null,'actions');panel.append(title,status,actions);home.insertBefore(panel,home.firstChild);
 const style=el('style');style.textContent='#connectedDepartureRecovery[hidden]{display:none!important}';document.head.append(style);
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
   const rows=(await flow.pending(t)).filter(eligible);if(!valid(t,n))return;
   if(!rows.length){panel.hidden=true;actions.replaceChildren();return}
   show('A previous Connected membership may need recovery. Your personal workout history stays unchanged.');
   for(const e of rows){
    if(e.status==='departing')action('Retry departure',()=>leave(t,e));
    else action(e.status==='unattached'?'Release incomplete Connected session':e.status==='finished-host'?'Release finished host membership':'Leave previous Connected session',()=>{
     if(busy||!valid(t,n,e))return;
     show(e.status==='unattached'?'The shared membership exists, but no matching personal workout was found. Release this membership without creating or changing any workout?':e.status==='finished-host'?'Release this finished host membership? Your personal workout stays saved. Any remaining partner can finish independently.':'Leave this previous session? Your own workout records will remain available.');
     action('Confirm departure',()=>leave(t,e));action('Back',refresh);
    });
   }
  }catch(e){if(valid(t,n)){show('Could not check previous memberships. Your personal history is unchanged.');action('Refresh recovery',refresh)}}
 }
 async function leave(t,e){
  if(busy||!valid(t,epoch,e))return;
  const n=++epoch;busy=true;dirty=false;show('Recovering departure…');
  try{
   const result=await flow.leave(t,e.operationId);if(!valid(t,n,e))return;
   if(result.status!=='departed')throw Error('Departure not confirmed');
   show('Previous Connected session left. Your personal workout history is unchanged.');
  }catch(err){if(valid(t,n,e)){show('Departure not confirmed. Your personal history is unchanged.');action('Retry departure',()=>leave(t,e))}}
  finally{busy=false;if(!valid(t,n,e)){panel.hidden=true;actions.replaceChildren();void refresh()}else{dirty=false;onSettled()}}
 }
 SwoleCatRuntime.events.addEventListener('state:saved',()=>{void refresh()});
 void refresh();
 return {refresh};
}
