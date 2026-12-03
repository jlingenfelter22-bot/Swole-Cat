// Offline migration state-machine prototype. Never registered in the app.
// Adapter contract: read() returns an isolated snapshot; compareAndSwap()
// atomically replaces the entire snapshot iff its revision still matches.
// localStorage's separate get/set operations DO NOT satisfy this contract.
import {encodeCanonicalLoad,projectCanonicalLoad} from './canonical-load.mjs';
const FORMAT='swole-cat-canonical-migration-draft';
const VERSION=1;
export async function migrationSha256(raw){
 if(typeof raw!=='string')throw Error('Snapshot must be exact serialized bytes');
 const bytes=new TextEncoder().encode(raw);
 return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
}
function requireOwner(ownerId){
 if(typeof ownerId!=='string'||!ownerId.trim())throw Error('Explicit workspace owner required');
}
function parse(raw,label){
 if(typeof raw!=='string')throw Error('Missing '+label);
 try{return JSON.parse(raw)}catch{throw Error('Invalid '+label+' JSON');}
}
export function createMigrationCoordinator(store,{ownerId}={}){
 requireOwner(ownerId);
 if(typeof store?.read!=='function'||typeof store?.compareAndSwap!=='function')throw Error('Atomic migration store required');
 async function read(){
  const row=await store.read();
  if(!row||row.ownerId!==ownerId)throw Error('Migration workspace owner changed');
  if(!Number.isSafeInteger(row.revision)||row.revision<0||row.revision===Number.MAX_SAFE_INTEGER)throw Error('Invalid migration store revision');
  if(!['legacy','canonical'].includes(row.active?.format)||typeof row.active.raw!=='string')throw Error('Invalid active workspace');
  return row;
 }
 async function write(row,changes){
  const next={...row,...changes,revision:row.revision+1};
  if(!await store.compareAndSwap(row.revision,next))throw Error('Workspace changed concurrently; reopen migration without overwriting edits');
  return next;
 }
 async function verifiedJournal(row){
  const j=row.journal;
  if(!j||j.format!==FORMAT||j.version!==VERSION||j.ownerId!==ownerId)throw Error('Missing or mismatched migration journal');
  if(!['prepared','staged','committed','aborted','rolled_back'].includes(j.phase))throw Error('Unknown migration phase');
  if(await migrationSha256(j.source.raw)!==j.source.sha256)throw Error('Source snapshot integrity check failed');
  const expected=encodeCanonicalLoad('workspace',parse(j.source.raw,'source snapshot'),{sourceUnit:j.source.unit,provenance:j.source.provenance});
  if(j.phase==='staged'||j.phase==='committed'||j.phase==='rolled_back'||j.candidate){
   if(!j.candidate||await migrationSha256(j.candidate.raw)!==j.candidate.sha256)throw Error('Candidate integrity check failed');
   // A digest alone cannot prove that the candidate represents the source.
   if(j.candidate.raw!==JSON.stringify(expected))throw Error('Candidate does not match verified source');
   projectCanonicalLoad(parse(j.candidate.raw,'candidate'),j.source.unit);
  }
  return {j,expected};
 }
 function unchangedSource(row,j){
  if(row.active.format!=='legacy'||row.active.raw!==j.source.raw)throw Error('Source changed since snapshot; migration must not overwrite newer edits');
 }
 function unchangedTarget(row,j){
  if(row.active.format!=='canonical'||row.active.raw!==j.candidate.raw)throw Error('Canonical workspace changed after activation; rollback would lose newer edits');
 }
 return Object.freeze({
  async inspect(){
   const row=await read();
   if(!row.journal)return {phase:'not_started',revision:row.revision};
   const {j}=await verifiedJournal(row);
   return {phase:j.phase,revision:row.revision,sourceSha256:j.source.sha256,candidateSha256:j.candidate?.sha256??null,
    sourceUnchanged:row.active.format==='legacy'&&row.active.raw===j.source.raw,
    rollbackAllowed:j.phase==='committed'&&row.active.format==='canonical'&&row.active.raw===j.candidate?.raw};
  },
  async prepare({sourceUnit,provenance,expectedSourceSha256}={}){
   const row=await read();
   if(row.active.format!=='legacy')throw Error('Legacy source required');
   if(typeof provenance!=='string'||!provenance.trim())throw Error('Verified source provenance required');
   if(!/^[a-f0-9]{64}$/.test(expectedSourceSha256||''))throw Error('Approved source snapshot digest required');
   const raw=row.active.raw,sha256=await migrationSha256(raw);
   if(sha256!==expectedSourceSha256)throw Error('Source differs from reviewed snapshot');
   // Validate every known load field before saving a journal.
   encodeCanonicalLoad('workspace',parse(raw,'legacy source'),{sourceUnit,provenance});
   if(row.journal){
    const {j}=await verifiedJournal(row);
    if(['prepared','staged'].includes(j.phase)&&j.source.sha256===sha256&&j.source.unit===sourceUnit&&j.source.provenance===provenance.trim())return j.phase;
    throw Error('Existing migration journal must be retained and reviewed');
   }
   const journal={format:FORMAT,version:VERSION,ownerId,phase:'prepared',
    source:{raw,sha256,unit:sourceUnit,provenance:provenance.trim()},candidate:null};
   await write(row,{journal});
   return 'prepared';
  },
  async stage(){
   const row=await read(),{j,expected}=await verifiedJournal(row);
   if(!['prepared','staged'].includes(j.phase))throw Error('Migration is not prepared');
   unchangedSource(row,j);
   if(j.phase==='staged')return 'staged';
   const raw=JSON.stringify(expected),sha256=await migrationSha256(raw);
   await write(row,{journal:{...j,phase:'staged',candidate:{raw,sha256}}});
   return 'staged';
  },
  async commit({approvedCandidateSha256}={}){
   const row=await read(),{j}=await verifiedJournal(row);
   if(!['staged','committed'].includes(j.phase))throw Error('Verified staged migration required');
   if(approvedCandidateSha256!==j.candidate.sha256)throw Error('Explicit candidate approval required');
   if(j.phase==='committed'){unchangedTarget(row,j);return 'committed';}
   unchangedSource(row,j);
   // The active pointer and commit marker are published in ONE atomic CAS.
   await write(row,{active:{format:'canonical',raw:j.candidate.raw},journal:{...j,phase:'committed'}});
   return 'committed';
  },
  async abort(){
   const row=await read(),{j}=await verifiedJournal(row);
   if(j.phase==='aborted')return 'aborted';
   if(!['prepared','staged'].includes(j.phase))throw Error('Only uncommitted migration can be aborted');
   // Keep source/candidate for review. Do not replace current active data.
   await write(row,{journal:{...j,phase:'aborted'}});
   return 'aborted';
  },
  async rollback({approvedSourceSha256}={}){
   const row=await read(),{j}=await verifiedJournal(row);
   if(!['committed','rolled_back'].includes(j.phase))throw Error('Committed migration required for rollback');
   if(approvedSourceSha256!==j.source.sha256)throw Error('Explicit rollback snapshot approval required');
   if(j.phase==='rolled_back'){unchangedSource(row,j);return 'rolled_back';}
   unchangedTarget(row,j);
   await write(row,{active:{format:'legacy',raw:j.source.raw},journal:{...j,phase:'rolled_back'}});
   return 'rolled_back';
  }
 });
}
