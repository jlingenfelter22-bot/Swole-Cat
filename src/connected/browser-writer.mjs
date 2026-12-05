// Developer-only exclusive writer lease. All cooperating tabs must acquire
// before booting the core; lifetime is document, not individual RPC.
export async function acquireBrowserWriter({locks,name='swolecat-connected-proof-writer-v1'}){
 if(!locks||typeof locks.request!=='function')throw Error('Browser writer coordination unavailable');
 let held=false,release,resolveReady,rejectReady;
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});
 const lifetime=new Promise(resolve=>{release=resolve});
 const request=locks.request(name,{mode:'exclusive',ifAvailable:true},async lock=>{
  if(!lock){resolveReady(null);return}
  held=true;
  resolveReady(Object.freeze({assertHeld(){if(!held)throw Error('Writer lease not held')},release(){held=false;release()}}));
  try{await lifetime}finally{held=false}
 });
 request.catch(e=>{held=false;rejectReady(e)});
 return ready;
}
