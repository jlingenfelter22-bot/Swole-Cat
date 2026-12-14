// Guarded development shell, never included by the normal build.
// Must be served on a disposable origin, with the normal app script replaced
// by this module (not loaded alongside it). No auth or Connected activation.
import {createGuardedCoreBoot} from '../../src/connected/core-writer-bootstrap.mjs';
const boot=createGuardedCoreBoot({
 locks:navigator.locks,
 installGuard(guard){
  if(window.SwoleCatRuntime||window.SwoleCatCoreWriterGuard)throw Error('Core already started');
  Object.defineProperty(window,'SwoleCatCoreWriterGuard',{value:guard,writable:false,configurable:false});
 },
 startCore(){return new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='./app.js';script.onload=()=>window.SwoleCatRuntime?resolve():reject(Error('Core failed to initialize'));
  script.onerror=()=>reject(Error('Core script failed'));document.body.append(script);
 })}
});
function unavailable(status){
 const section=document.createElement('main');section.style.cssText='padding:2rem;max-width:34rem;margin:auto';
 const heading=document.createElement('h1');heading.textContent='Swole Cat';
 const message=document.createElement('p');message.setAttribute('role','status');
 message.textContent=status==='writer-busy'?'Swole Cat is already open in another window. Close that window, then reload here. Your workout data has not been changed.':'This guarded development build could not start safely. Your workout data has not been changed by this startup gate.';
 const retry=document.createElement('button');retry.type='button';retry.textContent='Reload';retry.addEventListener('click',()=>location.reload());
 section.append(heading,message,retry);document.body.replaceChildren(section);
}
try{
 const status=await boot.boot();window.guardedCoreStatus=status;
 if(status!=='ready')unavailable(status);
}catch{
 window.guardedCoreStatus='failed';
 // A partial boot could already have written data. Do not misrepresent
 // it as an untouched workspace, or allow a second boot in this document.
 const warning=document.createElement('div');warning.setAttribute('role','alert');
 warning.textContent='The guarded app could not finish starting. Close this window and reopen it to recover.';
 document.body.prepend(warning);
}
