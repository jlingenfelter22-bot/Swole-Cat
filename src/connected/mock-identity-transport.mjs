// Deliberately synthetic transport; no persistent browser storage or network.
import {createProfileInput,updateProfileInput,participationInput} from './identity-contract.mjs';
const clone=structuredClone;
const error=code=>Object.assign(new Error('Fixture request rejected'),{code});
export function createMockIdentityTransport({getIdentity,accounts}){
 const records=new Map();
 const eligible=new Map(accounts.map(id=>[id,true]));
 const ctx=t=>{const current=getIdentity();if(!current||t.ownerId!==current.ownerId||t.generation!==current.generation||!eligible.has(t.ownerId))throw error('42501');return t.ownerId;};
 return {
  setEligible(owner,value){if(!eligible.has(owner))throw Error('Unknown fixture');eligible.set(owner,value);},
  async mine(t){const owner=ctx(t);return {eligible:eligible.get(owner),profile:clone(records.get(owner)??null)};},
  async create(t,raw){
   const owner=ctx(t),p=createProfileInput(raw);
   if(!eligible.get(owner))throw error('42501');
   if(records.has(owner))throw error('P1002');
   if([...records.values()].some(x=>x.handle===p.handle))throw error('P1001');
   records.set(owner,{publicId:'fixture-'+owner,handle:p.handle,displayName:p.displayName,optedIn:true,discoverable:p.discoverable,revision:1});
  },
  async update(t,raw){
   const owner=ctx(t),p=updateProfileInput(raw),old=records.get(owner);
   if(!eligible.get(owner)||!old?.optedIn)throw error('42501');
   if(old.revision!==p.expectedRevision)throw error('40001');
   records.set(owner,{...old,displayName:p.displayName,discoverable:p.discoverable,revision:old.revision+1});
  },
  async participation(t,raw){
   const owner=ctx(t),p=participationInput(raw),old=records.get(owner);
   if(!old||(p.enabled&&!eligible.get(owner)))throw error('42501');
   if(old.revision!==p.expectedRevision)throw error('40001');
   if(old.optedIn!==p.enabled)records.set(owner,{...old,optedIn:p.enabled,discoverable:false,revision:old.revision+1});
  }
 };
}
