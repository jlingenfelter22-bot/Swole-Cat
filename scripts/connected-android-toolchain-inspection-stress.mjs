import assert from 'node:assert/strict';
import {inspectAndroidToolchain} from '../dev/connected/android-toolchain-inspection.mjs';
const fixture={wrapper:'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip\n',variables:'ext {\n minSdkVersion = 24\n compileSdkVersion = 36\n targetSdkVersion = 36\n}',buildGradle:"dependencies { classpath 'com.android.tools.build:gradle:8.13.0' }"};
const expected={distributionUrl:'https://services.gradle.org/distributions/gradle-8.14.3-bin.zip',distributionSha256Sum:null,androidGradlePlugin:'8.13.0',minSdkVersion:24,compileSdkVersion:36,targetSdkVersion:36};
assert.deepEqual(inspectAndroidToolchain(fixture),expected);
assert.deepEqual(inspectAndroidToolchain({...fixture,wrapper:fixture.wrapper+'distributionSha256Sum='+'a'.repeat(64)+'\n'}),{...expected,distributionSha256Sum:'a'.repeat(64)});
for(const change of [
 {wrapper:fixture.wrapper.replace('services.gradle.org','unreviewed.invalid')},
 {wrapper:fixture.wrapper+fixture.wrapper},
 {wrapper:fixture.wrapper+'distributionSha256Sum=invalid\n'},
 {variables:fixture.variables.replace('= 36','= rootProject.ext.sdk')},
 {variables:fixture.variables+'\nminSdkVersion = 24'},
 {buildGradle:fixture.buildGradle.replace('8.13.0','8.+')}
])assert.throws(()=>inspectAndroidToolchain({...fixture,...change}));
console.log('CONNECTED_ANDROID_TOOLCHAIN_INSPECTION_PASS (fixture only)');
