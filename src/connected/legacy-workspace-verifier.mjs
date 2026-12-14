// Read-only first-use proof: explicit user ownership confirmation plus
// exact matching authenticated cloud fingerprints. Not proof of original
// authorship and never uploads/syncs data to manufacture a match.
// Strict initial eligibility: saved, settled, already-synchronized state.
const id=x=>typeof x==='string'&&x.length>0&&x.length<=180;
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const types=new Set(['profile','settings','favorites','exercise_preferences','bodyweight','app_state','custom_exercise','routine','program','session']);
const singletons=['profile','settings','favorites','exercise_preferences','bodyweight','app_state'];
const key=r=>JSON.stringify([r.type,r.id]);
const same=(a,b)=>!!a&&!!b&&a.ownerId===b.ownerId&&a.deviceId===b.deviceId&&a.snapshotDigest===b.snapshotDigest;
const exact=(o,ks)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const fail=()=>Error('Existing workspace could not be independently matched to this account');
export function createLegacyWorkspaceVerifier({runtime,environmentId,providerUrl,publishableKey,confirmOwnership,assertWriter,maxRecords=10000,pageSize=500,makeEvidence=()=>globalThis.crypto.randomUUID()}){
 if(!runtime?.getService||!id(environmentId)||typeof confirmOwnership!=='function'||typeof assertWriter!=='function'||typeof makeEvidence!=='function'||!Number.isSafeInteger(maxRecords)||maxRecords<6||maxRecords>20000||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>500)throw Error('Trusted workspace review adapters required');
 const u=new URL(providerUrl);
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash||typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))throw Error('Explicit provider binding required');
 function local(request){
  assertWriter();
  const service=runtime.getService('cloudSync');
  const c=service?.readConnectedReviewCandidate?.();
  if(!same(c,request)||!Array.isArray(c.records)||c.records.length>maxRecords)throw fail();
  const records=new Map();
  for(const row of c.records){
   if(!exact(row,['type','id','hash'])||!types.has(row.type)||!id(row.id)||!hash(row.hash)||records.has(key(row)))throw fail();
   records.set(key(row),row.hash);
  }
  if(singletons.some(type=>!records.has(key({type,id:'singleton'}))))throw fail();
  return {service,records};
 }
 return async function verifySnapshot(request){
  if(request?.environmentId!==environmentId||!id(request.ownerId)||!id(request.deviceId)||!id(request.lineageId)||!hash(request.snapshotDigest)||!['review','resume'].includes(request.mode)||(request.mode==='resume'&&!id(request.evidenceId)))throw fail();
  const initial=local(request);
  // No raw workouts/metadata in the confirmation. The actual UI must
  // explicitly confirm this account and snapshot, never auto-approve.
  if(request.mode==='review'){
   const answer=await confirmOwnership({ownerId:request.ownerId,deviceId:request.deviceId,snapshotDigest:request.snapshotDigest,recordCount:initial.records.size});
   if(answer!==true)throw fail();
  }
  const remote=new Map();
  const seen=new Set();
  let cursor=0,complete=false;
  const pageBudget=Math.ceil(maxRecords/pageSize)+1;
  for(let page=0;page<pageBudget;page++){
   assertWriter();
   if(runtime.getService('cloudSync')!==initial.service)throw fail();
   const rows=await initial.service.readConnectedReviewPage({ownerId:request.ownerId,providerUrl:u.origin,publishableKey,afterSeq:cursor,limit:pageSize});
   assertWriter();
   if(!Array.isArray(rows)||rows.length>pageSize)throw fail();
   for(const r of rows){
    if(!exact(r,['ownerId','type','id','seq','deleted','hash'])||r.ownerId!==request.ownerId||!types.has(r.type)||!id(r.id)||!Number.isSafeInteger(r.seq)||r.seq<=cursor||typeof r.deleted!=='boolean'||(r.deleted?r.hash!==null:!hash(r.hash))||seen.has(key(r)))throw fail();
    cursor=r.seq;seen.add(key(r));
    if(seen.size>maxRecords)throw fail();
    if(!r.deleted)remote.set(key(r),r.hash);
   }
   if(rows.length<pageSize){complete=true;break}
  }
  const final=local(request);
  if(!complete||final.service!==initial.service||final.records.size!==initial.records.size||remote.size!==initial.records.size)throw fail();
  for(const [k,v] of initial.records)if(remote.get(k)!==v||final.records.get(k)!==v)throw fail();
  const evidenceId=request.mode==='resume'?request.evidenceId:makeEvidence();
  if(!id(evidenceId))throw fail();
  return {verified:true,ownerId:request.ownerId,deviceId:request.deviceId,environmentId,snapshotDigest:request.snapshotDigest,lineageId:request.lineageId,evidenceId};
 };
}
