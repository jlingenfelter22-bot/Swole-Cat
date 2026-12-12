// Phase 8.3 provider-neutral record-level multi-device sync.
// Local workout saves always remain authoritative on-device. Cloud I/O is asynchronous:
 // automatic sync runs after local saves and on low-frequency refresh triggers, while
 // manual Sync Now remains available as a recovery/control surface.
const SWOLE_CAT_SYNC_LOCAL_KEY='swolecat-sync-local-v1';
// Per-owner snapshots are recovery-only. Never upload them to a different owner.
const SWOLE_CAT_SWITCH_SNAPSHOT_PREFIX='swolecat-account-exit-snapshot-v1:';
const SWOLE_CAT_SWITCH_PENDING_KEY='swolecat-account-exit-pending-v1';
let swoleCatSyncAccountExitInProgress=false;
const SWOLE_CAT_SYNC_LOCAL_VERSION=1;
const SWOLE_CAT_SYNC_SCHEMA_VERSION=1;
const SWOLE_CAT_SYNC_PULL_LIMIT=500;
const SWOLE_CAT_SYNC_CAPTURE_DELAY_MS=850;
const SWOLE_CAT_SYNC_AUTO_DELAY_MS=4000;
const SWOLE_CAT_SYNC_AUTO_REFRESH_MS=5*60*1000;

let swoleCatSyncProvider=null;
let swoleCatSyncCaptureTimer=null;
let swoleCatSyncAutoTimer=null;
let swoleCatSyncApplyingRemote=false;
let swoleCatSyncInFlight=null;
let swoleCatSyncState={
  status:'idle',
  lastError:'',
  lastSyncAt:null,
  queued:0,
  conflicts:0
};

function syncIdentity(){
  return SwoleCatRuntime.getService('identity');
}
function syncIdentityUser(){
  const snapshot=syncIdentity()?.snapshot?.();
  return snapshot?.signedIn&&snapshot?.user?.id?snapshot.user:null;
}
function syncCanUse(){
  const user=syncIdentityUser();
  return !!(swoleCatSyncProvider&&syncIdentity()?.canUseCloud?.()&&user?.id&&!syncForeignAccountBlocked(user.id));
}
// Legacy clients store raw weights in the account's selected unit. Until the
// canonical-load migration is complete, never convert a linked workspace in place.
function syncUnitChangeLocked(){
  return !!(syncIdentityUser()?.id||syncLoadLocal().ownerId||syncReadAccountExitPending());
}
function syncAssertWorkspaceUnit(candidateUnit){
  if(!['lb','kg'].includes(candidateUnit))throw new Error('Invalid workout weight unit.');
  if(syncUnitChangeLocked()&&candidateUnit!==state.profile.unit)throw new Error('Weight units are locked for cloud-linked workspaces until safe cross-device conversion is available. Your local data is unchanged.');
}
function syncAssertRemoteUnit(remote,{fresh=false}={}){
  if(remote?.type!=='profile')return;
  const unit=remote.deletedAt?freshState().profile.unit:remote.payload?.unit;
  // Old payloads without a unit cannot prove a conversion. Do not infer one.
  if(!['lb','kg'].includes(unit))throw new Error('Cloud profile has an unknown weight unit. Sync stopped before applying changes.');
  if(!fresh&&unit!==state.profile.unit)throw new Error('Cloud weight units differ from this device. Sync stopped to protect workout history. Keep your existing units and export a safety backup before review.');
}
function syncForeignAccountBlocked(ownerId){
  if(!ownerId)return false;
  const local=syncLoadLocal();
  return !!(local.ownerId&&String(local.ownerId)!==String(ownerId)&&!syncLocalTrainingIsFresh());
}
function syncAssertAccount(ownerId){
  if(syncIdentityUser()?.id!==ownerId)throw new Error('Cloud account changed while syncing. No further data was applied.');
  if(syncForeignAccountBlocked(ownerId))throw new Error('Different cloud account detected. Your local workouts are preserved, but sync is blocked to prevent mixing accounts. Export a backup before changing local data.');
}
function syncAutoEnabled(){
  return typeof cloudAutomationPrefs==='function'?cloudAutomationPrefs().autoSync!==false:true;
}
function syncAutoCanRun(){
  if(swoleCatSyncApplyingRemote||swoleCatSyncAccountExitInProgress||storageWriteBlocked||!syncAutoEnabled()||!syncCanUse()||syncLoadLocal().pausedAfterErase)return false;
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return false;
  if(typeof document!=='undefined'&&document.visibilityState==='hidden')return false;
  return true;
}
function syncAutoRefreshDue(local=syncLoadLocal()){
  if(local.queue.length)return true;
  if(!local.lastSyncAt)return true;
  const when=Date.parse(local.lastSyncAt);
  return !Number.isFinite(when)||(Date.now()-when)>=SWOLE_CAT_SYNC_AUTO_REFRESH_MS;
}
function syncScheduleAuto(reason='save',delay=SWOLE_CAT_SYNC_AUTO_DELAY_MS,force=false){
  if(swoleCatSyncApplyingRemote)return;
  if(swoleCatSyncAutoTimer)clearTimeout(swoleCatSyncAutoTimer);
  swoleCatSyncAutoTimer=setTimeout(async()=>{
    swoleCatSyncAutoTimer=null;
    if(!syncAutoCanRun())return;
    const user=syncIdentityUser();
    if(!user?.id)return;
    const local=syncEnsureOwner(user.id);
    if(!force&&!syncAutoRefreshDue(local))return;
    try{await cloudSyncNow()}
    catch(error){syncSetState({status:'error',lastError:error?.message||String(error)})}
  },Math.max(0,Number(delay)||0));
}

