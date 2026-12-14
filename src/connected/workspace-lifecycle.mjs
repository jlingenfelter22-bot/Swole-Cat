// Optional workspace service for the actual core gateway. No automatic
// installation, legacy adoption, sign-in, or production network access.
// The caller must hold the common core writer lease and supply a trusted
// synchronous digest of the exact serialized primary state. Independent
// review and restart evidence remain the provenance verifier's responsibility.
export function createConnectedWorkspaceLifecycle({provenance,digestSerialized,assertWriter}){
 if(!provenance||['read','review','resume','invalidate','saveOrdinary','close'].some(k=>typeof provenance[k]!=='function')||
 typeof digestSerialized!=='function'||typeof assertWriter!=='function')throw Error('Trusted workspace lifecycle adapters required');
 let closed=false;
 function ready(){if(closed)throw Error('Workspace lifecycle closed');assertWriter()}
 function suspend(){provenance.invalidate()}
 return Object.freeze({
  read(){if(closed)return null;try{assertWriter();return provenance.read()}catch{return null}},
  // Explicit first-use review. Never infer ownership from sync success.
  async review(){ready();const result=await provenance.review();ready();return result},
  async resume(){ready();const result=await provenance.resume();ready();return result},
  beforeReplacement(reason){ready();if(typeof reason!=='string'||!reason)throw Error('Replacement reason required');provenance.invalidate();return true},
  writeOrdinary(serialized,commit){
   ready();
   if(typeof serialized!=='string'||typeof commit!=='function')throw Error('Invalid core save');
   // An unverified workspace is free to train privately. Remove stale
   // receipts before unreviewed writes, rather than extending ownership.
   if(!provenance.read()&&provenance.canContinueOrdinary?.()!==true){provenance.invalidate();return commit()}
   const hash=digestSerialized(serialized);
   if(typeof hash!=='string'||!/^[0-9a-f]{64}$/.test(hash))throw Error('Synchronous SHA-256 required');
   return provenance.saveOrdinary(hash,commit);
  },
  suspend,
  close(){if(closed)return;closed=true;provenance.close()}
 });
}
