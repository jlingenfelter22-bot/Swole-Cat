// Exercise the actual transformed Android configuration script against a
// minimal generated-project-shaped fixture. Not a Capacitor or Gradle build.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {JSDOM} from 'jsdom';
import {prepareOfflineLabSources} from '../dev/connected/offline-lab-source-plan.mjs';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const source={capacitor:JSON.parse(await read('capacitor.config.json')),cloud:await read('src/js/10a-cloud-config.js'),auth:await read('src/js/10c-supabase-auth-provider.js'),updater:await read('src/js/09a-app-updater.js'),native:await read('scripts/configure-android.mjs')};
const lab=prepareOfflineLabSources(source),pkg=JSON.parse(await read('package.json'));
const id=lab.capacitor.appId,normal=source.capacitor.appId;
const ns='http://schemas.android.com/apk/res/android';
const root=await mkdtemp(join(tmpdir(),'swolecat-lab-native-'));
const app='android/app',manifest=app+'/src/main/AndroidManifest.xml',gradle=app+'/build.gradle',java=app+'/src/main/java/'+id.replaceAll('.','/');
async function createFixture(name,{legacy=false,backup=true,updater=false}={}){
 const dir=join(root,name);
 async function put(p,s){const f=join(dir,p);await mkdir(dirname(f),{recursive:true});await writeFile(f,s)}
 await put('package.json',JSON.stringify(pkg));
 await put('capacitor.config.json',JSON.stringify(lab.capacitor));
 await put('scripts/configure-android.mjs',lab.native);
 await put(gradle,`android {
    namespace "${id}"
    defaultConfig {
        applicationId "${id}"
        versionCode 1
        versionName "0.0"
    }
    buildTypes {
        release { minifyEnabled false }
    }
}`);
 await put(manifest,`<manifest xmlns:android="${ns}">
   <uses-permission android:name="android.permission.INTERNET"/>
   ${updater?'<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>':''}
   <application ${backup?'android:allowBackup="true"':''} android:label="@string/app_name">
     <activity android:name=".MainActivity" android:exported="true">
       <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
       ${legacy?'<intent-filter><data android:scheme="'+normal+'"/></intent-filter>':''}
     </activity>
   </application>
</manifest>`);
 await put(java+'/MainActivity.java',`package ${id};
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {}
`);
 return dir;
}
function run(dir,env={}){
 const result=spawnSync(process.execPath,['scripts/configure-android.mjs'],{cwd:dir,env,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
 if(result.error)throw result.error;
 return result;
}
async function verify(dir){
 const xml=await readFile(join(dir,manifest),'utf8'),dom=new JSDOM(xml,{contentType:'application/xml'});
 try{
  const doc=dom.window.document;
  assert.equal(doc.querySelector('application').getAttributeNS(ns,'allowBackup'),'false');
  const permissions=[...doc.querySelectorAll('uses-permission')].map(x=>x.getAttributeNS(ns,'name'));
  assert.deepEqual(permissions,['android.permission.INTERNET']);
  const schemes=[...doc.querySelectorAll('data')];
  assert.equal(schemes.length,1);assert.equal(schemes[0].getAttributeNS(ns,'scheme'),id);
  assert.equal(schemes[0].getAttributeNS(ns,'host'),'auth');assert.equal(schemes[0].getAttributeNS(ns,'pathPrefix'),'/callback');
  assert.equal(doc.querySelectorAll('receiver').length,0);assert(!xml.includes(normal));
 }finally{dom.window.close()}
 const g=await readFile(join(dir,gradle),'utf8'),activity=await readFile(join(dir,java,'MainActivity.java'),'utf8');
 assert(g.includes('applicationId "'+id+'"'));assert(g.includes('namespace "'+id+'"'));
 assert(g.includes('versionCode '+pkg.swoleCat.androidVersionCode));assert(g.includes('versionName "'+pkg.version+'"'));
 assert(!g.includes('signingConfig'));assert(!activity.includes('SwoleCatUpdater'));
 assert.equal(activity.split('registerPlugin(SwoleCatSecureStoragePlugin.class);').length,2);
 const files=(await readdir(join(dir,java))).sort();
 assert.deepEqual(files,['MainActivity.java','SwoleCatSecureStoragePlugin.java']);
 const secure=await readFile(join(dir,java,'SwoleCatSecureStoragePlugin.java'),'utf8');
 assert(secure.includes('package '+id+';'));assert(secure.includes('AndroidKeyStore'));assert(secure.includes('AES/GCM/NoPadding'));
 return {xml,g,activity,secure};
}
try{
 for(const [name,backup] of [['existing-backup',true],['missing-backup',false]]){
  const dir=await createFixture(name,{backup});
  assert.equal(run(dir).status,0,'Transformed native configuration failed');
  const once=await verify(dir);
  assert.equal(run(dir).status,0,'Repeated transformed configuration failed');
  assert.deepEqual(await verify(dir),once,'Native configuration must be idempotent');
 }
 // Exercise the exact transformed configurator on alternate literal
 // Groovy declarations and compact generated-project formatting.
 for(const [name,sourceText] of [
  ['compact-assignment',`android { namespace = '${id}'; defaultConfig { applicationId = '${id}'; versionCode = 1; versionName = '0.0'; } }`],
  ['compact-method',`android { namespace("${id}"); defaultConfig { applicationId("${id}"); versionCode(1); versionName("0.0"); } }`]
 ]){
  const dir=await createFixture(name);
  await writeFile(join(dir,gradle),sourceText);
  const result=run(dir);assert.equal(result.status,0,result.stderr);
  const once=await verify(dir);
  assert.equal(run(dir).status,0);
  assert.deepEqual(await verify(dir),once);
 }
 for(const [name,sourceText] of [
  ['duplicate-package',`android { namespace "${id}"; namespace "${id}"; defaultConfig { applicationId "${id}"; versionCode 1; versionName "0.0"; } }`],
  ['foreign-assignment',`android { namespace = "${normal}"; defaultConfig { applicationId = "${id}"; versionCode = 1; versionName = "0.0"; } }`],
  ['dynamic-version',`android { namespace "${id}"; defaultConfig { applicationId "${id}"; versionCode 1+2; versionName "0.0"; } }`],
  ['dynamic-package',`android { namespace "${id}"; defaultConfig { applicationId "${id}" + ".other"; versionCode 1; versionName "0.0"; } }`]
 ]){
  const dir=await createFixture(name);
  await writeFile(join(dir,gradle),sourceText);
  const result=run(dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Unexpected Lab native (package|version declaration)/);
  assert.equal(await readFile(join(dir,gradle),'utf8'),sourceText);
 }
 const wrongPackage=await createFixture('wrong-package');
 const wrongGradle=(await readFile(join(wrongPackage,gradle),'utf8')).replace('applicationId "'+id+'"','applicationId "'+normal+'"');
 await writeFile(join(wrongPackage,gradle),wrongGradle);
 const wrongResult=run(wrongPackage);assert.notEqual(wrongResult.status,0);assert.match(wrongResult.stderr,/Unexpected Lab native package/);
 assert.equal(await readFile(join(wrongPackage,gradle),'utf8'),wrongGradle);
 const oldPlugin=await createFixture('old-plugin');
 await writeFile(join(oldPlugin,java,'SwoleCatUpdaterPlugin.java'),'// stale fixture');
 const oldResult=run(oldPlugin);assert.notEqual(oldResult.status,0);assert.match(oldResult.stderr,/Fresh isolated Lab activity required/);
 const foreign=await createFixture('foreign',{legacy:true});
 const foreignResult=run(foreign);assert.notEqual(foreignResult.status,0);assert.match(foreignResult.stderr,/Fresh isolated Android tree required/);
 const dirty=await createFixture('updater',{updater:true});
 const dirtyResult=run(dirty);assert.notEqual(dirtyResult.status,0);assert.match(dirtyResult.stderr,/Fresh isolated Android tree required/);
 for(const [name,env] of [['signing',{SWOLE_CAT_ENABLE_SIGNING:'1'}],['inherited',{SWOLE_CAT_SIGNING_KEY_ALIAS:'fixture-only'}]]){
  const dir=await createFixture(name),result=run(dir,env);
  assert.notEqual(result.status,0);assert.match(result.stderr,/Normal signing forbidden/);
 }
 console.log('CONNECTED_OFFLINE_LAB_NATIVE_CONFIG_REHEARSAL_PASS (synthetic native tree; no Gradle or APK)');
}finally{await rm(root,{recursive:true,force:true})}
