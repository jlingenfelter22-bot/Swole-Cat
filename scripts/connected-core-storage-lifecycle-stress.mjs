import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const core=readFileSync(new URL('../src/js/01-core-runtime.js',import.meta.url),'utf8');
const start=core.indexOf('function connectedWorkspaceBeforeReplacement('),end=core.indexOf('function save(options={}){',start);
assert(start>=0&&end>start);
let service=null,writes=0,raw='original',suspensions=0,notices=0,failWrite=false;
const context=vm.createContext({
 LSKEY:'primary',swoleCatStorage:{setItem(k,v){assert.equal(k,'primary');writes++;if(failWrite)throw Error('private failure');raw=v}},
 SwoleCatRuntime:{getService:n=>{assert.equal(n,'connectedWorkspaceLifecycle');return service},events:{dispatchEvent:e=>{assert.equal(e.type,'connectedWorkspace:invalidated');notices++}}},
 CustomEvent:class{constructor(type){this.type=type}}
});
vm.runInContext(core.slice(start,end),context);
const write=context.writeCorePrimaryState,replace=context.connectedWorkspaceBeforeReplacement;
write('one');assert.equal(raw,'one');assert.equal(writes,1);replace('ordinary-disabled');assert.equal(notices,1);
const install=(fn,before=()=>true)=>{service={writeOrdinary:fn,beforeReplacement:before,suspend(){suspensions++}}};
install((v,commit)=>commit());write('two');assert.equal(writes,2);assert.equal(raw,'two');
install((v,commit)=>{commit();throw Error('receipt failure')});write('three');assert.equal(writes,3);assert.equal(raw,'three');assert.equal(suspensions,1);
install(()=>{throw Error('marker failure')});write('four');assert.equal(writes,4);assert.equal(raw,'four');assert.equal(suspensions,2);
install((v,commit)=>{commit();commit()});write('five');assert.equal(writes,5);assert.equal(suspensions,3);
failWrite=true;install((v,commit)=>commit());assert.throws(()=>write('six'),/private failure/);assert.equal(writes,6);assert.equal(raw,'five');failWrite=false;
let delayed;install((v,commit)=>{delayed=commit;return Promise.resolve(true)});write('seven');assert.equal(writes,7);assert.throws(()=>delayed());assert.equal(writes,7);
install((v,commit)=>commit(),()=>false);assert.throws(()=>replace('import'));assert.equal(notices,1);
install((v,commit)=>commit(),()=>{throw Error('invalidation failure')});assert.throws(()=>replace('restore'));assert.equal(notices,1);
install((v,commit)=>commit(),()=>true);replace('erase');assert.equal(notices,2);
console.log('CONNECTED_CORE_STORAGE_LIFECYCLE_PASS');