function syncDefaultLocal(){
  return {
    version:SWOLE_CAT_SYNC_LOCAL_VERSION,
    deviceId:'',
    ownerId:null,
    lastCursor:0,
    manifest:{},
    queue:[],
    attempted:{}, // durable acknowledgements for requests with uncertain outcomes
    conflicts:{},
    lastSyncAt:null,
    pausedAfterErase:false
  };
}
function syncLoadLocal(){
  let parsed=null;
  try{parsed=JSON.parse(swoleCatStorage.getItem(SWOLE_CAT_SYNC_LOCAL_KEY)||'null')}catch(error){}
  const base=syncDefaultLocal();
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return base;
  return {
    ...base,
    ...parsed,
    version:SWOLE_CAT_SYNC_LOCAL_VERSION,
    manifest:parsed.manifest&&typeof parsed.manifest==='object'&&!Array.isArray(parsed.manifest)?parsed.manifest:{},
    queue:Array.isArray(parsed.queue)?parsed.queue:[],
    attempted:parsed.attempted&&typeof parsed.attempted==='object'&&!Array.isArray(parsed.attempted)?parsed.attempted:{},
    conflicts:parsed.conflicts&&typeof parsed.conflicts==='object'&&!Array.isArray(parsed.conflicts)?parsed.conflicts:{}
  };
}
function syncSaveLocal(local){
  const next={...syncDefaultLocal(),...local,version:SWOLE_CAT_SYNC_LOCAL_VERSION};
  swoleCatStorage.setItem(SWOLE_CAT_SYNC_LOCAL_KEY,JSON.stringify(next));
  return next;
}
function syncDeviceId(local=syncLoadLocal()){
  if(local.deviceId)return local.deviceId;
  local.deviceId=globalThis.crypto?.randomUUID?.()||uid();
  syncSaveLocal(local);
  return local.deviceId;
}
function syncEnsureOwner(ownerId){
  syncAssertAccount(ownerId);
  const local=syncLoadLocal();
  syncDeviceId(local);
  if(String(local.ownerId||'')!==String(ownerId||'')){
    const hadOwner=!!local.ownerId;
    const deviceId=hadOwner
      ?(globalThis.crypto?.randomUUID?.()||uid())
      :local.deviceId;
    return syncSaveLocal({
      ...syncDefaultLocal(),
      deviceId,
      ownerId:String(ownerId||'')||null
    });
  }
  return local;
}
// Connected may inspect these facts but must never treat syncEnsureOwner's
// metadata assignment as independent evidence of workspace provenance.
// Read raw metadata strictly, including a malformed pending-exit record.
function syncConnectedWorkspaceFacts(){
  try{
    const raw=swoleCatStorage.getItem(SWOLE_CAT_SYNC_LOCAL_KEY);
    const local=raw===null?null:JSON.parse(raw);
    const pending=swoleCatStorage.getItem(SWOLE_CAT_SWITCH_PENDING_KEY);
    return {
      ownerId:typeof local?.ownerId==='string'?local.ownerId:null,
      deviceId:typeof local?.deviceId==='string'?local.deviceId:null,
      storageHealthy:!storageWriteBlocked&&!recoveredFromSnapshot&&!lastStorageError&&swoleCatStorage.getItem(LSKEY)!==null,
      transitioning:swoleCatSyncAccountExitInProgress||pending!==null,
      pausedAfterErase:local?.pausedAfterErase===true,
      lastSyncAt:typeof local?.lastSyncAt==='string'?local.lastSyncAt:null
    };
  }catch{return null}
}
// Read-only legacy review inputs. No save, sync upload, owner assignment,
// account initialization, or transfer of raw workout data to Connected.
function syncConnectedDigestSerialized(serialized){
  if(typeof serialized!=='string')throw new Error('Expected serialized workspace');
  return syncSha256HexText(serialized);
}
function syncReadConnectedReviewCandidate(){
  const facts=syncConnectedWorkspaceFacts();
  const actor=syncIdentityUser()?.id;
  if(!facts?.storageHealthy||facts.transitioning||facts.pausedAfterErase||!actor||
     facts.ownerId!==actor||!facts.deviceId||!facts.lastSyncAt||!Number.isFinite(Date.parse(facts.lastSyncAt))||
     pendingStateSave||swoleCatSyncInFlight||swoleCatSyncApplyingRemote)return null;
  const raw=swoleCatStorage.getItem(LSKEY);
  const local=JSON.parse(swoleCatStorage.getItem(SWOLE_CAT_SYNC_LOCAL_KEY)||'null');
  if(!local||!Array.isArray(local.queue)||local.queue.length||!local.conflicts||Object.keys(local.conflicts).length)return null;
  const persisted=JSON.parse(raw);
  // First-use proof cannot establish ownership of an unsynced local draft.
  if(persisted.activeWorkout||state.activeWorkout||syncCanonical(persisted)!==syncCanonical(state))return null;
  for(const name of ['customExercises','routines','programs','sessions']){
    const items=persisted[name];
    if(!Array.isArray(items)||items.some(x=>typeof x?.id!=='string'||!x.id)||new Set(items.map(x=>x.id)).size!==items.length)return null;
  }
  const rows=[...syncProjectState(persisted).values()].map(r=>({type:r.type,id:r.id,hash:syncHashPayload(r.payload)}));
  return {ownerId:actor,deviceId:facts.deviceId,snapshotDigest:syncConnectedDigestSerialized(raw),records:rows};
}
// Existing provider's owner-scoped read path only. Require current cached
// Google session and exact provider binding before and after each page.
// Return fingerprints, not private payloads, to the Connected reviewer.
async function syncReadConnectedReviewPage({ownerId,providerUrl,publishableKey,afterSeq,limit}){
  if(typeof ownerId!=='string'||!ownerId||!Number.isSafeInteger(afterSeq)||afterSeq<0||!Number.isSafeInteger(limit)||limit<1||limit>500)throw new Error('Invalid workspace review request');
  const loader=SwoleCatRuntime.getService('identityProviderLoader');
  const provider=swoleCatSyncProvider;
  if(loader?.provider!=='supabase'||typeof loader.readConnectedSession!=='function'||!provider?.pullChanges)throw new Error('Workspace review unavailable');
  function guard(){
    const facts=syncConnectedWorkspaceFacts();
    if(!facts?.storageHealthy||facts.transitioning||facts.pausedAfterErase||facts.ownerId!==ownerId||
       syncIdentityUser()?.id!==ownerId||provider!==swoleCatSyncProvider||swoleCatSyncInFlight)throw new Error('Workspace review changed');
  }
  guard();
  const before=await loader.readConnectedSession({ownerId,providerUrl,publishableKey});
  guard();
  if(before?.user?.id!==ownerId||typeof before.access_token!=='string')throw new Error('Workspace review unavailable');
  const rows=await provider.pullChanges({ownerId,afterSeq,limit});
  guard();
  const after=await loader.readConnectedSession({ownerId,providerUrl,publishableKey});
  guard();
  if(after?.user?.id!==ownerId||typeof after.access_token!=='string'||!Array.isArray(rows)||rows.length>limit)throw new Error('Workspace review unavailable');
  return rows.map(raw=>{
    const r=syncNormalizeRemoteRow(raw);
    if(!r||r.ownerId!==ownerId||!Number.isSafeInteger(r.changeSeq)||r.changeSeq<=afterSeq||!r.type||!r.id||(!r.deletedAt&&r.payload==null))throw new Error('Invalid workspace review row');
    return {ownerId:r.ownerId,type:r.type,id:r.id,seq:r.changeSeq,deleted:!!r.deletedAt,hash:r.deletedAt?null:syncHashPayload(r.payload)};
  });
}
function syncPublicSnapshot(){
  const local=syncLoadLocal();
  return {
    status:swoleCatSyncState.status,
    lastError:swoleCatSyncState.lastError||'',
    lastSyncAt:local.lastSyncAt||swoleCatSyncState.lastSyncAt||null,
    queued:local.queue.length,
    conflicts:Object.keys(local.conflicts).length,
    deviceId:local.deviceId||''
  };
}
function syncEmitChange(){
  const detail=syncPublicSnapshot();
  swoleCatSyncState={...swoleCatSyncState,...detail};
  SwoleCatRuntime.events.dispatchEvent(new CustomEvent('cloudSync:changed',{detail}));
  return detail;
}
function syncSetState(patch){
  swoleCatSyncState={...swoleCatSyncState,...patch};
  return syncEmitChange();
}
function syncValidateProvider(provider){
  if(!provider||typeof provider!=='object')throw new Error('Cloud sync provider is required.');
  for(const name of ['registerDevice','pullChanges','getRecord','insertRecord','updateRecord']){
    if(typeof provider[name]!=='function')throw new Error('Cloud sync provider is missing '+name+'().');
  }
  return provider;
}
function registerCloudSyncProvider(provider){
  swoleCatSyncProvider=syncValidateProvider(provider);
  syncEmitChange();
  return syncPublicSnapshot();
}
function syncPlatform(){
  if(isNativeApp())return 'android';
  if(window.matchMedia?.('(display-mode: standalone)')?.matches)return 'pwa';
  return 'web';
}
function syncDeviceName(deviceId){
  const platform=syncPlatform()==='android'?'Android':syncPlatform()==='pwa'?'PWA':'Web';
  return 'Swole Cat '+platform+' · '+String(deviceId||'').slice(0,8);
}
function syncKey(type,id){
  return String(type)+':'+String(id);
}
function syncClone(v){return JSON.parse(JSON.stringify(v))}
function syncCanonical(value){
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(syncCanonical).join(',')+']';
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+syncCanonical(value[key])).join(',')+'}';
}
const SWOLE_CAT_SYNC_TEXT_ENCODER=typeof TextEncoder==='undefined'?null:new TextEncoder();
const SWOLE_CAT_SYNC_SHA256_K=[
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
];
function syncSha256HexText(text){
  if(!SWOLE_CAT_SYNC_TEXT_ENCODER)throw new Error('Sync text encoding is unavailable on this device.');
  const bytes=SWOLE_CAT_SYNC_TEXT_ENCODER.encode(String(text||''));
  const totalLength=Math.ceil((bytes.length+9)/64)*64;
  const data=new Uint8Array(totalLength);
  data.set(bytes);
  data[bytes.length]=0x80;

  const bitLength=bytes.length*8;
  const high=Math.floor(bitLength/0x100000000);
  const low=bitLength>>>0;
  data[totalLength-8]=(high>>>24)&255;
  data[totalLength-7]=(high>>>16)&255;
  data[totalLength-6]=(high>>>8)&255;
  data[totalLength-5]=high&255;
  data[totalLength-4]=(low>>>24)&255;
  data[totalLength-3]=(low>>>16)&255;
  data[totalLength-2]=(low>>>8)&255;
  data[totalLength-1]=low&255;

  const h=[
    0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
    0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19
  ];
  const w=new Uint32Array(64);
  const rotr=(v,n)=>(v>>>n)|(v<<(32-n));

  for(let offset=0;offset<totalLength;offset+=64){
    for(let i=0;i<16;i++){
      const j=offset+i*4;
      w[i]=((data[j]<<24)|(data[j+1]<<16)|(data[j+2]<<8)|data[j+3])>>>0;
    }
    for(let i=16;i<64;i++){
      const x=w[i-15],y=w[i-2];
      const s0=(rotr(x,7)^rotr(x,18)^(x>>>3))>>>0;
      const s1=(rotr(y,17)^rotr(y,19)^(y>>>10))>>>0;
      w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
    }

    let a=h[0],b=h[1],cc=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
    for(let i=0;i<64;i++){
      const S1=(rotr(e,6)^rotr(e,11)^rotr(e,25))>>>0;
      const ch=((e&f)^((~e)&g))>>>0;
      const t1=(hh+S1+ch+SWOLE_CAT_SYNC_SHA256_K[i]+w[i])>>>0;
      const S0=(rotr(a,2)^rotr(a,13)^rotr(a,22))>>>0;
      const maj=((a&b)^(a&cc)^(b&cc))>>>0;
      const t2=(S0+maj)>>>0;
      hh=g;g=f;f=e;e=(d+t1)>>>0;d=cc;cc=b;b=a;a=(t1+t2)>>>0;
    }
    h[0]=(h[0]+a)>>>0;h[1]=(h[1]+b)>>>0;h[2]=(h[2]+cc)>>>0;h[3]=(h[3]+d)>>>0;
    h[4]=(h[4]+e)>>>0;h[5]=(h[5]+f)>>>0;h[6]=(h[6]+g)>>>0;h[7]=(h[7]+hh)>>>0;
  }
  return h.map(v=>v.toString(16).padStart(8,'0')).join('');
}
function syncHashPayload(payload){
  return syncSha256HexText(syncCanonical(payload));
}
function syncProjectState(source=state){
  const records=new Map();
  const put=(type,id,payload)=>records.set(syncKey(type,id),{type,id:String(id),payload:privateTrainingProjection(payload)});

  put('profile','singleton',source.profile||{});
  put('settings','singleton',source.settings||{});
  put('favorites','singleton',{ids:[...(source.favorites||[])]});
  put('exercise_preferences','singleton',{value:{...(source.exercisePreferences||{})}});
  put('bodyweight','singleton',{entries:syncClone(source.bodyweight||[])});
  put('app_state','singleton',{activeProgramId:source.activeProgramId||null});

  (source.customExercises||[]).forEach(item=>item?.id&&put('custom_exercise',item.id,item));
  (source.routines||[]).forEach(item=>item?.id&&put('routine',item.id,item));
  (source.programs||[]).forEach(item=>item?.id&&put('program',item.id,item));
  (source.sessions||[]).forEach(item=>item?.id&&put('session',item.id,item));

  return records;
}
async function syncProjectionWithHashes(){
  const records=syncProjectState();
  const out=new Map();
  for(const [key,record] of records){
    out.set(key,{...record,hash:syncHashPayload(record.payload)});
  }
  return out;
}
function syncLocalTrainingIsFresh(){
  return !(state.routines?.length||state.programs?.length||state.sessions?.length||
    state.customExercises?.length||state.bodyweight?.length||state.favorites?.length||
    Object.keys(state.exercisePreferences||{}).length||state.profile?.name||state.activeWorkout);
}
function syncNormalizeRemoteRow(row){
  if(!row||typeof row!=='object')return null;
  return {
    ownerId:String(row.owner_id||row.ownerId||''),
    type:String(row.record_type||row.type||''),
    id:String(row.record_id||row.id||''),
    payload:row.payload_json===undefined?row.payload:row.payload_json,
    version:Number(row.record_version??row.version??0),
    changeSeq:Number(row.server_change_seq??row.changeSeq??0),
    sourceDeviceId:String(row.source_device_id||row.sourceDeviceId||''),
    clientUpdatedAt:row.client_updated_at||row.clientUpdatedAt||null,
    serverUpdatedAt:row.server_updated_at||row.serverUpdatedAt||null,
    deletedAt:row.deleted_at||row.deletedAt||null,
    schemaVersion:Number(row.schema_version??row.schemaVersion??1),
    lastMutationId:String(row.last_mutation_id||row.lastMutationId||'')
  };
}
function syncManifestEntry(remote,hash){
  return {
    hash:remote.deletedAt?null:hash,
    serverVersion:remote.version,
    changeSeq:remote.changeSeq,
    deleted:!!remote.deletedAt
  };
}
function syncReplaceById(list,id,payload){
  const arr=Array.isArray(list)?list:[];
  const index=arr.findIndex(item=>String(item?.id||'')===String(id));
  if(payload==null){
    return index>=0?arr.filter((_,i)=>i!==index):arr;
  }
  if(index<0)return [...arr,syncClone(payload)];
  return arr.map((item,i)=>i===index?syncClone(payload):item);
}
function syncApplyRemoteToState(remote){
  const deleted=!!remote.deletedAt;
  if(!deleted&&hasConnectedPrivateFields(remote.payload))throw Error('Unexpected Connected metadata in private sync record');
  const payload=deleted?null:syncClone(remote.payload);
  switch(remote.type){
    case 'profile':
      state.profile=payload||freshState().profile;
      break;
    case 'settings':
      state.settings=payload||freshState().settings;
      break;
    case 'favorites':
      state.favorites=payload?.ids&&Array.isArray(payload.ids)?payload.ids:[];
      break;
    case 'exercise_preferences':
      state.exercisePreferences=payload?.value&&typeof payload.value==='object'?payload.value:{};
      break;
    case 'bodyweight':
      state.bodyweight=payload?.entries&&Array.isArray(payload.entries)?payload.entries:[];
      break;
    case 'app_state':
      state.activeProgramId=payload?.activeProgramId||null;
      break;
    case 'custom_exercise':
      state.customExercises=syncReplaceById(state.customExercises,remote.id,payload);
      break;
    case 'routine':
      state.routines=syncReplaceById(state.routines,remote.id,payload);
      break;
    case 'program':
      state.programs=syncReplaceById(state.programs,remote.id,payload);
      break;
    case 'session':
      state.sessions=syncReplaceById(state.sessions,remote.id,payload);
      break;
    default:
      return false;
  }
  return true;
}
function syncRecordLabel(type){
  return ({
    profile:'Profile',
    settings:'Training settings',
    favorites:'Favorites',
    exercise_preferences:'Exercise preferences',
    bodyweight:'Bodyweight',
    app_state:'Program state',
    custom_exercise:'Custom exercise',
    routine:'Routine',
    program:'Program',
    session:'Workout history'
  })[type]||type;
}
function syncQueueMutation(local,record,expectedVersion,deleted=false){
  const key=syncKey(record.type,record.id);
  const existing=local.queue.find(item=>item.key===key);
  const same=existing&&existing.hash===(deleted?null:record.hash)&&existing.deleted===!!deleted&&existing.expectedVersion===(expectedVersion==null?null:Number(expectedVersion));
  const mutation={
    key,
    mutationId:(same?existing.mutationId:null)||globalThis.crypto?.randomUUID?.()||uid(),
    type:record.type,
    id:record.id,
    payload:deleted?null:syncClone(record.payload),
    hash:deleted?null:record.hash,
    deleted:!!deleted,
    expectedVersion:expectedVersion==null?null:Number(expectedVersion),
    queuedAt:existing?.queuedAt||new Date().toISOString()
  };
  local.queue=[...local.queue.filter(item=>item.key!==key),mutation];
  return mutation;
}
async function syncCaptureLocalChanges(duringSync=false){
  // One writer owns sync metadata while a network operation is outstanding.
  // The final capture inside Sync Now picks up edits made during requests.
  if(swoleCatSyncApplyingRemote||(swoleCatSyncInFlight&&!duringSync))return syncPublicSnapshot();
  const user=syncIdentityUser();
  if(!user?.id||syncLoadLocal().pausedAfterErase||syncForeignAccountBlocked(user.id))return syncPublicSnapshot();
  const local=syncEnsureOwner(user.id);
  const projection=await syncProjectionWithHashes();
  syncAssertAccount(user.id);

  for(const [key,record] of projection){
    if(local.conflicts[key])continue;
    const manifest=local.manifest[key];
    if(!manifest){
      syncQueueMutation(local,record,null,false);
      continue;
    }
    if(manifest.deleted||manifest.hash!==record.hash){
      syncQueueMutation(local,record,manifest.serverVersion,false);
    }else{
      local.queue=local.queue.filter(item=>item.key!==key);
    }
  }

  for(const [key,manifest] of Object.entries(local.manifest)){
    if(manifest?.deleted||projection.has(key)||local.conflicts[key])continue;
    const split=key.indexOf(':');
    if(split<1)continue;
    const record={type:key.slice(0,split),id:key.slice(split+1),payload:null,hash:null};
    syncQueueMutation(local,record,manifest.serverVersion,true);
  }

  // A record created and then deleted before its first successful sync has no
  // remote identity to tombstone. Drop that stale pending insert instead of
  // resurrecting something the user already removed.
  local.queue=local.queue.filter(item=>projection.has(item.key)||!!local.manifest[item.key]);

  syncSaveLocal(local);
  return syncEmitChange();
}
function syncScheduleCapture(){
  if(swoleCatSyncApplyingRemote||swoleCatSyncAccountExitInProgress)return;
  if(swoleCatSyncCaptureTimer)clearTimeout(swoleCatSyncCaptureTimer);
  swoleCatSyncCaptureTimer=setTimeout(()=>{
    swoleCatSyncCaptureTimer=null;
    syncCaptureLocalChanges().catch(error=>syncSetState({lastError:error?.message||String(error)}));
  },SWOLE_CAT_SYNC_CAPTURE_DELAY_MS);
}
async function syncRegisterCurrentDevice(ownerId,local){
  for(let attempt=0;attempt<2;attempt++){
    const deviceId=syncDeviceId(local);
    const result=await swoleCatSyncProvider.registerDevice({
      ownerId,
      device:{
        id:deviceId,
        device_name:syncDeviceName(deviceId),
        platform:syncPlatform(),
        app_version:APP_VERSION,
        last_seen_at:new Date().toISOString()
      }
    });
    syncAssertAccount(ownerId);
    if(!result?.collision)return deviceId;

    local.deviceId=globalThis.crypto?.randomUUID?.()||uid();
    syncSaveLocal(local);
  }
  throw new Error('Could not establish a unique sync identity for this installation.');
}
async function syncPullRemote(ownerId,local){
  let applied=0,conflictCount=0,changedState=false;
  let pageCount=0,downloadCursor=Number(local.lastCursor)||0;
  const staged=[];

  while(pageCount<100){
    const rows=await swoleCatSyncProvider.pullChanges({
      ownerId,
      afterSeq:downloadCursor,
      limit:SWOLE_CAT_SYNC_PULL_LIMIT
    });
    syncAssertAccount(ownerId);
    if(!Array.isArray(rows))throw new Error('Invalid cloud sync page.');
    if(!rows.length)break;
    pageCount++;
    for(const raw of rows){
      const remote=syncNormalizeRemoteRow(raw);
      if(!remote?.type||!remote.id||remote.ownerId!==ownerId||!Number.isSafeInteger(remote.changeSeq)||remote.changeSeq<=downloadCursor||!Number.isSafeInteger(remote.version)||remote.version<1)throw new Error('Invalid or mismatched cloud sync record.');
      staged.push(remote);downloadCursor=remote.changeSeq;
    }
    if(rows.length<SWOLE_CAT_SYNC_PULL_LIMIT)break;
  }
  if(pageCount>=100)throw new Error('Sync pull exceeded the safety page limit.');
  // No state changes until every page arrives. Re-read local edits after all I/O.
  let freshLocal=Number(local.lastCursor||0)===0&&Object.keys(local.manifest).length===0&&syncLocalTrainingIsFresh();
  // Validate the entire batch before applying anything, even when profile is last.
  for(const remote of staged)syncAssertRemoteUnit(remote,{fresh:freshLocal});
  // The cursor may not include the profile (for example, a legacy write
  // landed while pages were downloading). Re-read it before applying data.
  const currentProfile=syncNormalizeRemoteRow(await swoleCatSyncProvider.getRecord({ownerId,type:'profile',id:'singleton'}));
  syncAssertAccount(ownerId);
  if(currentProfile){
    if(currentProfile.ownerId!==ownerId||currentProfile.type!=='profile'||currentProfile.id!=='singleton')throw new Error('Mismatched cloud profile record.');
    const stagedProfile=staged.findLast(row=>row.type==='profile'&&row.id==='singleton');
    syncAssertRemoteUnit(currentProfile,{fresh:freshLocal&&!!stagedProfile});
    if(stagedProfile&&(currentProfile.version!==stagedProfile.version||currentProfile.changeSeq!==stagedProfile.changeSeq))throw new Error('Cloud profile changed during download. Retry sync before applying records.');
  }
  const projection=await syncProjectionWithHashes();
  syncAssertAccount(ownerId);
  // A formerly empty workspace can gain local edits while the check is in flight.
  if(freshLocal&&!syncLocalTrainingIsFresh()){
    freshLocal=false;
    for(const remote of staged)syncAssertRemoteUnit(remote);
    if(currentProfile)syncAssertRemoteUnit(currentProfile);
  }
  const previousState=state;
  state={...state};
  swoleCatSyncApplyingRemote=true;
  try{
    for(const remote of staged){
    const key=syncKey(remote.type,remote.id);
    const localRecord=projection.get(key)||null;
    const manifest=local.manifest[key]||null;
    const remoteHash=remote.deletedAt?null:syncHashPayload(remote.payload);
    // A push acknowledgement may already be in the manifest, but never
    // advances the ordered pull cursor. Re-reading that row is harmless and
    // must not conflict with edits made since the acknowledged upload.
    if(manifest&&manifest.serverVersion===remote.version&&manifest.hash===remoteHash&&manifest.deleted===!!remote.deletedAt){
      if(remote.changeSeq>Number(local.lastCursor||0))local.lastCursor=remote.changeSeq;
      continue;
    }
    // A server commit whose response was lost can be acknowledged by a later pull.
    const attempted=local.attempted[key];
    const pending=[attempted,...local.queue].find(item=>item?.key===key&&item.mutationId===remote.lastMutationId&&item.hash===remoteHash&&item.deleted===!!remote.deletedAt);
    if(pending){
      local.manifest[key]=syncManifestEntry(remote,remoteHash);
      local.queue=local.queue.filter(item=>item.key!==key);
      delete local.attempted[key];
      local.lastCursor=remote.changeSeq;
      continue;
    }
    delete local.attempted[key];
    let localDirty=false;

    if(manifest){
      if(manifest.deleted)localDirty=!!localRecord;
      else localDirty=!localRecord||localRecord.hash!==manifest.hash;
    }else if(localRecord){
      localDirty=!freshLocal&&localRecord.hash!==remoteHash;
    }

    if(localDirty&&!(localRecord&&!remote.deletedAt&&localRecord.hash===remoteHash)){
      local.conflicts[key]={
        key,
        type:remote.type,
        id:remote.id,
        detectedAt:new Date().toISOString(),
        localPayload:localRecord?syncClone(localRecord.payload):null,
        localDeleted:!localRecord,
        remote
      };
      local.queue=local.queue.filter(item=>item.key!==key);
      conflictCount++;
    }else{
      if(syncApplyRemoteToState(remote))changedState=true;
      local.manifest[key]=syncManifestEntry(remote,remoteHash);
      delete local.conflicts[key];
      local.queue=local.queue.filter(item=>item.key!==key);
      applied++;
    }
      if(remote.changeSeq>Number(local.lastCursor||0))local.lastCursor=remote.changeSeq;
    }

    if(changedState){
      connectedWorkspaceBeforeReplacement('cloud-pull');
      state=normalizeState(state);
      if(!save())throw new Error(lastStorageError||'Could not save synchronized data locally.');
    }else state=previousState;
  }catch(error){state=previousState;throw error;}
  finally{swoleCatSyncApplyingRemote=false;}
  // Persist the cursor only after the local data is durable.
  syncSaveLocal(local);
  if(changedState){renderHome();populateMuscles();updateActiveWorkoutChrome();}
  syncEmitChange();
  return {applied,conflicts:conflictCount};
}
async function syncPushQueue(ownerId,local,deviceId){
  let pushed=0,conflicts=0;
  const queue=[...local.queue];
  for(const mutation of queue){
    syncAssertAccount(ownerId);
    local.attempted[mutation.key]={key:mutation.key,mutationId:mutation.mutationId,hash:mutation.hash,deleted:mutation.deleted};
    syncSaveLocal(local); // record intent before any request can reach the server
    let result;
    if(mutation.expectedVersion==null){
      result=await swoleCatSyncProvider.insertRecord({
        ownerId,deviceId,mutation,schemaVersion:SWOLE_CAT_SYNC_SCHEMA_VERSION
      });
    }else{
      result=await swoleCatSyncProvider.updateRecord({
        ownerId,deviceId,mutation,schemaVersion:SWOLE_CAT_SYNC_SCHEMA_VERSION
      });
    }

    syncAssertAccount(ownerId);
    if(result?.conflict){
      const remote=syncNormalizeRemoteRow(result.current);
      if(remote&&(remote.ownerId!==ownerId||remote.type!==mutation.type||remote.id!==mutation.id))throw new Error('Mismatched cloud conflict record.');
      delete local.attempted[mutation.key];
      local.conflicts[mutation.key]={
        key:mutation.key,
        type:mutation.type,
        id:mutation.id,
        detectedAt:new Date().toISOString(),
        localPayload:mutation.deleted?null:syncClone(mutation.payload),
        localDeleted:mutation.deleted,
        remote
      };
      local.queue=local.queue.filter(item=>item.mutationId!==mutation.mutationId);
      conflicts++;
      syncSaveLocal(local);
      continue;
    }

    const remote=syncNormalizeRemoteRow(result?.row||result);
    if(!remote?.version||remote.ownerId!==ownerId||remote.type!==mutation.type||remote.id!==mutation.id||remote.lastMutationId!==mutation.mutationId||(remote.deletedAt?null:syncHashPayload(remote.payload))!==mutation.hash||!!remote.deletedAt!==mutation.deleted)throw new Error('Sync server did not return the expected saved record.');
    delete local.attempted[mutation.key];
    local.manifest[mutation.key]=syncManifestEntry(remote,mutation.hash);
    local.queue=local.queue.filter(item=>item.mutationId!==mutation.mutationId);
    // Only a sequential pull can advance the cursor. A write acknowledgement
    // may have a higher sequence than unseen changes from another device.
    pushed++;
    syncSaveLocal(local);
  }
  syncEmitChange();
  return {pushed,conflicts};
}
async function cloudSyncNow(){
  if(swoleCatSyncInFlight)return swoleCatSyncInFlight;

  swoleCatSyncInFlight=(async()=>{
    if(storageWriteBlocked)throw new Error('Sync is paused while local storage write protection is active.');
    const user=syncIdentityUser();
    if(!user?.id)throw new Error('Sign in to your Swole Cat cloud account before syncing.');
    syncAssertAccount(user.id);
    if(!syncCanUse())throw new Error('Cloud sync is not available on this device.');
    syncSetState({status:'syncing',lastError:''});
    const local=syncEnsureOwner(user.id);
    if(local.pausedAfterErase){
      local.pausedAfterErase=false; // explicit Sync Now is the only way to resume after local erase
      syncSaveLocal(local);
    }
    try{
      // Always pull first. Reading remote changes does not depend on this
      // installation's device row, so a browser-specific registration issue
      // must never block inbound cloud data from reaching the local app.
      await syncPullRemote(user.id,local);
      syncAssertAccount(user.id);
      const deviceId=await syncRegisterCurrentDevice(user.id,syncEnsureOwner(user.id));
      syncAssertAccount(user.id);
      await syncCaptureLocalChanges(true);
      const refreshed=syncEnsureOwner(user.id);
      // Recheck the current cloud profile before uploading; older clients may
      // have changed the account unit since our last pull.
      const cloudProfile=syncNormalizeRemoteRow(await swoleCatSyncProvider.getRecord({ownerId:user.id,type:'profile',id:'singleton'}));
      syncAssertAccount(user.id);
      if(cloudProfile){
        if(cloudProfile.ownerId!==user.id||cloudProfile.type!=='profile'||cloudProfile.id!=='singleton')throw new Error('Mismatched cloud profile record.');
        syncAssertRemoteUnit(cloudProfile);
      }
      const pushResult=await syncPushQueue(user.id,refreshed,deviceId);
      syncAssertAccount(user.id);
      const afterPush=syncEnsureOwner(user.id);
      await syncPullRemote(user.id,afterPush);
      syncAssertAccount(user.id);
      await syncCaptureLocalChanges(true);
      const finalLocal=syncEnsureOwner(user.id);
      finalLocal.lastSyncAt=new Date().toISOString();
      syncSaveLocal(finalLocal);
      syncSetState({
        status:Object.keys(finalLocal.conflicts).length?'conflict':'ready',
        lastError:'',
        lastSyncAt:finalLocal.lastSyncAt
      });
      if(finalLocal.queue.length)syncScheduleAuto('edits_during_sync',SWOLE_CAT_SYNC_AUTO_DELAY_MS,true);
      return {...syncPublicSnapshot(),pushed:pushResult.pushed};
    }catch(error){
      syncSetState({status:'error',lastError:error?.message||String(error)});
      throw error;
    }
  })();

  try{
    return await swoleCatSyncInFlight;
  }finally{
    swoleCatSyncInFlight=null;
  }
}
// Account exit is a transaction: sync first, verify no pending conflicts, write
// a durable owner-specific safety copy, sign out, then clean the on-device view.
// If any pre-logout step fails, leave the account signed in and data unchanged.
function syncSwitchSnapshotKey(ownerId){
  return SWOLE_CAT_SWITCH_SNAPSHOT_PREFIX+String(ownerId||'');
}
function syncReadAccountExitPending(){
  try{return JSON.parse(swoleCatStorage.getItem(SWOLE_CAT_SWITCH_PENDING_KEY)||'null')}
  catch(error){return null}
}
function syncCancelAccountExit(){
  const pending=syncReadAccountExitPending();
  if(pending?.phase==='prepared'){
    swoleCatStorage.removeItem(SWOLE_CAT_SWITCH_PENDING_KEY);
  }
  swoleCatSyncAccountExitInProgress=false;
  SwoleCatRuntime.events.dispatchEvent(new CustomEvent('connectedWorkspace:changed'));
}
async function syncPrepareAccountExit(ownerId){
  if(swoleCatSyncAccountExitInProgress)throw new Error('An account switch is already in progress.');
  if(!ownerId||syncIdentityUser()?.id!==ownerId)throw new Error('Account changed before sign-out could begin.');
  if(state.activeWorkout)throw new Error('Finish your active workout before switching accounts. An unfinished workout is local-only and cannot be cloud synced.');
  if(storageWriteBlocked)throw new Error('Local data storage is not writable, so account switching was stopped.');
  if(syncForeignAccountBlocked(ownerId))throw new Error('Local data does not belong to this cloud account. Export it before attempting an account switch.');
  const pending=syncReadAccountExitPending();
  if(pending)throw new Error('An earlier account switch needs recovery before you can sign out again.');
  connectedWorkspaceBeforeReplacement('account-exit');
  swoleCatSyncAccountExitInProgress=true;
  SwoleCatRuntime.events.dispatchEvent(new CustomEvent('connectedWorkspace:changed'));
  if(swoleCatSyncAutoTimer){clearTimeout(swoleCatSyncAutoTimer);swoleCatSyncAutoTimer=null;}
  if(swoleCatSyncCaptureTimer){clearTimeout(swoleCatSyncCaptureTimer);swoleCatSyncCaptureTimer=null;}
  try{
    if(typeof flushPendingStateSave==='function'&&!flushPendingStateSave())throw new Error('A pending local workout save could not complete.');
    let lastRaw='';
    for(let attempt=0;attempt<3;attempt++){
      const before=stateRevision;
      const synced=await cloudSyncNow();
      syncAssertAccount(ownerId);
      const local=syncLoadLocal();
      if(local.ownerId!==ownerId)throw new Error('Sync ownership changed unexpectedly.');
      if(local.pausedAfterErase)throw new Error('Sync is paused after an erase. Choose Sync Now and verify your account before switching.');
      if(Object.keys(local.conflicts).length||synced.conflicts)throw new Error('Resolve your existing cloud sync conflicts before switching accounts.');
      if(local.queue.length)throw new Error('Cloud still has queued local changes. Switching accounts is blocked.');
      // A state change during a network roundtrip may have missed the capture.
      const raw=swoleCatStorage.getItem(LSKEY);
      if(stateRevision!==before&&attempt<2)continue;
      await syncCaptureLocalChanges();
      if(syncLoadLocal().queue.length){if(attempt<2)continue;throw new Error('Unsynced changes appeared during sign-out. Try again once edits have stopped.');}
      lastRaw=raw;
      break;
    }
    if(!lastRaw)throw new Error('Could not verify a stable fully synchronized local state.');
    if(state.activeWorkout)throw new Error('An active workout started during the account switch.');
    const local=syncLoadLocal();
    const savedAt=new Date().toISOString();
    const safety={version:1,ownerId,savedAt,raw:lastRaw,syncLocal:local};
    const key=syncSwitchSnapshotKey(ownerId);
    swoleCatStorage.setItem(key,JSON.stringify(safety));
    const checked=JSON.parse(swoleCatStorage.getItem(key)||'null');
    if(checked?.ownerId!==ownerId||checked.raw!==lastRaw)throw new Error('Device could not verify the pre-sign-out workout safety snapshot.');
    swoleCatStorage.setItem(SWOLE_CAT_SWITCH_PENDING_KEY,JSON.stringify({version:1,ownerId,phase:'prepared',savedAt}));
    if(swoleCatStorage.getItem(LSKEY)!==lastRaw||syncIdentityUser()?.id!==ownerId){
      throw new Error('Local state changed while preparing to switch. Sign-out was canceled.');
    }
    return {ownerId,savedAt,sessionCount:state.sessions.length};
  }catch(error){
    try{syncCancelAccountExit()}catch(ignore){}
    throw error;
  }
}
function syncMarkAccountSignedOut(ownerId){
  const pending=syncReadAccountExitPending();
  if(pending?.phase!=='prepared'||pending.ownerId!==ownerId)throw new Error('No verified account exit is ready.');
  const next={...pending,phase:'signed_out'};
  swoleCatStorage.setItem(SWOLE_CAT_SWITCH_PENDING_KEY,JSON.stringify(next));
  return next;
}
function syncCompleteAccountExit(){
  const pending=syncReadAccountExitPending();
  if(pending?.phase!=='signed_out')throw new Error('Account sign-out has not been confirmed.');
  const key=syncSwitchSnapshotKey(pending.ownerId);
  const safety=JSON.parse(swoleCatStorage.getItem(key)||'null');
  if(safety?.ownerId!==pending.ownerId||!safety.raw)throw new Error('Account safety snapshot is unavailable. No local data will be cleared.');
  if(swoleCatStorage.getItem(LSKEY)!==safety.raw){
    // A post-sign-out edit to the old data must not be dropped automatically.
    throw new Error('Local workout data changed after signing out. Your data is preserved for recovery.');
  }
  const originalState=state,originalSync=syncLoadLocal();
  try{
    connectedWorkspaceBeforeReplacement('account-exit-cleanup');
    state=freshState();
    if(!save({syncRelevant:false}))throw new Error(lastStorageError||'Could not save the empty signed-out workspace.');
    const next=syncSaveLocal({...syncDefaultLocal(),pausedAfterErase:false});
    if(next.ownerId!==null||swoleCatStorage.getItem(LSKEY)==null)throw new Error('Signed-out workspace verification failed.');
    // The generic recovery and pre-import keys contain the previous owner's
    // data. Keep the verified owner-specific safety copy, but do not let
    // load() resurrect an older account's history into a new owner's workspace.
    swoleCatStorage.removeItem(RECOVERYKEY);
    swoleCatStorage.removeItem(IMPORTSNAPSHOTKEY);
    recoverySnapshotWritten=false;
    recoveredFromSnapshot=false;
    if(swoleCatStorage.getItem(RECOVERYKEY)!==null||swoleCatStorage.getItem(IMPORTSNAPSHOTKEY)!==null)
      throw new Error('Could not isolate legacy device recovery records.');
    swoleCatStorage.removeItem(SWOLE_CAT_SWITCH_PENDING_KEY);
    swoleCatSyncAccountExitInProgress=false;
    SwoleCatRuntime.events.dispatchEvent(new CustomEvent('connectedWorkspace:invalidated'));
    renderHome();populateMuscles();updateActiveWorkoutChrome();
    return {ok:true,snapshotAt:safety.savedAt};
  }catch(error){
    state=originalState;
    try{
      swoleCatStorage.setItem(LSKEY,safety.raw);
      syncSaveLocal(originalSync);
    }catch(ignore){}
    throw error;
  }
}
function syncReconcilePendingAccountExit(signedInOwnerId){
  const pending=syncReadAccountExitPending();
  if(!pending)return false;
  if(pending.phase==='signed_out'&&String(signedInOwnerId||'')!==String(pending.ownerId)){
    syncCompleteAccountExit();
    return true;
  }
  if(pending.phase==='prepared'&&signedInOwnerId===pending.ownerId){
    // Auth never completed sign-out; keep this account and its original data.
    syncCancelAccountExit();
    return false;
  }
  // Unknown auth outcome or account mismatch: never auto-clear unsafe state.
  swoleCatSyncAccountExitInProgress=false;
  return false;
}
function cloudSyncResetLocalMetadata(){
  SwoleCatRuntime.events.dispatchEvent(new CustomEvent('connectedWorkspace:invalidated'));
  const local=syncLoadLocal();
  const next=syncSaveLocal({
    ...syncDefaultLocal(),
    deviceId:local.deviceId||'',
    ownerId:syncIdentityUser()?.id||local.ownerId||null,
    pausedAfterErase:true // never silently re-download old account immediately after Erase
  });
  syncSetState({status:'idle',lastError:'',lastSyncAt:null});
  return next;
}

