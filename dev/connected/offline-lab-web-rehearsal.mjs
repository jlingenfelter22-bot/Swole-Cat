// Disposable web-only rehearsal. No native generation, signing, provider
// provisioning, feature activation, publish, or persistent build output.
import {mkdtemp,readFile,writeFile,cp,rm,readdir,lstat,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {prepareOfflineLabSources} from './offline-lab-source-plan.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const inputs=['package.json','capacitor.config.json','index.html','manifest.webmanifest','sw.js','icon-192.svg','icon-512.svg','assets','src/js','src/data','src/styles','scripts/build-web.mjs','scripts/configure-android.mjs'];
const paths={cloud:'src/js/10a-cloud-config.js',auth:'src/js/10c-supabase-auth-provider.js',updater:'src/js/09a-app-updater.js',native:'scripts/configure-android.mjs'};
const hash=s=>createHash('sha256').update(s).digest('hex');
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Unexpected lab shell source boundary');return s.replace(a,()=>b)};
async function tree(path){
 const st=await lstat(path);
 if(st.isSymbolicLink()||(!st.isFile()&&!st.isDirectory()))throw Error('Nonregular Lab input');
 if(st.isFile())return [[path,hash(await readFile(path))]];
 const rows=[];for(const n of (await readdir(path)).sort())rows.push(...await tree(join(path,n)));return rows;
}
async function snapshot(){const rows=[];for(const input of inputs)rows.push(...await tree(join(root,input)));return JSON.stringify(rows)}
// Trusted caller may inspect/use the verified disposable tree before cleanup.
// Never expose a persistent destination or accept a caller-controlled stage.
export async function withOfflineLabWeb(visit){
 if(typeof visit!=='function')throw Error('Expected trusted Lab stage consumer');
 const original=await snapshot(),stage=await mkdtemp(join(tmpdir(),'swolecat-lab-web-'));
 const read=p=>readFile(join(stage,p),'utf8'),write=(p,s)=>writeFile(join(stage,p),s);
 try{
  // Only explicit regular inputs, never .git, node_modules, native project,
  // dotenv, signing data, normal www output, or production update manifests.
  for(const p of inputs){await mkdir(dirname(join(stage,p)),{recursive:true});await cp(join(root,p),join(stage,p),{recursive:true,errorOnExist:true,force:false})}
  const source={capacitor:JSON.parse(await read('capacitor.config.json'))};
  for(const [k,p] of Object.entries(paths))source[k]=await read(p);
  const lab=prepareOfflineLabSources(source);
  await write('capacitor.config.json',JSON.stringify(lab.capacitor,null,2)+'\n');
  for(const [k,p] of Object.entries(paths))await write(p,lab[k]);
  const manifest=JSON.parse(await read('manifest.webmanifest'));
  manifest.name=lab.capacitor.appName;manifest.short_name='Connected Lab';
  await write('manifest.webmanifest',JSON.stringify(manifest,null,2)+'\n');
  await write('index.html',replace(await read('index.html'),'<title>Swole Cat</title>','<title>Swole Cat Connected Lab</title>'));
  const bootstrap='src/js/09-settings-ui-bootstrap.js';
  await write(bootstrap,replace(await read(bootstrap),"if('serviceWorker' in navigator&&!isNativeApp()&&!sourceRuntimeMode){","if(false){ // Offline Lab: never register service worker"));
  // Use explicit Node binary and an intentionally empty environment,
  // not inherited build credentials or NODE_OPTIONS. No shell, no npm.
  const build=spawnSync(process.execPath,['scripts/build-web.mjs'],{cwd:stage,env:{},encoding:'utf8',timeout:60000,maxBuffer:1024*1024});
  if(build.error||build.status!==0)throw Error('Offline Lab web build failed');
  const app=await read('www/app.js'),html=await read('www/index.html'),webManifest=JSON.parse(await read('www/manifest.webmanifest'));
  // Scan actual generated bundle for the exact live values from input;
  // do not include them in errors or reports.
  for(const name of ['SWOLE_CAT_CLOUD_BUILD_URL','SWOLE_CAT_CLOUD_BUILD_KEY']){
   const matches=[...source.cloud.matchAll(new RegExp("const "+name+"='([^']+)';","g"))];
   if(matches.length!==1||app.includes(matches[0][1]))throw Error('Live configuration remains in Lab bundle');
  }
  if(app.includes(source.capacitor.appId)||app.includes('updates/testing.json')||!app.includes('const disabled=true;')||!app.includes("const SWOLE_CAT_CLOUD_BUILD_URL='';")||!app.includes("const SWOLE_CAT_CLOUD_BUILD_KEY='';")||!app.includes("const SWOLE_CAT_GOOGLE_BUILD_CLIENT_ID='';")||!app.includes("function appUpdaterPlugin(){\n return null;")||!app.includes('if(false){ // Offline Lab: never register service worker'))throw Error('Lab bundle isolation check failed');
  if(!html.includes('<title>Swole Cat Connected Lab</title>')||webManifest.name!==lab.capacitor.appName||webManifest.short_name!=='Connected Lab'||!html.includes('<script src="./app.js"></script>'))throw Error('Lab shell identity check failed');
  if(app.includes('mountGuardedSessionCorePreview')||html.includes('guarded-core-preview.mjs'))throw Error('Unexpected Connected activation');
  const syntax=spawnSync(process.execPath,['--check','www/app.js'],{cwd:stage,env:{},stdio:'ignore',timeout:30000});
  if(syntax.error||syntax.status!==0)throw Error('Lab bundled JS syntax failed');
  const generated=await tree(join(stage,'www'));
  const report=Object.freeze({applicationId:lab.capacitor.appId,appName:lab.capacitor.appName,bundleSha256:hash(app),generatedFiles:generated.length,cloudDisabled:true,updaterDisabled:true,serviceWorkerRegistrationDisabled:true,connectedMounted:false,nativeBuilt:false,artifactRetained:false});
  return await visit({stage,report});
 }finally{
  await rm(stage,{recursive:true,force:true});
  if(await snapshot()!==original)throw Error('Normal source changed during rehearsal');
 }
}

export function rehearseOfflineLabWeb(){return withOfflineLabWeb(({report})=>report)}
