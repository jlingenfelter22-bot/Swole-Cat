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