async function cloudSyncResolveConflict(key,choice){
  if(swoleCatSyncInFlight)throw new Error('Wait for the current sync to finish before resolving conflicts.');
  const user=syncIdentityUser();
  if(!user?.id)throw new Error('Sign in before resolving sync conflicts.');
  const local=syncEnsureOwner(user.id);
  const conflict=local.conflicts[key];
  if(!conflict)throw new Error('That sync conflict is no longer available.');
  const remote=syncNormalizeRemoteRow(conflict.remote);
  if(!remote)throw new Error('The cloud version of this conflict is unavailable.');

  if(remote.ownerId!==user.id||syncKey(remote.type,remote.id)!==key)throw new Error('Mismatched cloud conflict record.');
  syncAssertRemoteUnit(remote);
  if(choice==='cloud'){
    const previousState=state;
    state={...state};
    syncApplyRemoteToState(remote);
    const hash=remote.deletedAt?null:syncHashPayload(remote.payload);
    local.manifest[key]=syncManifestEntry(remote,hash);
    local.queue=local.queue.filter(item=>item.key!==key);
    delete local.conflicts[key];
    swoleCatSyncApplyingRemote=true;
    try{
      connectedWorkspaceBeforeReplacement('cloud-conflict-resolution');
      state=normalizeState(state);
      if(!save())throw new Error(lastStorageError||'Could not save the cloud version locally.');
    }catch(error){state=previousState;throw error;}
    finally{swoleCatSyncApplyingRemote=false}
    renderHome();populateMuscles();updateActiveWorkoutChrome();
    syncSaveLocal(local);
    syncEmitChange();
    return {ok:true,choice};
  }

  if(choice==='local'){
    local.manifest[key]=syncManifestEntry(
      remote,
      remote.deletedAt?null:syncHashPayload(remote.payload)
    );
    const split=key.indexOf(':');
    const type=key.slice(0,split),id=key.slice(split+1);
    const current=syncProjectState().get(key);
    if(!current){
      syncQueueMutation(local,{type,id,payload:null,hash:null},remote.version,true);
    }else{
      const hash=syncHashPayload(current.payload);
      syncQueueMutation(local,{type,id,payload:current.payload,hash},remote.version,false);
    }
    delete local.conflicts[key];
    syncSaveLocal(local);
    syncEmitChange();
    return {ok:true,choice};
  }

  throw new Error('Choose either this device or the cloud version.');
}
function cloudSyncConflictHtml(conflict){
  const remote=syncNormalizeRemoteRow(conflict.remote);
  const label=syncRecordLabel(conflict.type);
  const key=escAttr(conflict.key);
  return '<div class="card" style="margin-bottom:10px"><b>'+esc(label)+'</b>'+
    '<div class="mini" style="margin-top:6px">Both this device and the cloud changed this record. Nothing has been overwritten.</div>'+
    '<div class="actions"><button class="btn" onclick="cloudSyncResolveConflictFromUi(\''+key+'\',\'local\')">Keep this device</button>'+
    '<button class="btn secondary" onclick="cloudSyncResolveConflictFromUi(\''+key+'\',\'cloud\')">Use cloud</button></div></div>';
}
function cloudSyncSettingsHtml(){
  const identity=syncIdentity()?.snapshot?.();
  if(!identity?.configured)return '<div class="notice"><b>Multi-device sync unavailable</b><br>This build is running local-only.</div>';
  if(!identity?.signedIn)return '<div class="notice"><b>Multi-device sync is optional.</b><br>Sign in above when you want to connect this installation. Workouts remain fully local while signed out.</div>';

  if(syncForeignAccountBlocked(identity.user.id)){
    return '<div class="notice"><b>Sync stopped to keep cloud accounts separate.</b><br>This phone still has local workout data from another cloud account. Swole Cat has not overwritten or uploaded that data to the current account. Export a backup before deciding how to separate the accounts.</div>'+
      '<div class="actions"><button class="btn secondary" onclick="exportBackup()">Export local backup</button></div>';
  }
  const local=syncEnsureOwner(identity.user.id);
  const conflictCount=Object.keys(local.conflicts).length;
  const last=local.lastSyncAt?new Date(local.lastSyncAt).toLocaleString():'Never';
  const auto=syncAutoEnabled();
  const queued=local.queue.length;
  const error=swoleCatSyncState.lastError?'<br><br><span class="mini">'+esc(swoleCatSyncState.lastError)+'</span>':'';
  return '<div class="notice"><b>Record-level sync</b><br>Last sync: '+esc(last)+
    '<br>Queued local changes: '+queued+
    '<br>Conflicts waiting: '+conflictCount+
    '<br>Automatic sync: '+(local.pausedAfterErase?'Paused after local erase, press Sync Now to restore':auto?'On':'Off')+
    '<br><br><span class="mini">Active workouts stay local. Sync uses versioned records, not the whole app database, and ordinary workout saves never wait on the network.</span>'+error+'</div>'+
    '<div class="actions"><button class="btn" onclick="cloudSyncNowFromUi()">Sync Now</button>'+
    (conflictCount?'<button class="btn secondary" onclick="cloudSyncOpenConflictsFromUi()">Review conflicts</button>':'')+'</div>';
}
async function cloudSyncNowFromUi(){
  try{
    showToast('Syncing…');
    const result=await cloudSyncNow();
    showToast(result.conflicts?'Sync paused on conflict':'Sync complete');
    openSettings();
  }catch(error){
    alert('Could not sync right now: '+(error?.message||error));
  }
}
function cloudSyncOpenConflictsFromUi(){
  const user=syncIdentityUser();
  if(!user?.id)return;
  const local=syncEnsureOwner(user.id);
  const conflicts=Object.values(local.conflicts);
  openModal('Sync conflicts',
    conflicts.length
      ?'<div class="notice">Swole Cat never silently chooses between two edited versions. Pick which copy should win for each record.</div>'+conflicts.map(cloudSyncConflictHtml).join('')+'<div class="actions"><button class="btn secondary" onclick="openSettings()">Back</button></div>'
      :'<div class="notice">No sync conflicts are waiting.</div><div class="actions"><button class="btn secondary" onclick="openSettings()">Back</button></div>'
  );
}
async function cloudSyncResolveConflictFromUi(key,choice){
  try{
    await cloudSyncResolveConflict(key,choice);
    if(choice==='local')await cloudSyncNow();
    showToast(choice==='local'?'This device kept':'Cloud version applied');
    cloudSyncOpenConflictsFromUi();
  }catch(error){
    alert('Could not resolve that conflict: '+(error?.message||error));
  }
}

