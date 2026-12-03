// Isolated canonical load codec. No runtime registration, network or storage.
// This draft is intentionally NOT a live migration or sync wire format.
export const CANONICAL_LOAD_FORMAT='swole-cat-canonical-load-draft';
export const CANONICAL_LOAD_VERSION=1;
const MG_PER_UNIT=Object.freeze({lb:453592.37,kg:1000000});
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const obj=(v,path)=>{
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid object: '+path);
 return v;
};
const list=(v,path)=>{
 if(!Array.isArray(v))throw Error('Invalid list: '+path);
 return v;
};
const unit=(u)=>{
 if(u!=='lb'&&u!=='kg')throw Error('Unknown source/display load unit');
 return u;
};
export function loadToMilligrams(value,sourceUnit){
 const factor=MG_PER_UNIT[unit(sourceUnit)];
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('Invalid nonnegative load');
 const result=Math.round(value*factor);
 if(!Number.isSafeInteger(result))throw Error('Load outside safe integer range');
 return result===0?0:result;
}
export function milligramsToLoad(value,displayUnit){
 const factor=MG_PER_UNIT[unit(displayUnit)];
 if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid canonical load');
 // Keep full precision here. Rendering/input boundaries may round separately.
 return value/factor;
}
function field(o,key,path,convert){
 if(!has(o,key))return; // absence is distinct from an explicitly recorded zero
 try{o[key]=convert(o[key]);}catch(error){throw Error(path+'.'+key+': '+error.message);}
}
function optionalObject(o,key,path,visit){
 if(!has(o,key)||o[key]==null)return;
 visit(obj(o[key],path+'.'+key),path+'.'+key);
}
function each(o,key,path,visit,required=false){
 if(!has(o,key)&&!required)return;
 list(o[key],path+'.'+key).forEach((v,i)=>visit(obj(v,path+'.'+key+'['+i+']'),path+'.'+key+'['+i+']'));
}
function cloneTree(value,ancestors=new Set()){
 // Persisted JSON is a tree. Clone each occurrence independently, even if
 // a caller constructed a synthetic object with shared nested references.
 if(value===null||typeof value!=='object')return value;
 if(ancestors.has(value))throw Error('Cyclic source payload');
 ancestors.add(value);
 try{return Array.isArray(value)?value.map(v=>cloneTree(v,ancestors)):Object.fromEntries(Object.entries(value).map(([k,v])=>[k,cloneTree(v,ancestors)]));}
 finally{ancestors.delete(value);}
}
function transform(kind,input,convert){
 const out=cloneTree(obj(input,kind));
 const config=(o,p)=>field(o,'increment',p,convert);
 const routine=(o,p)=>each(o,'exercises',p,config,true);
 const exercise=(o,p)=>{
  optionalObject(o,'config',p,config);
  optionalObject(o,'targetOverride',p,(v,q)=>field(v,'weight',q,convert));
  each(o,'sets',p,(v,q)=>field(v,'weight',q,convert),true);
 };
 const workout=(o,p)=>each(o,'exercises',p,exercise,true);
 const body=(o,p)=>field(o,'value',p,convert);
 const settings=(o,p)=>field(o,'defaultIncrement',p,convert);
 switch(kind){
  case 'workspace':
   optionalObject(out,'settings',kind,settings);
   each(out,'routines',kind,routine,true);
   each(out,'sessions',kind,workout,true);
   each(out,'bodyweight',kind,body,true);
   optionalObject(out,'activeWorkout',kind,workout);
   break;
  case 'routine':routine(out,kind);break;
  case 'session':case 'active_workout':workout(out,kind);break;
  case 'settings':settings(out,kind);break;
  case 'bodyweight':each(out,'entries',kind,body,true);break;
  case 'share':
   if(out.kind==='routine')routine(obj(out.routine,'share.routine'),'share.routine');
   else if(out.kind==='program')each(out,'routines','share',routine,true);
   else throw Error('Unknown shared plan type');
   break;
  default:throw Error('Unsupported canonical load kind');
 }
 return out;
}
function declaredUnit(kind,data){
 if(kind==='workspace')return data.profile?.unit;
 if(kind==='share')return data.unit;
 return undefined;
}
function stripUnit(kind,data){
 if(kind==='workspace')delete obj(data.profile,'workspace.profile').unit;
 if(kind==='share')delete data.unit;
}
function applyUnit(kind,data,u){
 if(kind==='workspace')obj(data.profile,'workspace.profile').unit=u;
 if(kind==='share')data.unit=u;
}
function validateLegacy(kind,data,sourceUnit){
 obj(data,kind);
 if(kind==='workspace'&&data.schemaVersion!==1)throw Error('Unsupported legacy workspace schema');
 if(kind==='share'&&(data.format!=='swole-cat-share'||data.version!==1))throw Error('Unsupported legacy share format');
 if((kind==='workspace'||kind==='share')&&declaredUnit(kind,data)!==sourceUnit)throw Error('Declared and verified source units disagree');
 if(has(data,'format')&&data.format===CANONICAL_LOAD_FORMAT)throw Error('Already canonical; refusing double conversion');
}
// The caller must supply independently established provenance. A profile unit
// alone cannot establish the correctness of historical mixed-client records.
export function encodeCanonicalLoad(kind,data,{sourceUnit,provenance}={}){
 unit(sourceUnit);
 if(typeof provenance!=='string'||!provenance.trim())throw Error('Verified source provenance is required');
 validateLegacy(kind,data,sourceUnit);
 const payload=transform(kind,data,v=>loadToMilligrams(v,sourceUnit));
 stripUnit(kind,payload);
 return {format:CANONICAL_LOAD_FORMAT,version:CANONICAL_LOAD_VERSION,kind,loadUnit:'mg',sourceUnit,provenance:provenance.trim(),payload};
}
export function projectCanonicalLoad(envelope,displayUnit){
 unit(displayUnit);
 obj(envelope,'canonical envelope');
 if(envelope.format!==CANONICAL_LOAD_FORMAT||envelope.version!==CANONICAL_LOAD_VERSION||envelope.loadUnit!=='mg')throw Error('Unsupported canonical load format');
 unit(envelope.sourceUnit);
 if(typeof envelope.provenance!=='string'||!envelope.provenance.trim())throw Error('Missing canonical provenance');
 if((envelope.kind==='workspace'||envelope.kind==='share')&&declaredUnit(envelope.kind,obj(envelope.payload,'payload'))!==undefined)throw Error('Unexpected legacy unit in canonical payload');
 const view=transform(envelope.kind,envelope.payload,v=>milligramsToLoad(v,displayUnit));
 applyUnit(envelope.kind,view,displayUnit);
 validateLegacy(envelope.kind,view,displayUnit);
 return view;
}
// Legacy backup import is an explicit boundary, not a storage rewrite.
export function encodeLegacyBackup(backup,{sourceUnit,provenance}={}){
 obj(backup,'backup');
 if(backup.format!=='swole-cat-backup'||backup.formatVersion!==1||backup.schemaVersion!==1)throw Error('Unsupported legacy backup format');
 const {state,...metadata}=backup;
 return {metadata:structuredClone(metadata),workspace:encodeCanonicalLoad('workspace',state,{sourceUnit,provenance})};
}
export function projectLegacyBackup(backup,displayUnit){
 obj(backup,'canonical backup draft');
 if(backup.workspace?.kind!=='workspace')throw Error('Invalid canonical backup workspace');
 return {...structuredClone(obj(backup.metadata,'backup metadata')),state:projectCanonicalLoad(backup.workspace,displayUnit)};
}
