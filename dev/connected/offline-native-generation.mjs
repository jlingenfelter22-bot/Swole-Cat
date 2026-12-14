// Actual Capacitor generation rehearsal, only after reviewed lock evidence.
// Default is generation only. Explicit compile mode requires separate approval; never sign or retain APK.
import {readFile,writeFile,readdir,lstat,mkdir,rm} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import {inspectNativeLock} from './native-lock-inspection.mjs';
import {createMinimalNativePackage} from './minimal-native-package.mjs';
import {withOfflineLabWeb} from './offline-lab-web-rehearsal.mjs';
import {inspectAndroidToolchain} from './android-toolchain-inspection.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const digest=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(x);
const keys=['version','reviewedCandidateCommit','packageSha256','lockSha256','auditSha256','approvedForOfflineGeneration'];
export function verifyNativeGenerationEvidence({approval,plan,originalPackage,packageBytes,lockBytes,auditBytes,report}){
 if(!approval||Object.keys(approval).length!==keys.length||keys.some(k=>!Object.hasOwn(approval,k))||approval.version!==1||approval.approvedForOfflineGeneration!==true||!hex(approval.reviewedCandidateCommit,40)||!['packageSha256','lockSha256','auditSha256'].every(k=>hex(approval[k],64)))throw Error('Native generation approval locked');
 if(plan?.approvedForDeviceBuild!==false||plan.providerOrigin!==null||plan.providerPublishableKey!==null||plan.googleWebClientId!==null||plan.featuresDefaultOff!==true||plan.updaterEnabled!==false||plan.androidBackupEnabled!==false)throw Error('Offline generation plan not locked');
 for(const [key,bytes] of [['packageSha256',packageBytes],['lockSha256',lockBytes],['auditSha256',auditBytes]])if(digest(bytes)!==approval[key])throw Error('Reviewed dependency bytes differ');
 const pkg=JSON.parse(packageBytes),lock=JSON.parse(lockBytes),audit=JSON.parse(auditBytes);
 if(!isDeepStrictEqual(pkg,createMinimalNativePackage(originalPackage)))throw Error('Native package differs from reviewed minimal input');
 const stats=inspectNativeLock(pkg,lock);
 if(stats.packagesWithInstallScripts!==0||stats.legacyIntegrity!==0)throw Error('Unexpected native install script or legacy integrity');
 const tar=Object.entries(lock.packages).filter(([n])=>n==='node_modules/tar'||n.endsWith('/node_modules/tar'));
 if(!tar.length||tar.some(([,v])=>v.version!=='8.0.2'))throw Error('Unexpected tar security candidate version');
 if(!report||report.sourceCommit!==approval.reviewedCandidateCommit||report.packageSha256!==approval.packageSha256||report.lockSha256!==approval.lockSha256||report.installed!==false||report.artifactApproved!==false||Object.entries(stats).some(([k,v])=>report[k]!==v))throw Error('Candidate report mismatch');
 const v=audit.metadata?.vulnerabilities;
 if(audit.error||!v||v.high!==0||v.critical!==0)throw Error('Native dependency audit not cleared');
 return Object.freeze({lockSha256:approval.lockSha256,...stats});
}
async function regularTree(dir,base=dir){
 const out={};
 for(const name of (await readdir(dir)).sort()){
  const path=join(dir,name),st=await lstat(path);
  if(st.isSymbolicLink())throw Error('Unexpected symlink in generated assets');
  if(st.isDirectory())Object.assign(out,await regularTree(path,base));
  else if(st.isFile())out[path.slice(base.length+1).replaceAll('\\','/')]=digest(await readFile(path));
  else throw Error('Unexpected generated asset');
 }
 return out;
}
export async function rehearseNativeGeneration(evidenceDir,{compile=false,sign=false,javaHome,androidSdk,collectMaven=false,verificationMetadata=null,retainLabArtifact=null}={}){
 const read=p=>readFile(join(root,p));
 const approval=JSON.parse(await read('dev/connected/native-generation-approval.json'));
 const retentionApproval=retainLabArtifact===null?null:JSON.parse(await read('dev/connected/retained-lab-approval.json'));
 if(retainLabArtifact!==null&&(retentionApproval.approvedForArtifactRetention!==true||!compile||!sign||!collectMaven||verificationMetadata===null||typeof retainLabArtifact.outputParent!=='string'||!retainLabArtifact.reviewedRun))throw Error('Retained Lab build locked');
 if(approval.approvedForOfflineGeneration!==true)throw Error('Native generation approval locked');
 const plan=JSON.parse(await read('dev/connected/device-lab-plan.json')),originalPackage=JSON.parse(await read('package.json'));
 const packageBytes=await readFile(join(evidenceDir,'package.json')),lockBytes=await readFile(join(evidenceDir,'package-lock.json')),auditBytes=await readFile(join(evidenceDir,'audit.json')),report=JSON.parse(await readFile(join(evidenceDir,'report.json')));
 const verified=verifyNativeGenerationEvidence({approval,plan,originalPackage,packageBytes,lockBytes,auditBytes,report});
 let pending=null;
 try{
 const result=await withOfflineLabWeb(async({stage,report:web})=>{
  const path=p=>join(stage,p),text=p=>readFile(path(p),'utf8');
  await writeFile(path('package.json'),packageBytes);
  await writeFile(path('package-lock.json'),lockBytes,{flag:'wx'});
  await mkdir(path('home'));await mkdir(path('npm-cache'));
  await writeFile(path('user.npmrc'),'');await writeFile(path('global.npmrc'),'');
  // POSIX isolated CI only. No ambient credentials, npm config or signing.
  if(process.platform!=='linux')throw Error('Native generation rehearsal requires Linux CI');
  const env={PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:path('home'),CI:'true',npm_config_cache:path('npm-cache'),npm_config_userconfig:path('user.npmrc'),npm_config_globalconfig:path('global.npmrc'),npm_config_registry:'https://registry.npmjs.org',npm_config_ignore_scripts:'true'};
  // Report fixed configurator error categories, never arbitrary subprocess
  // output or source text. This preserves fail-closed behavior and avoids
  // printing inherited settings, credentials or generated source.
  const knownErrors=[
   'Unexpected Lab native package','Unexpected Lab native version declaration','Fresh unsigned Lab Gradle project required',
   'Fresh isolated Android tree required','Missing Lab activity',
   'Fresh isolated Lab activity required','Normal signing forbidden in offline Lab rehearsal',
   'Could not find versionCode in android/app/build.gradle',
   'Could not find versionName in android/app/build.gradle',
   'package.json is missing version','package.json swoleCat.androidVersionCode must be a positive integer',
   'Could not find MainActivity closing tag in AndroidManifest.xml',
   'Could not find generated MainActivity.java',
   'Could not determine Android package from MainActivity.java',
   'Could not safely register SwoleCatSecureStoragePlugin in MainActivity'
  ];
  const run=(command,args,label)=>{
   const result=spawnSync(command,args,{cwd:stage,env,encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024});
   if(result.error||result.status!==0){
    const diagnostic=String(result.stderr||'');
    const known=knownErrors.find(e=>diagnostic.includes('Error: '+e));
    const type=diagnostic.match(/(?:^|\\n)(SyntaxError|ReferenceError|TypeError|RangeError|Error):/);
    const fsCode=diagnostic.match(/code: '(ENOENT|EACCES|ENOTDIR|EISDIR)'/);
    const detail=known||type?.[1]||fsCode?.[1]||'unclassified';
    throw Error('Native rehearsal subprocess failed: '+label+'; status='+String(result.status)+'; diagnostic='+detail);
   }
   console.log('CONNECTED_NATIVE_STEP_PASS',label);
  };
  run('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],'locked npm install');
  if(digest(await readFile(path('package-lock.json')))!==verified.lockSha256)throw Error('Installed lock changed');
  const cli=JSON.parse(await text('node_modules/@capacitor/cli/package.json'));
  if(cli.version!=='8.7.1'||cli.bin?.cap!=='./bin/capacitor'&&cli.bin?.cap!=='bin/capacitor')throw Error('Unexpected installed Capacitor CLI');
  const entry=path('node_modules/@capacitor/cli/bin/capacitor');
  const assets=await regularTree(path('www'));
  run(process.execPath,[entry,'add','android'],'Capacitor Android add');
  run(process.execPath,[entry,'sync','android'],'Capacitor Android sync');
  // Inspect only structural flags of the real generated template. Do
  // not infer a package identifier from a partial text match.
  const beforeGradle=await text('android/app/build.gradle');
  const fields=Object.fromEntries(['namespace','applicationId','versionCode','versionName'].map(key=>{
   const lines=beforeGradle.split(/\r?\n/).filter(line=>new RegExp('^\\s*'+key+'\\b').test(line));
   return [key,{count:lines.length,assignment:lines.some(line=>line.includes('='))}];
  }));
  const tokens=Object.fromEntries(['namespace','applicationId','versionCode','versionName'].map(key=>{
   const matches=[...beforeGradle.matchAll(new RegExp('\\b'+key+'\\b','g'))];
   return [key,matches.map(m=>{
    const after=beforeGradle.slice(m.index+key.length).trimStart();
    return {literal: /^["'0-9]/.test(after),assignment:after.startsWith('='),method:after.startsWith('('),labLiteral:after.slice(0,100).includes(plan.applicationId)};
   })];
  }));
  console.log('CONNECTED_NATIVE_TEMPLATE_TOKENS',JSON.stringify({length:beforeGradle.length,lines:beforeGradle.split(/\r?\n/).length,tokens}));
  const beforeManifest=await text('android/app/src/main/AndroidManifest.xml');
  console.log('CONNECTED_NATIVE_TEMPLATE_SHAPE',JSON.stringify({fields,signingConfigs:beforeGradle.includes('signingConfigs'),applicationIdSuffix:beforeGradle.includes('applicationIdSuffix'),activityClosingTag:beforeManifest.includes('</activity>'),legacyUpdaterPermission:beforeManifest.includes('REQUEST_INSTALL_PACKAGES')}));
  run(process.execPath,['scripts/configure-android.mjs'],'Lab Android configuration');
  const app='android/app',id=plan.applicationId;
  const gradle=await text(app+'/build.gradle'),manifest=await text(app+'/src/main/AndroidManifest.xml'),strings=await text(app+'/src/main/res/values/strings.xml');
  const java=app+'/src/main/java/'+id.replaceAll('.','/');
  const activity=await text(java+'/MainActivity.java'),secure=await text(java+'/SwoleCatSecureStoragePlugin.java');
  if(!gradle.includes('applicationId "'+id+'"')||!gradle.includes('namespace "'+id+'"')||gradle.includes('signingConfigs')||!manifest.includes('android:allowBackup="false"')||!manifest.includes('android:scheme="'+id+'"')||!manifest.includes('android:host="auth"')||!manifest.includes('android:pathPrefix="/callback"')||/REQUEST_INSTALL_PACKAGES|SwoleCatUpdateReceiver|com\.jlingenfelter\.swolecat\.testing/.test(manifest)||!strings.includes(plan.appName)||!activity.includes('registerPlugin(SwoleCatSecureStoragePlugin.class);')||!secure.includes('AndroidKeyStore'))throw Error('Generated native project isolation check failed');
  const javaFiles=await regularTree(path(app+'/src/main/java'));
  if(Object.keys(javaFiles).some(n=>/SwoleCatUpdate/.test(n)))throw Error('Unexpected native updater');
  const copied=await regularTree(path(app+'/src/main/assets/public'));
  for(const [name,hash] of Object.entries(assets))if(copied[name]!==hash)throw Error('Native web asset digest mismatch');
  if(!isDeepStrictEqual(await regularTree(path('www')),assets))throw Error('Web inputs changed during native generation');
  // Record the actual generated Gradle/JDK/SDK requirements before any
  // compilation is authorized. Read files only; do not launch the wrapper.
  const wrapper=await text('android/gradle/wrapper/gradle-wrapper.properties');
  const variables=await text('android/variables.gradle'),buildGradle=await text('android/build.gradle');
  const requirements=inspectAndroidToolchain({wrapper,variables,buildGradle});
  const toolchain=Object.freeze({...requirements,wrapperJarSha256:digest(await readFile(path('android/gradle/wrapper/gradle-wrapper.jar'))),wrapperScriptSha256:digest(await readFile(path('android/gradlew'))),rootBuildSha256:digest(buildGradle),appBuildSha256:digest(gradle),variablesSha256:digest(variables),compileAuthorized:false});
  const nativeConfig=JSON.parse(await text(app+'/src/main/assets/capacitor.config.json'));
  if(nativeConfig.appId!==id||nativeConfig.server?.url||nativeConfig.server?.hostname!=='localhost'||nativeConfig.server?.androidScheme!=='https')throw Error('Native packaged config mismatch');
  const generation={applicationId:id,lockSha256:verified.lockSha256,bundleSha256:web.bundleSha256,verifiedAssets:Object.keys(assets).length,capacitorVersion:cli.version,toolchain,nativeProjectGenerated:true,gradleCompiled:false,apkBuilt:false,artifactRetained:false,connectedMounted:false};
  if(sign&&!compile)throw Error('Signing requires compile mode');
  if(verificationMetadata!==null&&(!compile||!collectMaven))throw Error('Strict Maven rehearsal requires compile and inventory');
 if(!compile)return Object.freeze(generation);
  const {compileDisposableUnsignedLab}=await import('./offline-android-compile.mjs');
  const compileApproval=JSON.parse(await read('dev/connected/android-compile-approval.json'));
  const signingApproval=sign?JSON.parse(await read('dev/connected/android-signing-rehearsal-approval.json')):null;
 const compilation=await compileDisposableUnsignedLab({stage,generation,approval:compileApproval,plan,javaHome,androidSdk,assets,env,signingApproval,collectMaven,verificationMetadata});
  const report=Object.freeze({...generation,gradleCompiled:true,apkBuilt:true,compilation});
  if(retainLabArtifact!==null){
   const {exportVerifiedLabArtifact}=await import('./retained-lab-export.mjs');
   pending=await exportVerifiedLabArtifact({stage,outputParent:retainLabArtifact.outputParent,approval:retentionApproval,plan,reviewedRun:retainLabArtifact.reviewedRun,report,buildIdentity:retainLabArtifact.buildIdentity});
  }
  return report;
 });
 if(pending===null)return result;
 const {finalizeVerifiedLabArtifact}=await import('./retained-lab-export.mjs');
 const retained=await finalizeVerifiedLabArtifact(pending);
 return Object.freeze({...result,artifactRetained:true,retention:retained.metadata});
 }catch(error){
  if(pending!==null)await rm(pending.output,{recursive:true,force:true});
  throw error;
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const evidenceDir=process.argv[2];
 if(!evidenceDir)throw Error('Expected reviewed evidence directory');
 const mode=process.argv[3];
 if(mode!==undefined&&mode!=='--compile-unsigned'&&mode!=='--rehearse-signing'&&mode!=='--rehearse-strict-maven'&&mode!=='--rehearse-strict-signing')throw Error('Unexpected native mode');
 const inventoryPath=process.argv[4];
 const verificationPath=process.argv[5];
 if((mode==='--rehearse-strict-maven'||mode==='--rehearse-strict-signing')?(!inventoryPath||!verificationPath):verificationPath!==undefined)throw Error('Unexpected strict Maven rehearsal arguments');
 if(inventoryPath&&!mode)throw Error('Maven inventory requires compile mode');
 const report=await rehearseNativeGeneration(resolve(evidenceDir),{compile:mode!==undefined,sign:mode==='--rehearse-signing'||mode==='--rehearse-strict-signing',javaHome:process.env.JAVA_HOME,androidSdk:process.env.ANDROID_HOME,collectMaven:!!inventoryPath,verificationMetadata:verificationPath?resolve(verificationPath):null});
 let summary=report;
 if(inventoryPath){
  const {maven,...compilation}=report.compilation;
  if(!maven)throw Error('Expected Maven inventory missing');
  await writeFile(resolve(inventoryPath),JSON.stringify(maven,null,2)+'\n',{flag:'wx',mode:0o600});
  summary={...report,compilation:{...compilation,maven:{artifactCount:maven.artifactCount,inventorySha256:maven.inventorySha256,independentlyVerified:false}}};
 }
 console.log(mode==='--rehearse-strict-signing'?'CONNECTED_STRICT_DISPOSABLE_SIGNING_REHEARSAL_PASS':mode==='--rehearse-signing'?'CONNECTED_DISPOSABLE_SIGNING_REHEARSAL_PASS':mode?'CONNECTED_UNSIGNED_COMPILE_REHEARSAL_PASS':'CONNECTED_NATIVE_GENERATION_REHEARSAL_PASS',JSON.stringify(summary));
}