const swoleCatCloudSyncService=SwoleCatRuntime.registerService('cloudSync',{
  snapshot:syncPublicSnapshot,
  connectedWorkspaceFacts:syncConnectedWorkspaceFacts,
  connectedDigestSerialized:syncConnectedDigestSerialized,
  readConnectedReviewCandidate:syncReadConnectedReviewCandidate,
  readConnectedReviewPage:syncReadConnectedReviewPage,
  registerProvider:registerCloudSyncProvider,
  canUse:syncCanUse,
  captureLocalChanges:syncCaptureLocalChanges,
  syncNow:cloudSyncNow,
  scheduleAuto:syncScheduleAuto,
  resolveConflict:cloudSyncResolveConflict,
  resetLocalMetadata:cloudSyncResetLocalMetadata,
  prepareAccountExit:syncPrepareAccountExit,
  markAccountSignedOut:syncMarkAccountSignedOut,
  completeAccountExit:syncCompleteAccountExit,
  cancelAccountExit:syncCancelAccountExit,
  reconcilePendingAccountExit:syncReconcilePendingAccountExit
});

SwoleCatRuntime.events.addEventListener('state:saved',event=>{
  if(event?.detail?.syncRelevant===false)return;
  syncScheduleCapture();
  syncScheduleAuto('save');
});
SwoleCatRuntime.events.addEventListener('identity:changed',event=>{
  const detail=event?.detail;
  if(detail?.signedIn&&detail?.user?.id){
    if(syncForeignAccountBlocked(detail.user.id)){
      if(swoleCatSyncAutoTimer){clearTimeout(swoleCatSyncAutoTimer);swoleCatSyncAutoTimer=null;}
      if(swoleCatSyncCaptureTimer){clearTimeout(swoleCatSyncCaptureTimer);swoleCatSyncCaptureTimer=null;}
      syncSetState({status:'account_mismatch',lastError:'Cloud sync paused: local training belongs to a different signed-in account. Export a backup first.'});
      return;
    }
    syncEnsureOwner(detail.user.id);
    syncScheduleAuto('signed_in',1500,true);
  }
  syncEmitChange();
});

window.addEventListener('online',()=>syncScheduleAuto('online',500,true));
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible')syncScheduleAuto('foreground',900,true);
});
setInterval(()=>syncScheduleAuto('periodic',250,true),SWOLE_CAT_SYNC_AUTO_REFRESH_MS);
