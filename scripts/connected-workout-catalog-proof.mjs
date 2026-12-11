// Extract only built-in exercise identities and the actual core's default
// measurement semantics. No personal state, notes, loads or custom exercises.
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {validatePlanSlot} from '../src/connected/measurement.mjs';
const read=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
const data=read('../src/data/exercises.js'),engine=read('../src/js/06-workout-engine.js');
const source=data.trim().match(/^const LIBRARY=(\[.*\]);$/s);
assert(source,'expected static built-in JSON catalog');
const lib=JSON.parse(source[1]);
assert(Array.isArray(lib)&&lib.length===310,'catalog change requires explicit review');
const byId=new Map();
for(const e of lib){
 assert(e.custom===false&&/^lib_[0-9]+$/.test(e.id)&&!byId.has(e.id),'unique built-in ID');
 byId.set(e.id,e);
}
// Evaluate only the two reviewed, pure core function declarations against
// the static library. No runtime boot or user/workout state.
function declaration(name,next){
 const start=engine.indexOf('function '+name+'('),end=engine.indexOf('\nfunction '+next+'(',start+1);
 assert(start>=0&&end>start,'core function boundary changed');
 return engine.slice(start,end);
}
const context=vm.createContext({exById:id=>byId.get(id)});
vm.runInContext(declaration('exerciseLoadType','exerciseLoadLabel')+'\n'+declaration('exerciseMeasurementType','loggedExerciseMeasurement'),context,{timeout:1000});
const rows=lib.map(e=>({
 exerciseId:e.id,loadType:context.exerciseLoadType(e.id),measurement:context.exerciseMeasurementType(e.id)
}));
const expected={'external/reps':266,'bodyweight/reps':29,'assistance/reps':3,'bodyweight/duration':4,'external/distance':8};
const counts={};
for(const row of rows){
 const key=row.loadType+'/'+row.measurement;counts[key]=(counts[key]??0)+1;
 validatePlanSlot({format:'swole-cat-connected-measurement',version:1,slotId:'catalog-proof',...row,workingSets:3,min:1,max:10});
}
assert.deepEqual(counts,expected,'core catalog semantics changed; review before updating baseline');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
process.stdout.write(JSON.stringify({catalogSha256:sha(data),engineSha256:sha(engine),counts,rows})+'\n');
