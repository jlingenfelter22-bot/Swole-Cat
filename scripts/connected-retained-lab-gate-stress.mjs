import assert from 'node:assert/strict';
import {verifyRetainedLabGate} from '../dev/connected/retained-lab-gate.mjs';
const id='com.jlingenfelter.swolecat.connectedlab';
const approval={version:1,approvedForArtifactRetention:true,deviceApproved:false,signingMode:'ephemeral-discarded',applicationId:id,reviewedCommit:'a'.repeat(40),reviewedCumulativeRun:123,reviewedProviderRun:124};
const reviewedRun={commit:approval.reviewedCommit,cumulativeRun:123,providerRun:124,cumulativeConclusion:'success',providerConclusion:'success'};
const plan={applicationId:id,channel:'connected-lab',approvedForDeviceBuild:false,providerOrigin:null,providerPublishableKey:null,googleWebClientId:null,featuresDefaultOff:true,updaterEnabled:false,androidBackupEnabled:false};
const signing={signedApkSha256:'b'.repeat(64),certificateSha256:'c'.repeat(64),signedApkBytes:3699017,v2Verified:true,v3Verified:true,alignmentVerified:true,contentVerified:true,ephemeralKey:true,keyRetained:false,artifactRetained:false,deviceApproved:false};
const compilation={applicationId:id,strictMavenVerified:true,apkSha256:'51e8a3c7e9ce27ce5bd2ed2dfc458a39f5d999dd486b605cf61057f22efac743',apkBytes:3693417,mergedManifestVerified:true,assetHashesVerified:9,signatureVerificationRejected:true,artifactRetained:false,deviceApproved:false,maven:{artifactCount:871,inventorySha256:'08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078'},signing};
const report={applicationId:id,connectedMounted:false,artifactRetained:false,gradleCompiled:true,apkBuilt:true,verifiedAssets:9,compilation};
const evidence={approval,reviewedRun,plan,report};
assert.deepEqual(verifyRetainedLabGate(evidence),{applicationId:id,signedApkSha256:signing.signedApkSha256,signedApkBytes:signing.signedApkBytes,certificateSha256:signing.certificateSha256,deviceApproved:false,releaseApproved:false});
const rejects=[
 ['approval','approvedForArtifactRetention',false],['approval','deviceApproved',true],['approval','signingMode','persistent'],['approval','reviewedCommit','invalid'],['approval','reviewedCumulativeRun',0],['approval','reviewedProviderRun',123],
 ['reviewedRun','cumulativeConclusion','failure'],['reviewedRun','providerConclusion','in_progress'],['reviewedRun','commit','d'.repeat(40)],['reviewedRun','providerRun',125],
 ['plan','applicationId','com.jlingenfelter.swolecat.testing'],['plan','approvedForDeviceBuild',true],['plan','providerOrigin','https://fixture.invalid'],['plan','providerPublishableKey','fixture'],['plan','googleWebClientId','fixture'],['plan','updaterEnabled',true],['plan','androidBackupEnabled',true],['plan','featuresDefaultOff',false],
 ['report','connectedMounted',true],['report','artifactRetained',true],['report','gradleCompiled',false],['report','verifiedAssets',8],
 ['report.compilation','strictMavenVerified',false],['report.compilation','apkSha256','d'.repeat(64)],['report.compilation','apkBytes',1],['report.compilation','mergedManifestVerified',false],['report.compilation','assetHashesVerified',8],['report.compilation','signatureVerificationRejected',false],['report.compilation','deviceApproved',true],
 ['report.compilation.maven','artifactCount',870],['report.compilation.maven','inventorySha256','d'.repeat(64)],
 ['report.compilation.signing','v2Verified',false],['report.compilation.signing','v3Verified',false],['report.compilation.signing','alignmentVerified',false],['report.compilation.signing','contentVerified',false],['report.compilation.signing','keyRetained',true],['report.compilation.signing','artifactRetained',true],['report.compilation.signing','deviceApproved',true],['report.compilation.signing','certificateSha256','invalid'],['report.compilation.signing','signedApkBytes',0]
];
for(const [path,key,value] of rejects){
 const changed=structuredClone(evidence);
 const target=path.split('.').reduce((o,k)=>o[k],changed);
 target[key]=value;
 assert.throws(()=>verifyRetainedLabGate(changed),undefined,path+'.'+key);
}
assert.throws(()=>verifyRetainedLabGate());
console.log('CONNECTED_RETAINED_LAB_GATE_FIXTURES_PASS rejected='+String(rejects.length+1)+' synthetic=true');

