// Test the actual compile gate, not a Gradle invocation or device approval.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {verifyCompileGate,compileDisposableUnsignedLab,inspectApkBadging,inspectGradleFailure} from '../dev/connected/offline-android-compile.mjs';
const read=async p=>JSON.parse(await readFile(new URL('../dev/connected/'+p,import.meta.url),'utf8'));
const approval=await read('android-compile-approval.json'),plan=await read('device-lab-plan.json');
const fields=['distributionUrl','wrapperJarSha256','wrapperScriptSha256','rootBuildSha256','appBuildSha256','variablesSha256','androidGradlePlugin','minSdkVersion','compileSdkVersion','targetSdkVersion'];
const generation={applicationId:plan.applicationId,lockSha256:approval.lockSha256,bundleSha256:approval.bundleSha256,nativeProjectGenerated:true,gradleCompiled:false,apkBuilt:false,connectedMounted:false,toolchain:{...Object.fromEntries(fields.map(k=>[k,approval[k]])),distributionSha256Sum:null}};
const evidence={approval,plan,generation};
assert.equal(verifyCompileGate(evidence),true);
for(const field of fields){
 const changed={...generation,toolchain:{...generation.toolchain,[field]:'different'}};
 assert.throws(()=>verifyCompileGate({...evidence,generation:changed}),/toolchain drift/);
}
for(const override of [
 {approval:{...approval,approvedForDisposableUnsignedCompile:false}},
 {approval:{...approval,javaVersion:'21.0.0'}},
 {approval:{...approval,javaBuild:0}},
 {approval:{...approval,distributionSha256:'invalid'}},
 {plan:{...plan,approvedForDeviceBuild:true}},
 {plan:{...plan,providerOrigin:'https://fixture.invalid'}},
 {plan:{...plan,providerPublishableKey:'fixture'}},
 {plan:{...plan,googleWebClientId:'fixture'}},
 {plan:{...plan,featuresDefaultOff:false}},
 {plan:{...plan,updaterEnabled:true}},
 {plan:{...plan,androidBackupEnabled:true}},
 {generation:{...generation,applicationId:'com.jlingenfelter.swolecat.testing'}},
 {generation:{...generation,connectedMounted:true}},
 {generation:{...generation,apkBuilt:true}},
 {generation:{...generation,lockSha256:'changed'}},
 {generation:{...generation,bundleSha256:'changed'}},
 {generation:{...generation,toolchain:{...generation.toolchain,distributionSha256Sum:'changed'}}}
])assert.throws(()=>verifyCompileGate({...evidence,...override}));
await assert.rejects(()=>compileDisposableUnsignedLab({...evidence,javaHome:null,androidSdk:null}),/Explicit Java and Android SDK required/);
await assert.rejects(()=>compileDisposableUnsignedLab({...evidence,plan:{...plan,approvedForDeviceBuild:true}}),/gate locked/);
console.log('CONNECTED_UNSIGNED_COMPILE_GATE_PASS (synthetic evidence only)');

// Actual AAPT2 field names, including legacy SDK output.
const modern=["package: name='"+plan.applicationId+"' versionCode='149'","minSdkVersion:'24'","targetSdkVersion:'36'","application-label:'"+plan.appName+"'"].join('\n');
const legacy=modern.replace('minSdkVersion:','sdkVersion:');
for(const text of [modern,legacy])assert(Object.values(inspectApkBadging(text,plan,approval).checks).every(Boolean));
for(const text of [
 modern.replace("minSdkVersion:'24'","minSdkVersion:'23'"),
 modern.replace("minSdkVersion:'24'",''),
 modern+"\nsdkVersion:'24'",
 modern+"\nminSdkVersion:'25'",
 modern.replace("minSdkVersion:'24'","minSdkVersion:'24' junk"),
 modern.replace("minSdkVersion:'24'","minSdkVersion:'240'"),
 modern.replace(plan.applicationId,'com.jlingenfelter.swolecat.testing'),
 modern.replace(plan.appName,'Swole Cat Testing'),
 modern+"\nuses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'"
])assert(Object.values(inspectApkBadging(text,plan,approval).checks).some(v=>!v));
console.log('CONNECTED_APK_BADGING_PARSER_PASS (fixture only)');

const prefix="Could not resolve com.android.tools.build:gradle:8.13.0.\nCould not GET 'https://dl.google.com/dl/android/maven2/example.pom'. ";
for(const suffix of ['Received status code 503 from server','Received status code 429 from server','Read timed out','Connection reset'])assert.equal(inspectGradleFailure(prefix+suffix).transient,true);
for(const suffix of ['Received status code 403 from server','Received status code 404 from server','Could not find com.example:fixture:1.0.','PKIX certificate error; Read timed out','Checksum verification failed; Received status code 503 from server','No matching variant','unknown failure'])assert.equal(inspectGradleFailure(prefix+suffix).transient,false);
const safe=inspectGradleFailure(prefix+'Received status code 503 from server\nhttps://secret.invalid/path?token=fixture-secret');
assert.deepEqual(safe.http,[503]);
assert.deepEqual(safe.hosts,['dl.google.com']);
assert.deepEqual(safe.coordinates,['com.android.tools.build:gradle:8.13.0']);
assert(!JSON.stringify(safe).includes('fixture-secret'));
console.log('CONNECTED_GRADLE_FAILURE_CLASSIFICATION_PASS (fixture only)');
