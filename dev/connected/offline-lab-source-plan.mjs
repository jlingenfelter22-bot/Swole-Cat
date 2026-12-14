// Pure offline-only packaging rehearsal. Never runs a build, writes to
// source, accepts credentials, or enables Connected. A future approved
// pipeline must independently verify the generated native and web assets.
const NORMAL='com.jlingenfelter.swolecat.testing',LAB='com.jlingenfelter.swolecat.connectedlab';
const replace=(s,a,b)=>{if(typeof s!=='string'||s.split(a).length!==2)throw Error('Unexpected source boundary');return s.replace(a,()=>b)};
export function prepareOfflineLabSources({capacitor,cloud,auth,updater,native}){
 if(capacitor?.appId!==NORMAL||capacitor.appName!=='Swole Cat Testing'||capacitor.webDir!=='www'||capacitor.server?.hostname!=='localhost'||capacitor.server?.androidScheme!=='https'||capacitor.server?.url||capacitor.android?.allowMixedContent!==false)throw Error('Unexpected normal app config');
 const config=structuredClone(capacitor);config.appId=LAB;config.appName='Swole Cat Connected Lab';
 // Do not let a runtime override or normal build environment reintroduce
 // a live backend. This rehearsal is offline-only, not an OAuth build.
 cloud=replace(cloud,"const disabled=runtime.disabled===true;","const disabled=true;");
 for(const name of ['URL','KEY','GOOGLE_BUILD_CLIENT_ID']){
  const variable=name==='GOOGLE_BUILD_CLIENT_ID'?'SWOLE_CAT_GOOGLE_BUILD_CLIENT_ID':'SWOLE_CAT_CLOUD_BUILD_'+name;
  const matches=[...cloud.matchAll(new RegExp("const "+variable+"='[^'\\n]*';","g"))];
  if(matches.length!==1)throw Error('Unexpected cloud configuration source');
  cloud=replace(cloud,matches[0][0],"const "+variable+"='';");
 }
 auth=replace(auth,NORMAL+'://auth/callback',LAB+'://auth/callback');
 auth=replace(auth,"url.protocol==='"+NORMAL+":'","url.protocol==='"+LAB+":'");
 updater=replace(updater,"const SWOLE_CAT_TESTING_UPDATE_MANIFEST='https://raw.githubusercontent.com/jlingenfelter22-bot/Swole-Cat/main/updates/testing.json';","const SWOLE_CAT_TESTING_UPDATE_MANIFEST='';");
 updater=replace(updater,"return capacitorPlugin('SwoleCatUpdater');","return null;");
 native=replace(native,"const ANDROID_AUTH_SCHEME='"+NORMAL+"';","const ANDROID_AUTH_SCHEME='"+LAB+"';");
 native=replace(native,"const updater=await configureAndroidUpdater();","// Lab must not install or register the native updater.");
 native=replace(native,"console.log(`Updater plugin: ${updater.pluginUrl.pathname}`);","// No updater plugin generated.");
 native=replace(native,"secureAuth=AndroidKeyStore, updater=PackageInstaller","secureAuth=AndroidKeyStore, updater=disabled");
 // Lab generation must use a fresh Android tree. Reject normal signing
 // environment rather than accidentally reusing existing credentials.
 native=replace(native,"const signingEnabled = process.env.SWOLE_CAT_ENABLE_SIGNING === '1';","if(Object.keys(process.env).some(k=>k.startsWith('SWOLE_CAT_SIGNING_')&&process.env[k])||process.env.SWOLE_CAT_ENABLE_SIGNING==='1')throw Error('Normal signing forbidden in offline Lab rehearsal');\nconst signingEnabled=false;");
 native=replace(native,"let manifest=await readFile(manifestUrl,'utf8');\nif(!manifest.includes(`android:scheme=\"${ANDROID_AUTH_SCHEME}\"`)){","let manifest=await readFile(manifestUrl,'utf8');\nif(manifest.includes('REQUEST_INSTALL_PACKAGES')||manifest.includes('SwoleCatUpdateReceiver')||manifest.includes('"+NORMAL+"'))throw Error('Fresh isolated Android tree required');\nif(/android:allowBackup=\"[^\"]*\"/.test(manifest))manifest=manifest.replace(/android:allowBackup=\"[^\"]*\"/g,'android:allowBackup=\"false\"');else manifest=manifest.replace('<application','<application android:allowBackup=\"false\"');\nif(!manifest.includes(`android:scheme=\"${ANDROID_AUTH_SCHEME}\"`)){");
 // Refuse a mismatched native project before the normal configurator
 // writes Gradle, manifest, or generated Java files.
 native=replace(native,"let gradle = await readFile(gradleUrl, 'utf8');",`let gradle = await readFile(gradleUrl, 'utf8');
// Accept literal Groovy property syntax, assignment syntax and method
// syntax. Reject nonliteral or duplicate declarations before normalizing.
for(const key of ['namespace','applicationId','versionCode','versionName']){
 const tokens=[...gradle.matchAll(new RegExp('(?:^|[\\\\s;{}])('+key+')\\\\b','g'))];
 const value=key==='versionCode'?'(\\\\d+)':'(["\\\'])([^"\\\'\\\\r\\\\n]+)\\\\1';
 const direct=new RegExp('^'+key+'(?:[ \\\\t]*=[ \\\\t]*|[ \\\\t]+)'+value+'(?=[ \\\\t]*(?:[;}]|\\\\r?\\\\n|$|//))');
 const call=new RegExp('^'+key+'[ \\\\t]*\\\\([ \\\\t]*'+value+'[ \\\\t]*\\\\)(?=[ \\\\t]*(?:[;}]|\\\\r?\\\\n|$|//))');
 if(tokens.length!==1)throw Error(key==='namespace'||key==='applicationId'?'Unexpected Lab native package':'Unexpected Lab native version declaration');
 const at=tokens[0].index+tokens[0][0].lastIndexOf(key),tail=gradle.slice(at),m=direct.exec(tail)||call.exec(tail);
 if(!m)throw Error(key==='namespace'||key==='applicationId'?'Unexpected Lab native package':'Unexpected Lab native version declaration');
 const v=key==='versionCode'?m[1]:m[2];
 if((key==='namespace'||key==='applicationId')&&v!=='${LAB}')throw Error('Unexpected Lab native package');
 if(key==='versionName'&&!/^[0-9]+(?:[.][0-9]+)*$/.test(v))throw Error('Unexpected Lab native version declaration');
 gradle=gradle.slice(0,at)+key+' '+(key==='versionCode'?v:'"'+v+'"')+gradle.slice(at+m[0].length);
}
if(gradle.includes('signingConfigs')||gradle.includes('applicationIdSuffix'))throw Error('Fresh unsigned Lab Gradle project required');
const initialManifest=await readFile(manifestUrl,'utf8');
if(initialManifest.includes('REQUEST_INSTALL_PACKAGES')||initialManifest.includes('SwoleCatUpdateReceiver')||initialManifest.includes('${NORMAL}'))throw Error('Fresh isolated Android tree required');
const javaRoot=new URL('../android/app/src/main/java/',import.meta.url);
const activityUrl=await findFileRecursive(javaRoot,'MainActivity.java');
if(!activityUrl)throw Error('Missing Lab activity');
const initialActivity=await readFile(activityUrl,'utf8');
if(!initialActivity.includes('package ${LAB};')||initialActivity.includes('SwoleCatUpdater')||await findFileRecursive(javaRoot,'SwoleCatUpdaterPlugin.java')||await findFileRecursive(javaRoot,'SwoleCatUpdateReceiver.java'))throw Error('Fresh isolated Lab activity required');`);
 return {capacitor:config,cloud,auth,updater,native};
}
