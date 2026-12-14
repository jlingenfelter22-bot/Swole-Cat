// Dedicated retention entrypoint. Never used by ordinary Android build jobs.
import {readFile,lstat,realpath,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {rehearseNativeGeneration} from '../dev/connected/offline-native-generation.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const approvalPath='dev/connected/retained-lab-approval.json';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const git=args=>{
 const r=spawnSync('git',args,{cwd:root,encoding:'utf8',timeout:30000});
 if(r.error||r.status!==0)throw Error('Reviewed source check failed');
 return r.stdout.trim();
};
async function main(){
 if(process.argv.length!==2||process.platform!=='linux'||process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_JOB!=='retain-offline-lab'||process.env.GITHUB_REPOSITORY!=='jlingenfelter22-bot/Swole-Cat'||process.env.CONNECTED_PRIVATE_REPO!=='true'||process.env.GITHUB_TOKEN||process.env.GH_TOKEN)throw Error('Retained Lab workflow context locked');
 const approval=JSON.parse(await readFile(join(root,approvalPath),'utf8'));
 const head=process.env.CONNECTED_HEAD_SHA,runId=Number(process.env.GITHUB_RUN_ID),runAttempt=Number(process.env.GITHUB_RUN_ATTEMPT);
 if(approval.approvedForArtifactRetention!==true||approval.deviceApproved!==false||!hex(approval.reviewedCommit)||!hex(head)||!positive(runId)||!positive(runAttempt))throw Error('Retained Lab build locked');
 if(git(['rev-parse','HEAD'])!==head||git(['rev-list','--parents','-n','1','HEAD'])!==head+' '+approval.reviewedCommit||git(['diff','--name-only','--no-renames',approval.reviewedCommit,head])!==approvalPath||git(['status','--porcelain','--untracked-files=all'])!=='')throw Error('Retention commit must change only the approval file on reviewed parent');
 const parent=resolve(process.env.RUNNER_TEMP||'','connected-lab-export-input');
 const st=await lstat(parent);
 if(!st.isDirectory()||st.isSymbolicLink()||await realpath(parent)!==parent||JSON.stringify(await readdir(parent))!==JSON.stringify(['reviewed-ci.json']))throw Error('Unexpected retention input directory');
 const reviewedRun=JSON.parse(await readFile(join(parent,'reviewed-ci.json'),'utf8'));
 const report=await rehearseNativeGeneration(join(root,'dev/connected/native-dependencies/reviewed'),{
  compile:true,sign:true,collectMaven:true,verificationMetadata:join(root,'dev/connected/native-dependencies/maven-reviewed/verification-metadata.xml'),
  javaHome:process.env.JAVA_HOME,androidSdk:process.env.ANDROID_HOME,
  retainLabArtifact:{outputParent:parent,reviewedRun,buildIdentity:{sourceCommit:head,runId,runAttempt,job:'retain-offline-lab'}}
 });
 if(report.artifactRetained!==true||report.retention?.stageCleanupVerified!==true||report.retention?.deviceApproved!==false||report.retention?.releaseApproved!==false||report.retention?.buildIdentity?.sourceCommit!==head)throw Error('Retained artifact finalization failed');
 console.log('CONNECTED_RETAINED_LAB_BUILD_PASS',JSON.stringify(report.retention));
}
await main().catch(()=>{console.error('Retained Lab build failed or locked');process.exitCode=1});
