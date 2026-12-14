// Retention authorization only. This module never writes or installs an APK.
const id='com.jlingenfelter.swolecat.connectedlab';
const unsigned='51e8a3c7e9ce27ce5bd2ed2dfc458a39f5d999dd486b605cf61057f22efac743';
const inventory='08ef58ef6c3731a93ee798cab76329a60de2cecccbdf34933d64318036c99078';
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
export function verifyRetainedLabGate({approval:a,plan:p,reviewedRun:r,report:g}={}){
 const c=g?.compilation,s=c?.signing;
 if(a?.version!==1||a.approvedForArtifactRetention!==true||a.deviceApproved!==false||a.signingMode!=='ephemeral-discarded'||a.applicationId!==id||!hex(a.reviewedCommit,40)||!positive(a.reviewedCumulativeRun)||!positive(a.reviewedProviderRun)||a.reviewedCumulativeRun===a.reviewedProviderRun)throw Error('Retention authorization locked');
 if(r?.commit!==a.reviewedCommit||r.cumulativeRun!==a.reviewedCumulativeRun||r.providerRun!==a.reviewedProviderRun||r.cumulativeConclusion!=='success'||r.providerConclusion!=='success')throw Error('Reviewed CI evidence differs');
 if(p?.applicationId!==id||p.channel!=='connected-lab'||p.approvedForDeviceBuild!==false||p.providerOrigin!==null||p.providerPublishableKey!==null||p.googleWebClientId!==null||p.featuresDefaultOff!==true||p.updaterEnabled!==false||p.androidBackupEnabled!==false)throw Error('Offline Lab isolation differs');
 if(g?.applicationId!==id||g.connectedMounted!==false||g.artifactRetained!==false||g.gradleCompiled!==true||g.apkBuilt!==true||g.verifiedAssets!==9||c?.applicationId!==id||c.strictMavenVerified!==true||c.apkSha256!==unsigned||c.apkBytes!==3693417||c.mergedManifestVerified!==true||c.assetHashesVerified!==9||c.signatureVerificationRejected!==true||c.artifactRetained!==false||c.deviceApproved!==false||c.maven?.artifactCount!==871||c.maven.inventorySha256!==inventory)throw Error('Combined build evidence differs');
 if(!hex(s?.signedApkSha256,64)||!hex(s?.certificateSha256,64)||!positive(s?.signedApkBytes)||!['v2Verified','v3Verified','alignmentVerified','contentVerified','ephemeralKey'].every(k=>s[k]===true)||!['keyRetained','artifactRetained','deviceApproved'].every(k=>s[k]===false))throw Error('Signed evidence differs');
 return Object.freeze({applicationId:id,signedApkSha256:s.signedApkSha256,signedApkBytes:s.signedApkBytes,certificateSha256:s.certificateSha256,deviceApproved:false,releaseApproved:false});
}
