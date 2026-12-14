// Export only the verified signed Lab APK and minimal evidence. No signing keys.
import {lstat,realpath,open,mkdir,writeFile,readFile,rm,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,relative,isAbsolute,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyRetainedLabGate} from './retained-lab-gate.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const inside=(parent,child)=>{const rel=relative(parent,child);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../')&&!rel.startsWith('..\\'));};
const apkName='SwoleCat-Connected-Lab.apk';
const reportName='retained-lab-report.json';
async function regularDirectory(path){
 const absolute=resolve(path), st=await lstat(absolute);
 if(!st.isDirectory()||st.isSymbolicLink()||await realpath(absolute)!==absolute)throw Error('Nonregular retention directory');
 return absolute;
}
async function readExactFile(path,bytes,digest){
 const before=await lstat(path);
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size!==bytes||bytes>64*1024*1024)throw Error('Retained APK file shape differs');
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const st=await fd.stat();
  if(!st.isFile()||st.dev!==before.dev||st.ino!==before.ino||st.size!==bytes||st.nlink!==1)throw Error('Retained APK source changed');
  const raw=await fd.readFile();
  if(raw.length!==bytes||sha(raw)!==digest)throw Error('Retained APK bytes differ');
  return raw;
 }finally{await fd.close();}
}
export async function exportVerifiedLabArtifact({stage,outputParent,approval,plan,reviewedRun,report}={}){
 const evidence=verifyRetainedLabGate({approval,plan,reviewedRun,report});
 const root=await regularDirectory(stage),parent=await regularDirectory(outputParent);
 if(!basename(root).startsWith('swolecat-lab-web-')||inside(root,parent)||inside(parent,root))throw Error('Retention directories overlap or stage identity differs');
 const sourceDir=await regularDirectory(join(root,'ephemeral-signing'));
 const bytes=await readExactFile(join(sourceDir,'signed.apk'),evidence.signedApkBytes,evidence.signedApkSha256);
 const output=join(parent,'connected-lab-retained');
 // Never overwrite or delete an existing export directory.
 await mkdir(output,{mode:0o700});
 try{
  const apk=join(output,apkName);
  await writeFile(apk,bytes,{flag:'wx',mode:0o600});
  await readExactFile(apk,evidence.signedApkBytes,evidence.signedApkSha256);
  const metadata={version:1,...evidence,reviewedCommit:approval.reviewedCommit,reviewedCumulativeRun:approval.reviewedCumulativeRun,reviewedProviderRun:approval.reviewedProviderRun,strictMavenVerified:true,inventorySha256:report.compilation.maven.inventorySha256,unsignedApkSha256:report.compilation.apkSha256,verifiedAssets:9,v2Verified:true,v3Verified:true,alignmentVerified:true,contentVerified:true,ephemeralKey:true,keyExported:false,artifactRetained:true,stageCleanupVerified:false};
  const raw=JSON.stringify(metadata,null,2)+'\n';
  await writeFile(join(output,reportName),raw,{flag:'wx',mode:0o600});
  if(await readFile(join(output,reportName),'utf8')!==raw||JSON.stringify((await readdir(output)).sort())!==JSON.stringify([apkName,reportName].sort()))throw Error('Unexpected retained output');
  return Object.freeze({output,apk,report:join(output,reportName),metadata:Object.freeze(metadata)});
 }catch(error){
  await rm(output,{recursive:true,force:true});
  throw error;
 }
}
