// Disposable unsigned compilation, never a device or release approval.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyCompileGate({approval:a,generation:g,plan:p}){
 if(a?.version!==1||a.approvedForDisposableUnsignedCompile!==true||!/^([a-f0-9]{40})$/.test(a.reviewedGenerationCommit)||!p||p.approvedForDeviceBuild!==false||p.providerOrigin!==null||p.providerPublishableKey!==null||p.googleWebClientId!==null||p.featuresDefaultOff!==true||p.updaterEnabled!==false||p.androidBackupEnabled!==false||g.applicationId!==p.applicationId||g.nativeProjectGenerated!==true||g.gradleCompiled!==false||g.apkBuilt!==false||g.connectedMounted!==false)throw Error('Unsigned compilation gate locked');
 if(a.lockSha256!==g.lockSha256||a.bundleSha256!==g.bundleSha256||a.javaMajor!==21||a.javaVersion!=='21.0.13'||a.javaBuild!==9||a.buildTools!=='35.0.0'||!/^([a-f0-9]{64})$/.test(a.distributionSha256))throw Error('Compilation inputs differ');
 for(const k of ['distributionUrl','wrapperJarSha256','wrapperScriptSha256','rootBuildSha256','appBuildSha256','variablesSha256','androidGradlePlugin','minSdkVersion','compileSdkVersion','targetSdkVersion'])if(a[k]!==g.toolchain?.[k])throw Error('Generated toolchain drift: '+k);
 if(g.toolchain.distributionSha256Sum!==null&&g.toolchain.distributionSha256Sum!==a.distributionSha256)throw Error('Existing distribution checksum differs');
 return true;
}
export async function compileDisposableUnsignedLab({stage,generation,approval,plan,javaHome,androidSdk,assets,env}){
 verifyCompileGate({approval,generation,plan});
 if(!javaHome||!androidSdk||!isAbsolute(javaHome)||!isAbsolute(androidSdk))throw Error('Explicit Java and Android SDK required');
 const android=join(stage,'android'),sdk=join(androidSdk,'build-tools',approval.buildTools);
 const gradleHome=join(stage,'gradle-home');await mkdir(gradleHome);
 const cleanEnv={...env,JAVA_HOME:javaHome,ANDROID_HOME:androidSdk,ANDROID_SDK_ROOT:androidSdk,GRADLE_USER_HOME:gradleHome,PATH:join(javaHome,'bin')+':/usr/bin:/bin'};
 const run=(exe,args,{binary=false,allowFailure=false,timeout=300000}={})=>{
  const r=spawnSync(exe,args,{cwd:android,env:cleanEnv,encoding:binary?null:'utf8',timeout,maxBuffer:32*1024*1024});
  if(r.error||(!allowFailure&&r.status!==0)){
   const output=String(r.stderr||'')+'\n'+String(r.stdout||'');
   const categories=['SDK location not found','Failed to find target','Could not resolve','Could not download','Compilation failed','Unsupported class file major version','invalid source release','Java compiler','Manifest merger failed','SDK license','Checksum verification failed'];
   const category=categories.find(x=>output.includes(x))||'unclassified';
   throw Error('Unsigned compile command failed: '+args[0]+'; status='+r.status+'; '+category);
  }
  return r;
 };
 const java=run(join(javaHome,'bin','java'),['-version']);
 const javaVersion=(String(java.stderr)+String(java.stdout)).match(/version "([^"]+)"/)?.[1];
 const javaOutput=String(java.stderr)+'\n'+String(java.stdout);
 const runtimeBuild=javaOutput.match(/Runtime Environment[^\n]*\(build ([^\s)]+)\)/)?.[1];
 if(javaVersion!==approval.javaVersion||!runtimeBuild||!new RegExp('^'+approval.javaVersion.replaceAll('.','\\.')+'\\+'+approval.javaBuild+'(?:-LTS)?$').test(runtimeBuild)||!javaOutput.includes('Temurin'))throw Error('Unexpected Java runtime version or vendor');
 for(const f of [join(androidSdk,'platforms','android-'+approval.compileSdkVersion,'android.jar'),join(sdk,'aapt2'),join(sdk,'apksigner')])if(!(await lstat(f)).isFile())throw Error('Required SDK component missing');
 const wrapper=join(android,'gradle/wrapper/gradle-wrapper.properties');
 let properties=await readFile(wrapper,'utf8');
 if(!properties.includes('distributionSha256Sum='))properties=properties.trimEnd()+'\ndistributionSha256Sum='+approval.distributionSha256+'\n';
 await writeFile(wrapper,properties);
 console.log('CONNECTED_COMPILE_INPUTS_PASS',JSON.stringify({javaVersion,gradle:approval.distributionUrl,buildTools:approval.buildTools}));
 // No signing arguments, no gradle init scripts, no persistent caches.
 run('/bin/bash',['./gradlew','--no-daemon','--console=plain',':app:assembleRelease'],{timeout:900000});
 const apk=join(android,'app/build/outputs/apk/release/app-release-unsigned.apk');
 if(!(await lstat(apk)).isFile())throw Error('Expected unsigned release APK missing');
 console.log('CONNECTED_UNSIGNED_APK_COMPILED',JSON.stringify({apkBytes:(await lstat(apk)).size,apkSha256:sha(await readFile(apk)),approved:false}));
 const badging=run(join(sdk,'aapt2'),['dump','badging',apk]).stdout;
 const checks={
  package:badging.includes("package: name='"+plan.applicationId+"'"),
  minSdk:badging.includes("sdkVersion:'"+approval.minSdkVersion+"'"),
  targetSdk:badging.includes("targetSdkVersion:'"+approval.targetSdkVersion+"'"),
  label:badging.includes("application-label:'"+plan.appName+"'"),
  noUpdaterPermission:!badging.includes('REQUEST_INSTALL_PACKAGES')
 };
 // Report only constrained fields, never arbitrary aapt2 output.
 const observed={package:badging.match(/^package:\s+name='([a-zA-Z0-9._]{1,200})'/m)?.[1]??null,minSdk:badging.match(/^sdkVersion:\s*'([0-9]{1,3})'/m)?.[1]??null,targetSdk:badging.match(/^targetSdkVersion:\s*'([0-9]{1,3})'/m)?.[1]??null,label:badging.match(/^application-label:\s*'([a-zA-Z0-9 ._-]{1,100})'/m)?.[1]??null};
 console.log('CONNECTED_APK_BADGING_CHECKS',JSON.stringify({checks,observed}));
 if(Object.values(checks).some(v=>!v))throw Error('APK badging isolation failed: '+Object.keys(checks).filter(k=>!checks[k]).join(','));
 const manifest=run(join(sdk,'aapt2'),['dump','xmltree',apk,'--file','AndroidManifest.xml']).stdout;
 if(!/android:allowBackup[^\n]*0x0\s*(?:\n|$)/.test(manifest)||!manifest.includes(plan.applicationId)||!manifest.includes('/callback')||/REQUEST_INSTALL_PACKAGES|SwoleCatUpdateReceiver|com\.jlingenfelter\.swolecat\.testing/.test(manifest))throw Error('Merged APK manifest isolation failed');
 const signature=run(join(sdk,'apksigner'),['verify',apk],{allowFailure:true});
 if(signature.error||signature.status===0||!/no (?:signatures|signers)|missing META-INF\/MANIFEST\.MF|DOES NOT VERIFY/i.test(String(signature.stderr)+String(signature.stdout)))throw Error('APK unsigned verification inconclusive');
 for(const [name,digest] of Object.entries(assets)){
  const bytes=run('/usr/bin/unzip',['-p',apk,'assets/public/'+name],{binary:true}).stdout;
  if(sha(bytes)!==digest)throw Error('Packaged asset mismatch');
 }
 return Object.freeze({apkSha256:sha(await readFile(apk)),apkBytes:(await lstat(apk)).size,applicationId:plan.applicationId,javaVersion,mergedManifestVerified:true,assetHashesVerified:Object.keys(assets).length,signatureVerificationRejected:true,artifactRetained:false,deviceApproved:false});
}
