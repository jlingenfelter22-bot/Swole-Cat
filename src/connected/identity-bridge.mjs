// Provider-neutral identity gate. Not a login, workspace writer, or JWT
// verifier. The trusted runtime adapters supply confirmed account/workspace
// facts. A new generation fences every prior operation after loss of readiness.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_:-]{1,180}$/.test(x);
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.generation===b.generation;
const stale=()=>Object.assign(Error('Connected account or workspace changed'),{code:'STALE_IDENTITY'});
export function createConnectedIdentityBridge({environmentId,readIdentity,readWorkspace,events,makeGeneration=()=>globalThis.crypto.randomUUID()}){
 if(!id(environmentId)||[readIdentity,readWorkspace,makeGeneration].some(f=>typeof f!=='function')||!events?.addEventListener||!events?.removeEventListener)throw Error('Trusted Connected identity adapters required');
 let selected=null,binding=null,transition=null,closed=false,reason='unconfirmed',serial=0;
 // One per bridge lifetime; counter never resets on A/B/A. Generation
 // is opaque to existing journal/controllers and fits their exact shape.
 const instance=makeGeneration();
 if(!id(instance)||instance.length>140)throw Error('Invalid Connected generation seed');
 const listeners=new Set();
 function publish(){
  for(const listener of [...listeners]){
   try{listener(selected?{...selected}:null,reason)}catch{} // UI failures cannot keep an old context valid
  }
 }
 function drop(next){
  const changed=selected!==null||reason!==next;
  selected=null;binding=null;reason=next;
  if(changed)publish();
  return null;
 }
 function getIdentity(){
  if(closed)return null;
  if(transition!==null)return drop('transition');
  let auth,w;
  try{auth=readIdentity();w=readWorkspace()}catch{return drop('unconfirmed')}
  if(!auth||auth.status!=='signed_in'||auth.signedIn!==true||auth.configured!==true||auth.providerReady!==true||!id(auth.user?.id))return drop('identity-unavailable');
  if(auth.environmentId!==environmentId)return drop('environment-mismatch');
  // ownerId must be an independently verified workspace binding, not an
  // inferred match from the currently signed-in user or auto-created metadata.
  if(!w||w.verified!==true||w.transitioning!==false||w.environmentId!==environmentId||w.ownerId!==auth.user.id||!id(w.bindingId))return drop('workspace-unconfirmed');
  if(selected&&selected.ownerId===auth.user.id&&binding===w.bindingId)return {...selected};
  if(!Number.isSafeInteger(serial+1))return drop('generation-exhausted');
  selected={ownerId:auth.user.id,generation:instance+':'+(++serial)};binding=w.bindingId;reason='ready';
  publish();return selected?{...selected}:null;
 }
 function assertCurrent(t){
  const current=getIdentity();
  if(!same(t,current))throw stale();
  return {...current};
 }
 function changed(){getIdentity()}
 // These events are notifications only. Always re-read trusted sources;
 // do not trust event detail or infer ownership from an event payload.
 const names=['identity:changed','connectedWorkspace:changed'];
 for(const name of names)events.addEventListener(name,changed);
 return Object.freeze({
  getIdentity,
  getStatus(){getIdentity();return {ready:!!selected,reason}},
  assertCurrent,
  subscribe(listener){
   if(closed||typeof listener!=='function')throw Error('Invalid Connected identity listener');
   getIdentity();listeners.add(listener);listener(selected?{...selected}:null,reason);
   return ()=>listeners.delete(listener);
  },
  // The account orchestrator MUST call this synchronously before its first
  // await on exit/restore/erase/switch. Only its matching completion can
  // release the barrier; uncertain outcomes stay blocked.
  beginTransition(){
   if(closed||transition!==null)throw Error('Connected transition already pending or closed');
   const ticket=Object.freeze({});transition=ticket;drop('transition');return ticket;
  },
  settleTransition(ticket){
   if(closed||transition===null||ticket!==transition)throw stale();
   transition=null;return getIdentity();
  },
  // Transport still independently authenticates on the server. This
  // guard prevents starting a request under stale local context and
  // accepting its result after an identity/workspace change.
  async run(t,operation){
   if(typeof operation!=='function')throw Error('Invalid Connected operation');
   const captured=assertCurrent(t);
   const result=await operation(captured,()=>assertCurrent(captured));
   assertCurrent(captured);return result;
  },
  close(){
   if(closed)return;
   closed=true;transition=null;drop('closed');
   for(const name of names)events.removeEventListener(name,changed);
   listeners.clear();
  }
 });
}