// Synthetic file lifecycle only. No actual APK or private signing key.
const {exportVerifiedLabArtifact,finalizeVerifiedLabArtifact}=await import('../dev/connected/retained-lab-export.mjs');
const {mkdtemp,mkdir,writeFile,readFile,readdir,rm,symlink,lstat,realpath}=await import('node:fs/promises');
const {tmpdir}=await import('node:os');
const {join}=await import('node:path');
const {createHash}=await import('node:crypto');
const sandbox=await mkdtemp(join(await realpath(tmpdir()),'connected-export-fixtures-'));
const bytes=Buffer.from('synthetic signed APK bytes');
const digest=createHash('sha256').update(bytes).digest('hex');
const fixture=structuredClone(evidence);
fixture.buildIdentity={sourceCommit:'e'.repeat(40),runId:555,runAttempt:1,job:'retain-offline-lab'};
fixture.report.compilation.signing.signedApkSha256=digest;
fixture.report.compilation.signing.signedApkBytes=bytes.length;
async function dirs(label){
 const stage=join(sandbox,'swolecat-lab-web-'+label),outputParent=join(sandbox,'output-'+label);
 await mkdir(stage);await mkdir(outputParent);await mkdir(join(stage,'ephemeral-signing'));
 await writeFile(join(stage,'ephemeral-signing','signed.apk'),bytes);
 await writeFile(join(stage,'ephemeral-signing','disposable.p12'),'synthetic non-exportable fixture');
 return {stage,outputParent};
}
const absent=path=>assert.rejects(()=>lstat(path),{code:'ENOENT'});
try{
 const positive=await dirs('positive');
 const p=await exportVerifiedLabArtifact({...fixture,...positive});
 assert.deepEqual(await readdir(p.output),['SwoleCat-Connected-Lab.apk']);
 assert.deepEqual(await readFile(p.apk),bytes);
 assert.equal(p.metadata.stageCleanupVerified,false);
 await rm(positive.stage,{recursive:true});
 const complete=await finalizeVerifiedLabArtifact(p);
 assert.equal(complete.metadata.stageCleanupVerified,true);
 assert.deepEqual(complete.metadata.buildIdentity,fixture.buildIdentity);
 assert.equal(complete.metadata.keyExported,false);
 assert.equal(complete.metadata.deviceApproved,false);
 assert.deepEqual((await readdir(p.output)).sort(),['SwoleCat-Connected-Lab.apk','retained-lab-report.json'].sort());
 assert.deepEqual(JSON.parse(await readFile(complete.report,'utf8')),complete.metadata);
 await assert.rejects(()=>finalizeVerifiedLabArtifact(p),/report already exists/);
 assert.deepEqual(await readFile(complete.apk),bytes);
 assert.deepEqual(JSON.parse(await readFile(complete.report,'utf8')),complete.metadata);
 const locked=await dirs('locked');
 await assert.rejects(()=>exportVerifiedLabArtifact({...fixture,...locked,approval:{...fixture.approval,approvedForArtifactRetention:false}}),/authorization locked/);
 await absent(join(locked.outputParent,'connected-lab-retained'));
 const corrupt=await dirs('corrupt');
 await writeFile(join(corrupt.stage,'ephemeral-signing','signed.apk'),Buffer.alloc(bytes.length));
 await assert.rejects(()=>exportVerifiedLabArtifact({...fixture,...corrupt}),/bytes differ/);
 await absent(join(corrupt.outputParent,'connected-lab-retained'));
 const linked=await dirs('linked');
 await rm(join(linked.stage,'ephemeral-signing','signed.apk'));
 await writeFile(join(linked.stage,'outside.apk'),bytes);
 await symlink(join(linked.stage,'outside.apk'),join(linked.stage,'ephemeral-signing','signed.apk'));
 await assert.rejects(()=>exportVerifiedLabArtifact({...fixture,...linked}),/file shape differs/);
 const existing=await dirs('existing');
 const output=join(existing.outputParent,'connected-lab-retained');
 await mkdir(output);await writeFile(join(output,'preserve'),'existing');
 await assert.rejects(()=>exportVerifiedLabArtifact({...fixture,...existing}),{code:'EEXIST'});
 assert.equal(await readFile(join(output,'preserve'),'utf8'),'existing');
 const overlap=await dirs('overlap');
 await assert.rejects(()=>exportVerifiedLabArtifact({...fixture,...overlap,outputParent:overlap.stage}),/overlap/);
 const unfinished=await dirs('unfinished');
 const notClean=await exportVerifiedLabArtifact({...fixture,...unfinished});
 await assert.rejects(()=>finalizeVerifiedLabArtifact(notClean),/stage still exists/);
 await absent(notClean.output);
 const changed=await dirs('changed');
 const changedExport=await exportVerifiedLabArtifact({...fixture,...changed});
 await rm(changed.stage,{recursive:true});
 await writeFile(changedExport.apk,Buffer.alloc(bytes.length));
 await assert.rejects(()=>finalizeVerifiedLabArtifact(changedExport),/bytes differ/);
 await absent(changedExport.output);
 const identity=await dirs('identity');
 await assert.rejects(()=>exportVerifiedLabArtifact({...fixture,...identity,buildIdentity:{...fixture.buildIdentity,sourceCommit:fixture.approval.reviewedCommit}}),/build identity differs/);
 await absent(join(identity.outputParent,'connected-lab-retained'));
 console.log('CONNECTED_RETAINED_LAB_EXPORT_FIXTURES_PASS synthetic=true cases=10');
}finally{await rm(sandbox,{recursive:true,force:true});}
const {rehearseNativeGeneration}=await import('../dev/connected/offline-native-generation.mjs');
await assert.rejects(()=>rehearseNativeGeneration('/nonexistent-evidence',{compile:true,sign:true,collectMaven:true,verificationMetadata:'/nonexistent-xml',retainLabArtifact:{outputParent:'/nonexistent-output',reviewedRun}}),/Retained Lab build locked/);
console.log('CONNECTED_REAL_RETENTION_DEFAULT_LOCK_PASS');
