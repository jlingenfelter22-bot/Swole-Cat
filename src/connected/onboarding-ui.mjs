// Guarded development UI; no fake friend requests or live-session controls.
// Profile/workspace authority belongs to the controller, not the DOM.
export function mountConnectedOnboarding({runtime,app,onSignIn=()=>{}}){
 if(!runtime?.events||!app?.status||typeof app.viewContext!=='function')throw Error('Onboarding controller required');
 const home=document.getElementById('home');
 if(!home||document.getElementById('connectedOnboardingEntry'))throw Error('Connected entry unavailable');
 const el=(tag,text='',cls='')=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const entry=el('button','Friends','btn secondary');entry.id='connectedOnboardingEntry';entry.type='button';entry.setAttribute('aria-haspopup','dialog');
 home.insertBefore(entry,home.firstChild);
 const dialog=el('dialog');dialog.id='connectedOnboardingDialog';dialog.setAttribute('aria-labelledby','connectedOnboardingTitle');
 dialog.style.cssText='box-sizing:border-box;width:min(440px,calc(100% - 24px));max-height:85dvh;overflow:auto;margin:auto;padding:20px;background:#0b111d;color:#e8eff9;border:1px solid #406080;border-radius:14px';
 const title=el('h2','Connected');title.id='connectedOnboardingTitle';
 const status=el('p'),error=el('p'),body=el('section'),close=el('button','Close','btn secondary');
 status.setAttribute('role','status');status.setAttribute('aria-live','polite');error.setAttribute('role','alert');
 close.type='button';dialog.append(el('p','SWOLE CAT // CONNECTED','mini'),title,status,error,body,el('p','Your personal training history stays private. Connected is optional.','mini'),close);
 document.body.append(dialog);
 const style=el('style');style.textContent='#connectedOnboardingDialog label{display:block;margin:12px 0}#connectedOnboardingDialog input[type=text]{display:block;box-sizing:border-box;width:100%;min-height:44px;margin:6px 0 12px}#connectedOnboardingDialog input[type=checkbox]{margin-right:8px;accent-color:#63e5ef}#connectedOnboardingDialog button{min-height:44px;margin:6px 4px 4px 0}#connectedOnboardingDialog p{overflow-wrap:anywhere}#connectedOnboardingDialog :focus-visible{outline:2px solid currentColor;outline-offset:2px}';document.head.append(style);
 let disposed=false,view=0,renderVersion=0,pending=false,found=null,searched=false,message='',renderedContext=null,renderedPhase=null;
 function actor(){try{const a=runtime.getService('identity')?.snapshot?.();return a?.signedIn&&a.status==='signed_in'?a.user?.id:null}catch{return null}}
 let openedActor=null;
 function closeView(){view++;renderVersion++;openedActor=null;found=null;searched=false;message='';body.replaceChildren();if(dialog.open)dialog.close()}
 function current(n){return !disposed&&dialog.open&&view===n&&actor()===openedActor}
 function context(){try{return app.viewContext()}catch{return null}}
 function button(parent,label,fn,cls='btn secondary'){
  const n=el('button',label,cls);n.type='button';n.addEventListener('click',fn);parent.append(n);return n;
 }
 function checkbox(parent,label,checked=false,required=false){
  const l=el('label',label),n=el('input');n.type='checkbox';n.checked=checked;n.required=required;l.prepend(n);parent.append(l);return n;
 }
 function field(parent,label,id,max=25){
  const l=el('label',label),n=el('input');l.htmlFor=id;n.id=id;n.type='text';n.required=true;n.maxLength=max;n.autocomplete='off';n.autocapitalize='none';n.spellcheck=false;parent.append(l,n);return n;
 }
 function submit(form,label,fn){
  const b=el('button',label,'btn');b.type='submit';form.append(b);form.addEventListener('submit',e=>{e.preventDefault();fn()});
 }
 function render(){
  if(disposed||!dialog.open)return;
  const n=view,v=++renderVersion,ctx=context(),s=app.status();
  renderedContext=ctx;renderedPhase=s.phase;
  const allowed=()=>current(n)&&v===renderVersion&&!pending&&context()===ctx;
  const run=fn=>{if(allowed())void perform(fn)};
  body.replaceChildren();title.textContent='Connected';error.textContent=message;
  if(pending||s.busy||s.profile?.busy){status.textContent='Checking your Connected account…';return}
  if(s.phase==='unavailable'){status.textContent='Connected is unavailable. You can still train offline.';return}
  if(s.phase==='sign-in-required'){status.textContent='Sign in to your existing cloud account to continue.';button(body,'Cloud account',()=>{if(allowed()){closeView();onSignIn()}});return}
  if(s.phase==='workspace-review'){
   title.textContent='Verify your workspace';status.textContent='Confirm that your saved workouts belong to this account. We check your existing cloud records without uploading or replacing your workouts.';
   body.append(el('p','Finish any active workout and resolve pending sync changes before verifying.','mini'));
   button(body,'Verify workspace',()=>run(()=>app.verify()),'btn');return;
  }
  const p=s.profile;
  if(!p){status.textContent='Your profile is not confirmed.';button(body,'Refresh profile',()=>run(()=>app.open()));return}
  error.textContent=p.error||message;
  if(p.phase==='create'){
   title.textContent='Welcome to Connected';status.textContent='Choose your unique username. This is the name other Swole Cat users will see.';
   const form=el('form'),handle=field(form,'Username','connectedNewUsername');
   form.append(el('p','3 to 24 letters, numbers or underscores.','mini'));
   const discover=checkbox(form,'Allow exact-username discovery'),consent=checkbox(form,'Enable Connected',false,true);
   submit(form,'Create profile',()=>{if(consent.checked)run(()=>app.create({handle:handle.value,optIn:true,discoverable:discover.checked}))});
   body.append(form);
  }else if(p.phase==='profile'&&p.eligible&&p.profile?.optedIn){
   status.textContent='Connected as @'+p.profile.handle;
   const privacy=el('form');privacy.append(el('h3','Privacy'));
   const discover=checkbox(privacy,'Allow exact-username discovery',p.profile.discoverable);
   submit(privacy,'Save privacy',()=>run(()=>app.privacy(discover.checked)));body.append(privacy);
   button(body,'Disable Connected',()=>run(()=>app.participation(false)));
   const search=el('form');search.append(el('h3','Find people'));
   const username=field(search,'Find by username','connectedLookupUsername');
   submit(search,'Find',()=>{if(allowed())void perform(()=>app.find(username.value),true)});body.append(search);
   if(searched)body.append(el('p',found?'@'+found.handle:'No matching profile.'));
   body.append(el('p','Friend requests and shared workouts are not enabled in this development build.','mini'));
  }else if(p.phase==='disabled'){
   status.textContent='Connected is disabled.';button(body,'Enable Connected (private)',()=>run(()=>app.participation(true)),'btn');
  }else{status.textContent=p.phase==='unavailable'?'Connected access is unavailable. Your workouts remain available offline.':'Refresh your profile before making changes.'}
  button(body,'Refresh profile',()=>run(()=>app.open()));
 }
 async function perform(fn,lookup=false){
  if(pending||!dialog.open||disposed)return;
  const n=view,ctx=context();pending=true;found=null;searched=false;message='';render();
  try{
   const result=await fn();
   if(current(n)){
    if(lookup&&ctx===context()){found=result;searched=true}
    else if(!lookup&&result===false&&app.status().phase==='workspace-review')message='Verification was not confirmed. Your existing workouts are unchanged.';
   }
  }catch{if(current(n)&&(!lookup||ctx===context()))message=lookup?'Could not confirm this username. Refresh and try again.':'Connected could not confirm this request. Refresh before continuing.'}
  finally{
   pending=false;
   if(dialog.open&&!disposed){
    // A reopened dialog must obtain its own fresh account/profile read.
    // Never render the prior operation as authority for a different view.
    if(view!==n&&current(view)){void perform(()=>app.open())}
    else render();
   }
  }
 }
 function open(){if(disposed||dialog.open)return;view++;openedActor=actor();found=null;searched=false;message='';dialog.showModal();render();if(!pending)void perform(()=>app.open())}
 entry.addEventListener('click',open);close.addEventListener('click',closeView);
 dialog.addEventListener('cancel',e=>{e.preventDefault();closeView()});
 function changed(){
  if(!dialog.open||disposed)return;
  if(actor()!==openedActor){closeView();return}
  // Never repaint input on each routine save. Invalidate detached controls
  // when authority actually changes; async actions own their own render.
  if(!pending&&(context()!==renderedContext||app.status().phase!==renderedPhase)){found=null;searched=false;message='';render()}
 }
 const names=['identity:changed','connectedWorkspace:changed','connectedWorkspace:invalidated','state:saved'];
 for(const name of names)runtime.events.addEventListener(name,changed);
 return Object.freeze({open,refreshView:changed,close(){if(disposed)return;closeView();disposed=true;for(const name of names)runtime.events.removeEventListener(name,changed);entry.remove();dialog.remove();style.remove()}});
}
