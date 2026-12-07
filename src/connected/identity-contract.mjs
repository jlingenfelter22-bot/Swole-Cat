// Phase 01a isolated identity input contract. No authentication or billing.
const RESERVED=new Set(['admin','administrator','support','swolecat','swole_cat','system','moderator','root','official','coach']);
const fields=(o,keys)=>{if(!o||Object.getPrototypeOf(o)!==Object.prototype||Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)))throw Error('Unexpected profile fields');};
export function normalizeHandle(raw){
 if(typeof raw!=='string')throw Error('Invalid username');
 const handle=raw.trim().replace(/^@/,'').toLowerCase();
 if(!/^[a-z0-9_]{3,24}$/.test(handle)||RESERVED.has(handle))throw Error('Invalid or reserved username');
 return handle;
}
const revision=n=>{if(!Number.isSafeInteger(n)||n<0||n>=Number.MAX_SAFE_INTEGER)throw Error('Invalid revision');return n};
const flag=x=>{if(typeof x!=='boolean')throw Error('Explicit privacy choice required');return x};
export function createProfileInput(raw){
 fields(raw,['handle','optIn','discoverable']);
 if(raw.optIn!==true)throw Error('Explicit Connected opt-in required');
 return {handle:normalizeHandle(raw.handle),optIn:true,discoverable:flag(raw.discoverable)};
}
export function updateProfileInput(raw){
 fields(raw,['expectedRevision','discoverable']);
 return {expectedRevision:revision(raw.expectedRevision),discoverable:flag(raw.discoverable)};
}
export function participationInput(raw){
 fields(raw,['expectedRevision','enabled']);
 return {expectedRevision:revision(raw.expectedRevision),enabled:flag(raw.enabled)};
}
// No owner UUID, provider email, private workout records or entitlements in
// the discovery projection. Authorization must already be checked by server.
export function publicProfile(profile){
 if(!profile||typeof profile.publicId!=='string'||!profile.publicId)throw Error('Invalid public identity');
 return {publicId:profile.publicId,handle:normalizeHandle(profile.handle)};
}
