// Connected Phase 00.2c: isolated measurement contract, not runtime or wire activation.
import {loadToMilligrams,milligramsToLoad} from '../measurement/canonical-load.mjs';
export const MEASUREMENT_FORMAT='swole-cat-connected-measurement';
export const MEASUREMENT_VERSION=1;
const LOAD=['external','assistance','bodyweight'];
const METRIC=['reps','duration','distance'];
const TYPES=['working','warmup','drop','failure'];
// Draft input bounds, deliberately generous; revise against actual use cases.
const MAX={load:2000000000,reps:10000,duration:86400000,distance:1000000000,sets:1000};
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const fail=m=>{throw new Error(m)};
function record(v,keys){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)fail('Expected plain record');
 if(Object.keys(v).some(k=>!keys.includes(k)))fail('Unknown field');
 return v;
}
function integer(n,min,max){if(!Number.isSafeInteger(n)||n<min||n>max)fail('Invalid integer quantity');return n===0?0:n}
function number(n){if(typeof n!=='number'||!Number.isFinite(n)||n<0)fail('Invalid quantity');return n}
function scaled(n,f,max){return integer(Math.round(number(n)*f),1,max)}
function choice(v,values){if(!values.includes(v))fail('Invalid measurement semantics');return v}
function identifier(v){if(typeof v!=='string'||!v.trim()||v.length>180)fail('Invalid identifier');return v}
function safeAdd(a,b){return integer(a+b,0,Number.MAX_SAFE_INTEGER)}
const SET_KEYS=['format','version','setId','exerciseId','slotId','loadType','measurement','setType','loadMg','reps','durationMs','distanceMm'];
export function validateCompletedSet(s){
 record(s,SET_KEYS);
 if(s.format!==MEASUREMENT_FORMAT||s.version!==MEASUREMENT_VERSION)fail('Unsupported measurement version');
 identifier(s.setId);identifier(s.exerciseId);identifier(s.slotId);
 choice(s.loadType,LOAD);choice(s.measurement,METRIC);choice(s.setType,TYPES);
 if(s.loadType==='bodyweight'){
  if(has(s,'loadMg'))fail('Bodyweight must not carry a load');
 }else integer(s.loadMg,0,MAX.load);
 const fields={reps:MAX.reps,durationMs:MAX.duration,distanceMm:MAX.distance};
 const expected={reps:'reps',duration:'durationMs',distance:'distanceMm'}[s.measurement];
 for(const [key,max] of Object.entries(fields)){
  if(key===expected)integer(s[key],1,max);
  else if(has(s,key))fail('Mixed measurement fields');
 }
 return s;
}
// Explicit completion-time semantics only; never guess from profile/catalog.
// Load conventions are the recorded resistance/assistance, not body mass.
export function encodeCompletedSet(input){
 record(input,['setId','exerciseId','slotId','loadType','measurement','setType','done','load','loadUnit','value','valueUnit']);
 if(input.done!==true)fail('Only completed sets may be encoded');
 const {setId,exerciseId,slotId,loadType,measurement,setType}=input;
 choice(loadType,LOAD);choice(measurement,METRIC);choice(setType,TYPES);
 const out={format:MEASUREMENT_FORMAT,version:MEASUREMENT_VERSION,setId,exerciseId,slotId,loadType,measurement,setType};
 if(loadType==='bodyweight'){
  if(has(input,'load')||has(input,'loadUnit'))fail('Bodyweight must not carry a load');
 }else out.loadMg=integer(loadToMilligrams(input.load,input.loadUnit),0,MAX.load);
 if(measurement==='reps'){
  if(input.valueUnit!=='reps')fail('Expected repetitions');
  out.reps=integer(input.value,1,MAX.reps);
 }else if(measurement==='duration'){
  if(input.valueUnit!=='s'&&input.valueUnit!=='ms')fail('Expected explicit duration unit');
  out.durationMs=scaled(input.value,input.valueUnit==='s'?1000:1,MAX.duration);
 }else{
  if(input.valueUnit!=='m'&&input.valueUnit!=='ft'&&input.valueUnit!=='mm')fail('Expected explicit distance unit');
  out.distanceMm=scaled(input.value,{m:1000,ft:304.8,mm:1}[input.valueUnit],MAX.distance);
 }
 return validateCompletedSet(out);
}
export function projectCompletedSet(s,{loadUnit,distanceUnit}){
 validateCompletedSet(s);
 choice(loadUnit,['lb','kg']);choice(distanceUnit,['m','ft']);
 const out={setId:s.setId,exerciseId:s.exerciseId,slotId:s.slotId,loadType:s.loadType,measurement:s.measurement,setType:s.setType,done:true};
 if(s.loadType!=='bodyweight'){out.load=milligramsToLoad(s.loadMg,loadUnit);out.loadUnit=loadUnit;}
 if(s.measurement==='reps'){out.value=s.reps;out.valueUnit='reps'}
 else if(s.measurement==='duration'){out.value=s.durationMs/1000;out.valueUnit='s'}
 else{out.value=s.distanceMm/(distanceUnit==='m'?1000:304.8);out.valueUnit=distanceUnit}
 return out;
}
// Measurement compatibility ONLY, not a shared PR algorithm. Caller must
// enforce same owner and exact exercise identity/load convention before use.
// Slot ID can vary between workouts.
export function comparableSets(a,b){
 validateCompletedSet(a);validateCompletedSet(b);
 return a.exerciseId===b.exerciseId&&a.loadType===b.loadType&&a.measurement===b.measurement&&a.setType==='working'&&b.setType==='working';
}
// Shared plan has targets for the chosen metric, never a person's weight,
// increment, history, private notes, RIR or progression recommendation.
const SLOT_KEYS=['format','version','slotId','exerciseId','loadType','measurement','workingSets','min','max'];
function metricQuantity(measurement,value,unit){
 if(measurement==='reps'){if(unit!=='reps')fail('Expected repetitions');return integer(value,1,MAX.reps)}
 if(measurement==='duration'){choice(unit,['s','ms']);return scaled(value,unit==='s'?1000:1,MAX.duration)}
 choice(unit,['m','ft','mm']);return scaled(value,{m:1000,ft:304.8,mm:1}[unit],MAX.distance);
}
export function validatePlanSlot(s){
 record(s,SLOT_KEYS);
 if(s.format!==MEASUREMENT_FORMAT||s.version!==MEASUREMENT_VERSION)fail('Unsupported measurement version');
 identifier(s.slotId);identifier(s.exerciseId);
 choice(s.loadType,LOAD);choice(s.measurement,METRIC);integer(s.workingSets,1,20);
 const max={reps:MAX.reps,duration:MAX.duration,distance:MAX.distance}[s.measurement];
 integer(s.min,1,max);integer(s.max,s.min,max);
 return s;
}
export function encodePlanSlot(input){
 record(input,['slotId','exerciseId','loadType','measurement','workingSets','min','max','valueUnit']);
 const {slotId,exerciseId,loadType,measurement,workingSets}=input;
 choice(measurement,METRIC);
 return validatePlanSlot({format:MEASUREMENT_FORMAT,version:MEASUREMENT_VERSION,slotId,exerciseId,loadType,measurement,workingSets,
 min:metricQuantity(measurement,input.min,input.valueUnit),max:metricQuantity(measurement,input.max,input.valueUnit)});
}
export function projectPlanSlot(s,distanceUnit){
 validatePlanSlot(s);choice(distanceUnit,['m','ft']);
 const factor=s.measurement==='reps'?1:s.measurement==='duration'?1000:distanceUnit==='m'?1000:304.8;
 const {slotId,exerciseId,loadType,measurement,workingSets}=s;
 return {slotId,exerciseId,loadType,measurement,workingSets,min:s.min/factor,max:s.max/factor,
 valueUnit:measurement==='reps'?'reps':measurement==='duration'?'s':distanceUnit};
}
const METRICS=['workingSets','externalReps','assistedReps','bodyweightReps','externalVolumeMgReps','durationMs','distanceMm'];
const empty=()=>Object.fromEntries(METRICS.map(k=>[k,0]));
export function summarizeCompletedSets(sets){
 if(!Array.isArray(sets)||sets.length>MAX.sets)fail('Invalid completed set list');
 const seen=new Set(),summary=empty();
 for(const set of sets){
  validateCompletedSet(set);
  if(seen.has(set.setId))fail('Duplicate completed set');
  seen.add(set.setId);
  // Explicit definition: shared working-set stats, not legacy sessionVolume.
  if(set.setType!=='working')continue;
  summary.workingSets++;
  if(set.measurement==='reps'){
   const key={external:'externalReps',assistance:'assistedReps',bodyweight:'bodyweightReps'}[set.loadType];
   summary[key]=safeAdd(summary[key],set.reps);
   if(set.loadType==='external')summary.externalVolumeMgReps=safeAdd(summary.externalVolumeMgReps,integer(set.loadMg*set.reps,0,Number.MAX_SAFE_INTEGER));
  }else if(set.measurement==='duration')summary.durationMs=safeAdd(summary.durationMs,set.durationMs);
  else summary.distanceMm=safeAdd(summary.distanceMm,set.distanceMm);
 }
 return summary;
}
// Only approved aggregate fields leave the personal boundary. Absence means
// withheld/unknown; a shared zero is an explicit observation. Caller must
// independently enforce owner/session and audience permissions on the server.
export function selectSharedMetrics(summary,allowed){
 record(summary,METRICS);
 if(!Array.isArray(allowed)||new Set(allowed).size!==allowed.length||allowed.some(k=>!METRICS.includes(k)))fail('Invalid metric consent');
 for(const key of METRICS)integer(summary[key],0,Number.MAX_SAFE_INTEGER);
 return Object.fromEntries(allowed.map(key=>[key,summary[key]]));
}
// Caller must supply only rows authorized for the viewer, including explicit
// consent to reveal the workout's existence/count. One latest authoritative
// summary per owner + completed personal workout.
// Duplicate delivery of identical revision is harmless; conflicting duplicate
// or mixed revisions fail closed, requiring caller to resolve authoritative row.
export function aggregateSharedSummaries(rows){
 if(!Array.isArray(rows)||rows.length>10000)fail('Invalid summary list');
 const unique=new Map(),owners=new Set(),metrics=Object.fromEntries(METRICS.map(k=>[k,{value:null,workouts:0,contributors:0}]));
 const metricOwners=Object.fromEntries(METRICS.map(k=>[k,new Set()]));
 for(const row of rows){
  record(row,['ownerId','workoutId','revision','metrics']);
  identifier(row.ownerId);identifier(row.workoutId);integer(row.revision,1,Number.MAX_SAFE_INTEGER);
  record(row.metrics,METRICS);
  const ordered=Object.fromEntries(METRICS.filter(k=>has(row.metrics,k)).map(k=>[k,integer(row.metrics[k],0,Number.MAX_SAFE_INTEGER)]));
  const key=JSON.stringify([row.ownerId,row.workoutId]);
  const fingerprint=JSON.stringify([row.revision,ordered]);
  if(unique.has(key)){if(unique.get(key)!==fingerprint)fail('Conflicting workout summary');continue}
  unique.set(key,fingerprint);owners.add(row.ownerId);
  for(const [k,v] of Object.entries(ordered)){
   metrics[k].value=safeAdd(metrics[k].value??0,v);metrics[k].workouts++;metricOwners[k].add(row.ownerId);
  }
 }
 for(const k of METRICS)metrics[k].contributors=metricOwners[k].size;
 return {workouts:unique.size,contributors:owners.size,metrics};
}
