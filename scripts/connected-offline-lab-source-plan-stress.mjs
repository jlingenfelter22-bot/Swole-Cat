import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {prepareOfflineLabSources} from '../dev/connected/offline-lab-source-plan.mjs';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const source={capacitor:JSON.parse(await read('capacitor.config.json')),cloud:await read('src/js/10a-cloud-config.js'),auth:await read('src/js/10c-supabase-auth-provider.js'),updater:await read('src/js/09a-app-updater.js'),native:await read('scripts/configure-android.mjs')};
const prior=structuredClone(source),lab=prepareOfflineLabSources(source);
assert.deepEqual(source,prior);
assert.equal(lab.capacitor.appId,'com.jlingenfelter.swolecat.connectedlab');assert.equal(lab.capacitor.appName,'Swole Cat Connected Lab');
assert(lab.cloud.includes('const disabled=true;'));
assert(lab.cloud.includes("const SWOLE_CAT_CLOUD_BUILD_URL='';"));assert(lab.cloud.includes("const SWOLE_CAT_CLOUD_BUILD_KEY='';"));
assert(!lab.cloud.includes('sb_publishable_'));assert(!lab.cloud.includes('.supabase.co'));
assert(lab.auth.includes(lab.capacitor.appId+'://auth/callback'));assert(!lab.auth.includes(source.capacitor.appId));
assert(lab.updater.includes('function appUpdaterPlugin(){\n return null;'));assert(!lab.updater.includes('updates/testing.json'));
assert(!lab.native.includes('await configureAndroidUpdater()'));assert(lab.native.includes('const signingEnabled=false;'));
assert(lab.native.includes('android:allowBackup="false"'));assert(lab.native.includes('Fresh isolated Android tree required'));
for(const s of [lab.cloud,lab.auth,lab.updater])new Function(s);
assert.throws(()=>prepareOfflineLabSources({...source,capacitor:{...source.capacitor,appId:lab.capacitor.appId}}));
assert.throws(()=>prepareOfflineLabSources({...source,cloud:source.cloud.replace('const disabled=runtime.disabled===true;','const disabled=false;')}));
assert.throws(()=>prepareOfflineLabSources({...source,native:source.native.replace('const updater=await configureAndroidUpdater();','')}));
// Exercise actual transformed runtime functions, not just text markers.
function executeCloud(script,config){
 let service;
 new Function('window','isPlainObject','SwoleCatRuntime',script)({SWOLE_CAT_CLOUD_CONFIG:config},x=>x!==null&&typeof x==='object'&&!Array.isArray(x),{registerService(name,value){assert.equal(name,'cloudConfig');service=value}});
 return service.read();
}
const override={disabled:false,supabaseUrl:'https://fixture.invalid',supabasePublishableKey:'sb_publishable_fixture',googleWebClientId:'fixture'};
assert.equal(executeCloud(source.cloud,override).configured,true);
for(const config of [undefined,override,{...override,disabled:true}]){
 const f=executeCloud(lab.cloud,config);
 assert.deepEqual(f,{provider:'supabase',supabaseUrl:'',supabasePublishableKey:'',googleWebClientId:'',configured:false});
}
let updaterService,pluginLookups=0;
const runtime=new Function('SwoleCatRuntime','capacitorPlugin','isNativeApp','nativePlatform','state',lab.updater+'\nreturn {supported:appUpdaterIsSupported,automatic:maybeCheckForAppUpdate};')({registerService(name,value){assert.equal(name,'appUpdater');updaterService=value}},()=>{pluginLookups++;throw Error('Unexpected native updater lookup')},()=>true,()=>'android',{activeWorkout:null});
assert.equal(runtime.supported(),false);
assert.equal(await runtime.automatic(),undefined);
assert.equal(await updaterService.check({manual:false}),null);
assert.equal(updaterService.snapshot().status,'unsupported');
assert.equal(pluginLookups,0);
console.log('CONNECTED_OFFLINE_LAB_SOURCE_PLAN_PASS (transformed runtime boundary, no build)');
