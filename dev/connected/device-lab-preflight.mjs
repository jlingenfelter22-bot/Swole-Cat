// Read-only preparation gate. This module cannot build, sign, publish,
// change provider state, or authorize a release. Evidence is supplied by
// the reviewed build pipeline, never inferred from candidate settings.
const LAB='com.jlingenfelter.swolecat.connectedlab';
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(x);
const exact=(x,keys)=>x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const keys=['version','channel','applicationId','appName','authRedirect','webViewOrigin','providerOrigin','providerPublishableKey','googleWebClientId','approvedMigrationManifestSha256','approvedSourceCommit','approvedProviderOrigin','serverTesterAllowlistVerified','featuresDefaultOff','updaterEnabled','androidBackupEnabled','approvedForDeviceBuild'];
const origin=x=>{try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.origin===x?u.origin:null}catch{return null}};
const evidenceKeys=['sourceCommit','applicationId','authRedirect','webViewOrigin','providerOrigin','legacyCloudOrigin','migrationManifestSha256','providerAllowlistProof','nativeUpdaterAbsent','webUpdaterDisabled','androidBackupDisabled','defaultOffVerified','normalAppUntouched','signedArtifactSeparate','dualCiPassed'];
export function inspectDeviceLabPlan(plan,evidence=null){
 const blockers=new Set(),block=x=>blockers.add(x);
 if(!exact(plan,keys))return Object.freeze({ready:false,blockers:Object.freeze(['INVALID_PLAN'])});
 if(plan.version!==1||plan.channel!=='connected-lab'||plan.applicationId!==LAB||plan.appName!=='Swole Cat Connected Lab'||plan.authRedirect!==LAB+'://auth/callback'||plan.webViewOrigin!=='https://localhost')block('LAB_IDENTITY');
 if(plan.featuresDefaultOff!==true||plan.updaterEnabled!==false||plan.androidBackupEnabled!==false)block('LAB_SAFETY_DEFAULTS');
 if(!origin(plan.providerOrigin)||plan.providerOrigin!==plan.approvedProviderOrigin||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(plan.providerPublishableKey??'')||typeof plan.googleWebClientId!=='string'||!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(plan.googleWebClientId))block('ISOLATED_PROVIDER_CONFIG');
 if(!hex(plan.approvedMigrationManifestSha256,64)||!hex(plan.approvedSourceCommit,40))block('PINNED_REVIEWED_SOURCE_AND_MIGRATIONS');
 if(plan.serverTesterAllowlistVerified!==true)block('SERVER_TESTER_ALLOWLIST');
 if(plan.approvedForDeviceBuild!==true)block('EXPLICIT_BUILD_APPROVAL');
 if(!exact(evidence,evidenceKeys))block('INDEPENDENT_ARTIFACT_EVIDENCE');
 else{
  if(evidence.sourceCommit!==plan.approvedSourceCommit||evidence.migrationManifestSha256!==plan.approvedMigrationManifestSha256||evidence.dualCiPassed!==true)block('EXACT_CI_AND_MIGRATION_EVIDENCE');
  if(evidence.applicationId!==LAB||evidence.authRedirect!==plan.authRedirect||evidence.webViewOrigin!==plan.webViewOrigin||evidence.signedArtifactSeparate!==true)block('ARTIFACT_IDENTITY');
  if(!origin(evidence.legacyCloudOrigin)||evidence.providerOrigin!==plan.providerOrigin||evidence.legacyCloudOrigin===plan.providerOrigin)block('PROVIDER_ISOLATION');
  if(evidence.providerAllowlistProof!==true)block('PROVIDER_ALLOWLIST_EVIDENCE');
  if(evidence.nativeUpdaterAbsent!==true||evidence.webUpdaterDisabled!==true||evidence.androidBackupDisabled!==true||evidence.defaultOffVerified!==true||evidence.normalAppUntouched!==true)block('ARTIFACT_SAFETY_EVIDENCE');
 }
 // Even ready means plan/evidence structurally consistent, NOT permission
 // to deploy or proof these externally attested facts are genuine.
 return Object.freeze({ready:blockers.size===0,blockers:Object.freeze([...blockers])});
}
