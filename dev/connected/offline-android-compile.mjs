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
// AAPT2 changed the minimum SDK field name. Both exact labels are valid,
// but absence, malformed values, duplicates, or conflicting aliases fail.
export function inspectApkBadging(badging,plan,approval){
 const fields=badging.split(/\r?\n/);
 const read=(prefix,pattern)=>{
  const lines=fields.filter(line=>prefix.test(line));
  if(lines.length!==1)return null;
  return lines[0].match(pattern)?.[1]??null;
 };
 const observed={
  package:read(/^package:/,/^package:\s+name='([a-zA-Z0-9._]{1,200})'(?:\s|$)/),
  minSdk:read(/^(?:minSdkVersion|sdkVersion):/,/^(?:minSdkVersion|sdkVersion):\s*'([0-9]{1,3})'\s*$/),
  targetSdk:read(/^targetSdkVersion:/,/^targetSdkVersion:\s*'([0-9]{1,3})'\s*$/),
  label:read(/^application-label:/,/^application-label:\s*'([a-zA-Z0-9 ._-]{1,100})'\s*$/)
 };
 const checks={package:observed.package===plan.applicationId,minSdk:observed.minSdk===String(approval.minSdkVersion),targetSdk:observed.targetSdk===String(approval.targetSdkVersion),label:observed.label===plan.appName,noUpdaterPermission:!badging.includes('REQUEST_INSTALL_PACKAGES')};
 return {checks,observed};
}
// Keep diagnostics bounded and omit raw URLs, credentials and arbitrary logs.
// Only retry an explicitly transient transport failure, never a trust or
// dependency identity failure. The same isolated cache and inputs are reused.
export function inspectGradleFailure(output){
 const text=String(output);
 const http=[...new Set([...text.matchAll(/(?:status code|HTTP(?: error)?)[: ]+([45]\d{2})\b/gi)].map(m=>Number(m[1])))].sort();
 const hosts=[...new Set([...text.matchAll(/https?:\/\/([a-zA-Z0-9.-]+)(?=[:/ \r\n'"<>]|$)/g)].map(m=>m[1]).filter(h=>['dl.google.com','maven.google.com','repo.maven.apache.org','repo1.maven.org','plugins.gradle.org','services.gradle.org','downloads.gradle.org','github.com','release-assets.githubusercontent.com'].includes(h)))].sort();
 const coordinates=[...new Set([...text.matchAll(/Could not (?:resolve|find) ((?:[A-Za-z0-9_-]+\.)+[A-Za-z0-9_-]+:[A-Za-z0-9_.-]+:[0-9][A-Za-z0-9_.+-]{0,60})(?=[\s.]|$)/g)].map(m=>m[1].replace(/\.$/,'')))].slice(0,8);
 const flags={resolution:/Could not (?:resolve|find|download|get resource)/i.test(text),timeout:/Read timed out|Connect timed out|Connection timed out|SocketTimeoutException/i.test(text),connection:/Connection reset|Connection refused|Temporary failure in name resolution/i.test(text),trust:/checksum|certificate|PKIX|SSLHandshake|dependency verification|signature verification|authentication|authorization|unauthorized|forbidden/i.test(text),missing:/Could not find |No matching variant|Could not select/i.test(text)};
 const transient=flags.resolution&&!flags.trust&&!flags.missing&&!http.some(n=>n!==408&&n!==429&&n<500)&&(flags.timeout||flags.connection||http.some(n=>n===408||n===429||n>=500));
 const trustMarkers=[['checksum',/checksum/i],['certificate',/certificate|PKIX|SSLHandshake/i],['dependency-verification',/dependency verification/i],['signature-verification',/signature verification/i],['authorization',/authentication|authorization|unauthorized|forbidden/i]].filter(([,pattern])=>pattern.test(text)).map(([label])=>label);
 return {http,hosts,coordinates,flags,transient,trustMarkers};
}
// Rate-limit mitigation does not relax the existing failure classifier.
export function gradleRetryDelay(diagnostic,attempt){
 if(attempt!==1||diagnostic?.transient!==true||diagnostic.flags?.trust!==false||diagnostic.flags?.missing!==false)return null;
 return diagnostic.http.includes(429)?60000:15000;
}
// Inspect compiled AAPT2 xmltree attributes within their owning elements.
// Modern dumps use full namespace URIs and boolean literals; legacy dumps
// use the android prefix and typed hexadecimal booleans.
export function inspectMergedManifest(tree,plan){
 const nodes=[],stack=[];
 for(const line of tree.split(/\r?\n/)){
  const element=line.match(/^([ \t]*)E: ([A-Za-z][A-Za-z0-9_-]*)(?:\s|$)/);
  if(element){
   const depth=element[1].length;
   while(stack.length&&stack.at(-1).depth>=depth)stack.pop();
   const node={name:element[2],depth,parent:stack.at(-1)??null,attrs:[]};
   nodes.push(node);stack.push(node);continue;
  }
  const attr=line.match(/^([ \t]*)A:\s+(.+?)=(.*)$/);
  if(attr&&stack.length&&attr[1].length>stack.at(-1).depth)stack.at(-1).attrs.push({name:attr[2].trim(),value:attr[3].trim()});
 }
 const androidAttr=(n,key)=>n.attrs.filter(a=>new RegExp('^(?:android:|http://schemas\\.android\\.com/apk/res/android:)'+key+'(?:\\(0x[0-9a-fA-F]{8}\\))?$').test(a.name));
 const literal=(a,expected)=>{
  if(a.length!==1)return false;
  const value=a[0].value;
  return value===expected||value==='"'+expected+'"'||value==='"'+expected+'" (Raw: "'+expected+'")';
 };
 const manifests=nodes.filter(n=>n.name==='manifest'&&!n.parent);
 const root=manifests.length===1?manifests[0]:null;
 const apps=nodes.filter(n=>n.name==='application'&&n.parent===root);
 const app=root&&apps.length===1?apps[0]:null;
 const backups=app?androidAttr(app,'allowBackup'):[];
 const backupDisabled=backups.length===1&&/^(?:false|\(type 0x12\)0x0{1,8})$/.test(backups[0].value);
 const activities=app?nodes.filter(n=>n.name==='activity'&&n.parent===app&&(literal(androidAttr(n,'name'),'.MainActivity')||literal(androidAttr(n,'name'),plan.applicationId+'.MainActivity'))):[];
 const filters=activities.length===1?nodes.filter(n=>n.name==='intent-filter'&&n.parent===activities[0]):[];
 const data=nodes.filter(n=>n.name==='data'&&filters.includes(n.parent));
 const callbacks=data.filter(n=>literal(androidAttr(n,'scheme'),plan.applicationId)&&literal(androidAttr(n,'host'),'auth')&&literal(androidAttr(n,'pathPrefix'),'/callback'));
 const checks={package:!!root&&literal(root.attrs.filter(a=>a.name==='package'),plan.applicationId),backupDisabled,callback:callbacks.length===1,legacyExcluded:!/REQUEST_INSTALL_PACKAGES|SwoleCatUpdateReceiver|com\.jlingenfelter\.swolecat\.testing/.test(tree)};
 return {checks,observed:{applicationCount:apps.length,backupCount:backups.length,backupFormat:backups.length!==1?'missing-or-duplicate':backupDisabled?'explicit-false':/^(?:true|\(type 0x12\)0x[fF]{8})$/.test(backups[0].value)?'explicit-true':'unrecognized',mainActivityCount:activities.length,callbackCount:callbacks.length,elementCount:nodes.length}};
}
export async function compileDisposableUnsignedLab({stage,generation,approval,plan,javaHome,androidSdk,assets,env,signingApproval=null,collectMaven=false,verificationMetadata=null}){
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
 const strictMaven=verificationMetadata!==null;
 if(strictMaven){
  if(!collectMaven||!isAbsolute(verificationMetadata)||!(await lstat(verificationMetadata)).isFile())throw Error('Strict Maven verification inputs missing');
  const metadata=await readFile(verificationMetadata);
  if(sha(metadata)!=='14a73df5ef2b6808a64efc33abe3f7c5f17d0bd39e12ce4c9f5db28db41dca8d')throw Error('Reviewed Gradle verification metadata differs');
  await writeFile(join(android,'gradle/verification-metadata.xml'),metadata,{flag:'wx'});
  console.log('CONNECTED_MAVEN_STRICT_METADATA_PASS',JSON.stringify({sha256:sha(metadata)}));
 }
 const gradleArgs=['./gradlew','--no-daemon','--console=plain','--max-workers=2','--no-parallel',...(strictMaven?['--dependency-verification=strict']:[]),':app:assembleRelease'];
 for(let attempt=1;attempt<=2;attempt++){
  const result=run('/bin/bash',gradleArgs,{timeout:600000,allowFailure:true});
  if(result.status===0){console.log('CONNECTED_GRADLE_COMPILE_PASS',JSON.stringify({attempt}));break;}
  const diagnostic=inspectGradleFailure(String(result.stderr||'')+'\n'+String(result.stdout||''));
  console.log('CONNECTED_GRADLE_RESOLUTION_DIAGNOSTIC',JSON.stringify({attempt,status:result.status,...diagnostic}));
  const delayMs=gradleRetryDelay(diagnostic,attempt);
  if(delayMs===null)throw Error('Gradle compilation failed; no further retry');
  console.log('CONNECTED_GRADLE_RETRY_BACKOFF',JSON.stringify({attempt,delayMs}));
  await new Promise(resolve=>setTimeout(resolve,delayMs));
 }
 const apk=join(android,'app/build/outputs/apk/release/app-release-unsigned.apk');
 if(!(await lstat(apk)).isFile())throw Error('Expected unsigned release APK missing');
 console.log('CONNECTED_UNSIGNED_APK_COMPILED',JSON.stringify({apkBytes:(await lstat(apk)).size,apkSha256:sha(await readFile(apk)),approved:false}));
 const badging=run(join(sdk,'aapt2'),['dump','badging',apk]).stdout;
 const {checks,observed}=inspectApkBadging(badging,plan,approval);
 console.log('CONNECTED_APK_BADGING_CHECKS',JSON.stringify({checks,observed}));
 if(Object.values(checks).some(v=>!v))throw Error('APK badging isolation failed: '+Object.keys(checks).filter(k=>!checks[k]).join(','));
 const manifest=run(join(sdk,'aapt2'),['dump','xmltree',apk,'--file','AndroidManifest.xml']).stdout;
 const merged=inspectMergedManifest(manifest,plan);
 console.log('CONNECTED_APK_MANIFEST_CHECKS',JSON.stringify(merged));
 if(Object.values(merged.checks).some(v=>!v))throw Error('Merged APK manifest isolation failed: '+Object.keys(merged.checks).filter(k=>!merged.checks[k]).join(','));
 const signature=run(join(sdk,'apksigner'),['verify',apk],{allowFailure:true});
 if(signature.error||signature.status===0||!/no (?:signatures|signers)|missing META-INF\/MANIFEST\.MF|DOES NOT VERIFY/i.test(String(signature.stderr)+String(signature.stdout)))throw Error('APK unsigned verification inconclusive');
 for(const [name,digest] of Object.entries(assets)){
  const bytes=run('/usr/bin/unzip',['-p',apk,'assets/public/'+name],{binary:true}).stdout;
  if(sha(bytes)!==digest)throw Error('Packaged asset mismatch');
 }
 const compilation=Object.freeze({apkSha256:sha(await readFile(apk)),apkBytes:(await lstat(apk)).size,applicationId:plan.applicationId,javaVersion,mergedManifestVerified:true,assetHashesVerified:Object.keys(assets).length,signatureVerificationRejected:true,artifactRetained:false,deviceApproved:false});
 console.log('CONNECTED_UNSIGNED_APK_INSPECTION_PASS',JSON.stringify(compilation));
 const maven=collectMaven?await (await import('./android-maven-inventory.mjs')).inventoryMavenCache(join(gradleHome,'caches/modules-2/files-2.1')):null;
 if(maven)console.log('CONNECTED_MAVEN_INVENTORY_CANDIDATE',JSON.stringify({artifactCount:maven.artifactCount,inventorySha256:maven.inventorySha256,independentlyVerified:false}));
 if(strictMaven){
  if(maven?.inventorySha256!=='08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078'||compilation.apkSha256!=='51e8a3c7e9ce27ce5bd2ed2dfc458a39f5d999dd486b605cf61057f22efac743')throw Error('Strict rehearsal output differs from reviewed build');
  console.log('CONNECTED_MAVEN_STRICT_BUILD_PASS',JSON.stringify({inventorySha256:maven.inventorySha256,apkSha256:compilation.apkSha256,artifactRetained:false,deviceApproved:false}));
 }
 const result=maven?{...compilation,maven,...(strictMaven?{strictMavenVerified:true}: {})}:compilation;
 if(signingApproval===null)return result;
 const {rehearseDisposableSigning}=await import('./offline-android-signing.mjs');
 const signing=await rehearseDisposableSigning({approval:signingApproval,plan,generation,compilation,stage,apk,javaHome,sdk,env:cleanEnv,verifySignedContent:async signed=>{
  const badging=inspectApkBadging(run(join(sdk,'aapt2'),['dump','badging',signed]).stdout,plan,approval);
  const manifest=inspectMergedManifest(run(join(sdk,'aapt2'),['dump','xmltree',signed,'--file','AndroidManifest.xml']).stdout,plan);
  if([...Object.values(badging.checks),...Object.values(manifest.checks)].some(v=>!v))throw Error('Signed APK isolation verification failed');
  for(const [name,digest] of Object.entries(assets))if(sha(run('/usr/bin/unzip',['-p',signed,'assets/public/'+name],{binary:true}).stdout)!==digest)throw Error('Signed APK asset mismatch');
 }});
 return Object.freeze({...result,signing});
}
