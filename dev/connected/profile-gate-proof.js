// Developer-only first-use gate. Authentication already belongs to the
// app; this dialog never signs in, creates auth users or edits local data.
function mountConnectedProfileGate({getIdentity,profileFlow,friendsFlow,onSignIn=null}){
 const home=document.getElementById('home');
 if(!home||document.getElementById('connectedFriendsBtn'))throw Error('Missing Friends entry');
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const button=el('button','Friends','btn secondary');button.type='button';button.id='connectedFriendsBtn';button.setAttribute('aria-haspopup','dialog');home.insertBefore(button,home.firstChild);
 const dialog=el('dialog');dialog.id='connectedProfileGate';dialog.setAttribute('aria-labelledby','connectedProfileTitle');
 dialog.style.cssText='box-sizing:border-box;width:min(420px,calc(100% - 24px));max-height:85dvh;overflow:auto;margin:auto;padding:18px;background:#0b111d;color:#e8eff9;border:1px solid #406080;border-radius:12px';
 const title=el('h2','Connected');title.id='connectedProfileTitle';
 const status=el('p'),error=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');error.setAttribute('role','alert');
 const form=el('form'),fields=el('fieldset');fields.style.cssText='border:0;padding:0;margin:0;min-width:0';
 function input(label,id,type='text'){
  const l=el('label',label);l.htmlFor=id;const n=el('input');n.id=id;n.type=type;
  if(type==='text'){n.autocomplete='off';n.style.cssText='display:block;width:100%;box-sizing:border-box;margin:6px 0 12px;min-height:44px'}
  else{l.prepend(n);fields.append(l);return n}
  fields.append(l,n);return n;
 }
 const handle=input('Username','connectedSetupHandle');handle.required=true;handle.maxLength=25;handle.autocapitalize='none';handle.spellcheck=false;
 fields.append(el('p','Choose a unique username with 3 to 24 letters, numbers or underscores.'));
 const discover=input('Allow others to find me by exact username','connectedSetupDiscover','checkbox');
 const consent=input('Enable Connected (my personal workout history remains private)','connectedSetupConsent','checkbox');
 consent.required=true;
 const create=el('button','Create Connected profile','btn');create.type='submit';fields.append(create);form.append(fields);
 const actions=el('div'),social=el('section');social.setAttribute('aria-label','Friends');
 const close=el('button','Close','btn secondary');close.type='button';
 dialog.append(title,status,error,form,actions,social,el('p','Your existing account, workouts and private history stay unchanged.'),close);
 document.body.append(dialog);
 const style=el('style');style.textContent='#connectedProfileGate [hidden]{display:none!important}#connectedProfileGate label{display:block;margin:8px 0}#connectedProfileGate button{min-height:44px;margin:4px 4px 4px 0}#connectedProfileGate p{overflow-wrap:anywhere}';document.head.append(style);
 let epoch=0,profileVersion=0,friendsVersion=0,opened=null,destination=null,busy=false,approved=false;
 const same=(a,b)=>a===null?b===null:!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
 const valid=n=>dialog.open&&n===epoch&&same(opened,getIdentity());
 const action=(parent,label,fn)=>{const b=el('button',label,'btn secondary');b.type='button';b.addEventListener('click',fn);parent.append(b);return b};
 function clear(){profileVersion++;friendsVersion++;form.reset();form.hidden=true;actions.replaceChildren();social.replaceChildren();social.hidden=true;error.textContent=''}
 function renderFriends(n,s){
  if(!valid(n)||!approved)return;
  const view=++friendsVersion,allowed=()=>valid(n)&&approved&&view===friendsVersion;
  social.replaceChildren();social.hidden=false;
  social.append(el('h3','Friends'));
  if(s.busy){social.append(el('p','Checking connections…'));return}
  if(s.phase!=='ready'){social.append(el('p',s.error||'Connections not confirmed.'));action(social,'Refresh Friends',()=>{if(allowed())void check(n)});return}
  const search=el('form'),label=el('label','Find by username'),field=el('input'),submit=el('button','Find','btn');
  field.id='connectedFriendSearch';field.required=true;field.autocomplete='off';label.htmlFor=field.id;submit.type='submit';search.append(label,field,submit);
  search.addEventListener('submit',e=>{e.preventDefault();if(allowed())void friendsFlow.search(field.value,s.view)});
  social.append(search);
  if(s.searched&&!s.result)social.append(el('p','No matching profile.'));
  if(s.result){
   social.append(el('p','@'+s.result.handle));
   if(!s.rows.some(r=>r.profile.publicId===s.result.publicId))action(social,'Add friend',()=>{if(allowed())void friendsFlow.add(s.result.publicId,s.view)});
  }
  for(const r of s.rows){
   const row=el('div');row.append(el('p','@'+r.profile.handle+' · '+(r.status==='accepted'?'Friends':r.direction==='incoming'?'Incoming request':'Requested')));
   const choices=r.status==='accepted'?['remove']:r.direction==='incoming'?['accept','decline']:['cancel'];
   for(const a of choices)action(row,a[0].toUpperCase()+a.slice(1),()=>{if(allowed())void friendsFlow.respond(r.requestId,a,s.view)});
   action(row,'Block',()=>{if(allowed()&&confirm('Block this account?')&&allowed())void friendsFlow.block(r.profile.publicId,s.view)});
   social.append(row);
  }
  if(!s.rows.length)social.append(el('p','No connections yet.'));
  for(const p of s.blocked)action(social,'Unblock @'+p.handle,()=>{if(allowed())void friendsFlow.unblock(p.publicId,s.view)});
 }
 const render=(n,s)=>{
  if(!valid(n))return;
  profileVersion++;
  actions.replaceChildren();form.hidden=s.phase!=='create'||s.busy;fields.disabled=s.busy;error.textContent=s.error||'';
  if(s.phase!=='profile'||s.busy){approved=false;social.hidden=true;social.replaceChildren()}
  title.textContent=s.phase==='create'?'Welcome to Connected':'Connected';
  status.textContent=s.busy?'Checking your Connected profile…':({create:'Choose your unique username. This is the name your friends will see. No additional sign-in is required.',disabled:'Connected is disabled for this account.',unavailable:'Connected access is unavailable. You can continue tracking workouts offline.','refresh-required':'Your profile is not confirmed. Refresh before continuing.','signed-out':'Sign in to your cloud account to use Connected.',idle:'Checking your profile.',profile:'Your Connected profile is ready.'})[s.phase]||'Check your profile.';
  if(!s.busy){
   const view=profileVersion,allowed=()=>valid(n)&&view===profileVersion&&!busy;
   if(s.phase==='disabled')action(actions,'Enable Connected (private)',()=>{if(allowed())void mutate(n,()=>profileFlow.setParticipation(true))});
   if(s.phase==='signed-out'&&onSignIn)action(actions,'Sign in',()=>{if(allowed()){closeView();onSignIn()}});
   if(s.phase!=='signed-out')action(actions,'Refresh profile',()=>{if(allowed())void check(n)});
  }
 };
 async function finish(n){
  if(!valid(n))return;
  const s=profileFlow.getState();render(n,s);
  if(s.busy||s.phase!=='profile'||!s.eligible||!s.profile?.optedIn)return;
  approved=true;
  if(destination!=='friends'){const next=destination;closeView();next();return}
  status.textContent='Connected as @'+s.profile.handle;
  if(friendsFlow.getState().busy)await new Promise(resolve=>{
   let unsub=null,done=false;
   const observe=s=>{if(!s.busy){done=true;unsub?.();resolve()}};
   unsub=friendsFlow.subscribe(observe);if(done)unsub();
  });
  if(!valid(n)||!approved)return;
  await friendsFlow.refresh();
  if(valid(n)&&approved)renderFriends(n,friendsFlow.getState());
 }
 async function check(n){
  if(!valid(n)||busy)return;
  profileVersion++;friendsVersion++;approved=false;social.hidden=true;social.replaceChildren();busy=true;form.hidden=true;actions.replaceChildren();status.textContent='Checking your Connected profile…';
  try{
   // A closed dialog may have left a request in flight. Reopening must
   // not strand a busy view or replay a create. Wait for settlement, then
   // make a fresh authoritative read for this dialog/identity only.
   if(profileFlow.getState().busy)await new Promise(resolve=>{
    let unsub=null,done=false;
    const observe=s=>{if(!s.busy){done=true;unsub?.();resolve()}};
    unsub=profileFlow.subscribe(observe);if(done)unsub();
   });
   if(!valid(n))return;
   await profileFlow.refresh();if(valid(n))await finish(n);
  }finally{if(n===epoch)busy=false}
 }
 async function mutate(n,fn){
  if(!valid(n)||busy)return;
  profileVersion++;friendsVersion++;approved=false;social.hidden=true;social.replaceChildren();busy=true;fields.disabled=true;actions.replaceChildren();error.textContent='';
  try{await fn();if(valid(n))await finish(n)}finally{if(n===epoch){busy=false;fields.disabled=false}}
 }
 function open(next='friends'){
  if(dialog.open)return;
  const identity=getIdentity();opened=identity?structuredClone(identity):null;destination=next;const n=++epoch;busy=false;approved=false;clear();title.textContent='Connected';dialog.showModal();
  void check(n);
 }
 form.addEventListener('submit',e=>{e.preventDefault();const n=epoch;if(valid(n)&&!form.hidden&&!fields.disabled&&consent.checked)void mutate(n,()=>profileFlow.create({handle:handle.value,optIn:true,discoverable:discover.checked}))});
 button.addEventListener('click',()=>open());
 function closeView(){epoch++;busy=false;approved=false;opened=null;destination=null;clear();if(dialog.open)dialog.close()}
 close.addEventListener('click',closeView);
 dialog.addEventListener('cancel',e=>{e.preventDefault();closeView()});
 dialog.addEventListener('close',()=>{if(!dialog.open&&opened!==null)closeView()});
 friendsFlow.subscribe(s=>{if(dialog.open&&approved)renderFriends(epoch,s)});
 function identityChanged(){if(dialog.open&&!same(opened,getIdentity()))closeView();profileFlow.identityChanged();friendsFlow.identityChanged()}
 SwoleCatRuntime.events.addEventListener('state:saved',identityChanged);
 // Entry checks always refresh; never infer eligibility from a cached
 // username or local flag. Recovery surfaces bypass this gate only
 // for existing operations, whose server endpoints enforce own identity.
 async function authorize(t){
  if(!t||!same(t,getIdentity())||dialog.open)return false;
  const ok=await profileFlow.refresh();
  if(!ok||dialog.open||!same(t,getIdentity()))return false;
  const s=profileFlow.getState();
  return !s.busy&&s.phase==='profile'&&s.eligible===true&&s.profile?.optedIn===true;
 }
 return Object.freeze({open,identityChanged,authorize});
}
