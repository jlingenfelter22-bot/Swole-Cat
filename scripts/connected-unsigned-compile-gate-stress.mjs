// Test the actual compile gate, not a Gradle invocation or device approval.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {verifyCompileGate,compileDisposableUnsignedLab,inspectApkBadging,inspectGradleFailure,gradleRetryDelay,inspectMergedManifest} from '../dev/connected/offline-android-compile.mjs';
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
const limited=inspectGradleFailure(prefix+'Received status code 429 from server');
assert.equal(gradleRetryDelay(limited,1),60000);
assert.equal(gradleRetryDelay(limited,2),null);
assert.equal(gradleRetryDelay(inspectGradleFailure(prefix+'Read timed out'),1),15000);
const mixed=inspectGradleFailure(prefix+'Received status code 429 from server; checksum verification failed; PKIX certificate error');
assert.deepEqual(mixed.trustMarkers,['checksum','certificate']);
assert.equal(mixed.transient,false);
assert.equal(gradleRetryDelay(mixed,1),null);
assert.equal(gradleRetryDelay(inspectGradleFailure(prefix+'Received status code 403 from server'),1),null);
assert.equal(gradleRetryDelay(inspectGradleFailure(prefix+'Received status code 429 from server; Could not find com.example:fixture:1.0.'),1),null);
assert.equal(gradleRetryDelay(null,1),null);
console.log('CONNECTED_GRADLE_RETRY_POLICY_PASS (fixture only)');


const ns='http://schemas.android.com/apk/res/android:';
const xmlTree=[
 '  E: manifest (line=2)',
 '    A: package="'+plan.applicationId+'"',
 '    E: application (line=8)',
 '      A: '+ns+'allowBackup(0x01010280)=false',
 '      E: activity (line=12)',
 '        A: '+ns+'name(0x01010003)="'+plan.applicationId+'.MainActivity"',
 '        E: intent-filter (line=15)',
 '          E: data (line=18)',
 '            A: '+ns+'scheme(0x01010027)="'+plan.applicationId+'"',
 '            A: '+ns+'host(0x01010028)="auth"',
 '            A: '+ns+'pathPrefix(0x0101002b)="/callback"'
].join('\n');
const legacyTree=xmlTree.replaceAll(ns,'android:').replace('=false','=(type 0x12)0x0');
for(const fixture of [xmlTree,legacyTree,xmlTree.replace('="/callback"','="/callback" (Raw: "/callback")')])assert(Object.values(inspectMergedManifest(fixture,plan).checks).every(Boolean));
for(const fixture of [
 xmlTree.replace('=false','=true'),
 xmlTree.replace('=false','=(type 0x12)0xffffffff'),
 xmlTree.replace('=false','=(type 0x10)0x0'),
 xmlTree.replace('=false','="false"'),
 xmlTree.replace('=false','=false trailing'),
 xmlTree.replace('      A: '+ns+'allowBackup(0x01010280)=false\n',''),
 xmlTree.replace('      A: '+ns+'allowBackup(0x01010280)=false','      A: '+ns+'allowBackup(0x01010280)=false\n      A: android:allowBackup(0x01010280)=true'),
 xmlTree.replace(ns+'allowBackup','custom:allowBackup'),
 xmlTree.replace('="/callback"','="/elsewhere"'),
 xmlTree.replace('="auth"','="wrong"'),
 xmlTree.replace('scheme(0x01010027)="'+plan.applicationId+'"','scheme(0x01010027)="com.fixture.other"'),
 xmlTree.replace('            A: '+ns+'host','          E: data (line=19)\n            A: '+ns+'host'),
 xmlTree.replace('      A: '+ns+'allowBackup(0x01010280)=false\n','').replace('        A: '+ns+'name','        A: '+ns+'allowBackup(0x01010280)=false\n        A: '+ns+'name'),
 xmlTree+'\n    E: uses-permission (line=30)\n      A: '+ns+'name="android.permission.REQUEST_INSTALL_PACKAGES"',
 xmlTree.replace('A: package="'+plan.applicationId+'"','A: package="com.fixture.other"')
])assert(Object.values(inspectMergedManifest(fixture,plan).checks).some(v=>!v));
console.log('CONNECTED_MERGED_MANIFEST_PARSER_PASS (fixture only)');

const {verifySigningGate}=await import('../dev/connected/offline-android-signing.mjs');
const signApproval=await read('android-signing-rehearsal-approval.json');
const signGeneration={...generation,verifiedAssets:signApproval.verifiedAssets};
const signCompilation={applicationId:plan.applicationId,apkSha256:signApproval.unsignedApkSha256,apkBytes:signApproval.unsignedApkBytes,deviceApproved:false,artifactRetained:false,mergedManifestVerified:true,signatureVerificationRejected:true,assetHashesVerified:signApproval.verifiedAssets};
const signEvidence={approval:signApproval,plan,generation:signGeneration,compilation:signCompilation};
assert.equal(verifySigningGate(signEvidence),true);
for(const override of [
 {approval:{...signApproval,approvedForDisposableSigningRehearsal:false}},
 {approval:{...signApproval,signingMode:'persistent'}},
 {approval:{...signApproval,deviceApproved:true}},
 {plan:{...plan,approvedForDeviceBuild:true}},
 {plan:{...plan,providerOrigin:'https://fixture.invalid'}},
 {generation:{...signGeneration,connectedMounted:true}},
 {generation:{...signGeneration,lockSha256:'changed'}},
 {compilation:{...signCompilation,apkSha256:'changed'}},
 {compilation:{...signCompilation,apkBytes:1}},
 {compilation:{...signCompilation,assetHashesVerified:0}},
 {compilation:{...signCompilation,mergedManifestVerified:false}},
 {compilation:{...signCompilation,signatureVerificationRejected:false}},
 {compilation:{...signCompilation,artifactRetained:true}}
])assert.throws(()=>verifySigningGate({...signEvidence,...override}));
console.log('CONNECTED_DISPOSABLE_SIGNING_GATE_PASS (fixture only)');
