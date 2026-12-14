// Rehearse signing in the disposable Lab stage, never retain key or APK.
import {readFile,lstat,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifySigningGate({approval:a,plan:p,generation:g,compilation:c}){
 if(a?.version!==1||a.approvedForDisposableSigningRehearsal!==true||a.signingMode!=='ephemeral-discarded'||a.deviceApproved!==false||!/^([a-f0-9]{40})$/.test(a.reviewedUnsignedCommit)||!Number.isSafeInteger(a.reviewedUnsignedRun)||!Number.isSafeInteger(a.reviewedUnsignedJob)||p?.approvedForDeviceBuild!==false||p.providerOrigin!==null||p.providerPublishableKey!==null||p.googleWebClientId!==null||p.featuresDefaultOff!==true||p.updaterEnabled!==false||p.androidBackupEnabled!==false||a.applicationId!==p.applicationId||g.applicationId!==p.applicationId||c.applicationId!==p.applicationId||g.connectedMounted!==false||c.deviceApproved!==false||c.artifactRetained!==false||c.mergedManifestVerified!==true||c.signatureVerificationRejected!==true)throw Error('Disposable signing gate locked');
 if(!/^[a-f0-9]{64}$/.test(a.unsignedApkSha256)||a.unsignedApkSha256!==c.apkSha256||a.unsignedApkBytes!==c.apkBytes||a.lockSha256!==g.lockSha256||a.bundleSha256!==g.bundleSha256||a.verifiedAssets!==g.verifiedAssets||a.verifiedAssets!==c.assetHashesVerified)throw Error('Reviewed unsigned APK evidence differs');
 return true;
}
export async function rehearseDisposableSigning({approval,plan,generation,compilation,stage,apk,javaHome,sdk,env,verifySignedContent}){
 verifySigningGate({approval,plan,generation,compilation});
 if(sha(await readFile(apk))!==approval.unsignedApkSha256)throw Error('Unsigned APK changed before signing');
 const dir=join(stage,'ephemeral-signing');
 await mkdir(dir,{mode:0o700});
 const keystore=join(dir,'disposable.p12'),aligned=join(dir,'aligned.apk'),signed=join(dir,'signed.apk');
 const alias='swolecat-lab-disposable',password=randomBytes(32).toString('hex');
 const signingEnv={...env,LAB_EPHEMERAL_KEY_PASSWORD:password};
 const run=(exe,args,{secret=false,binary=false}={})=>{
  const r=spawnSync(exe,args,{cwd:dir,env:secret?signingEnv:env,encoding:binary?null:'utf8',timeout:120000,maxBuffer:8*1024*1024});
  if(r.error||r.status!==0)throw Error('Disposable signing subprocess failed: '+args[0]+'; status='+r.status);
  return r.stdout;
 };
 const keytool=join(javaHome,'bin','keytool'),apksigner=join(sdk,'apksigner'),zipalign=join(sdk,'zipalign');
 if(!(await lstat(zipalign)).isFile())throw Error('Required zipalign missing');
 run(keytool,['-genkeypair','-noprompt','-storetype','PKCS12','-keystore',keystore,'-alias',alias,'-keyalg','RSA','-keysize','3072','-validity','30','-dname','CN=Swole Cat Connected Lab Disposable Rehearsal','-storepass:env','LAB_EPHEMERAL_KEY_PASSWORD','-keypass:env','LAB_EPHEMERAL_KEY_PASSWORD'],{secret:true});
 const cert=run(keytool,['-exportcert','-keystore',keystore,'-alias',alias,'-storepass:env','LAB_EPHEMERAL_KEY_PASSWORD'],{secret:true,binary:true});
 const certificateSha256=sha(cert);
 run(zipalign,['-P','16','-f','4',apk,aligned]);
 run(apksigner,['sign','--ks',keystore,'--ks-key-alias',alias,'--ks-pass','env:LAB_EPHEMERAL_KEY_PASSWORD','--key-pass','env:LAB_EPHEMERAL_KEY_PASSWORD','--v1-signing-enabled','false','--v2-signing-enabled','true','--v3-signing-enabled','true','--v4-signing-enabled','false','--out',signed,aligned],{secret:true});
 run(zipalign,['-c','-P','16','4',signed]);
 const verification=run(apksigner,['verify','--verbose','--print-certs',signed]);
 const digests=[...verification.matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([a-f0-9]{64})\s*$/gmi)].map(m=>m[1].toLowerCase());
 if(digests.length!==1||digests[0]!==certificateSha256||!/^Verified using v2 scheme.*:\s*true\s*$/m.test(verification)||!/^Verified using v3 scheme.*:\s*true\s*$/m.test(verification))throw Error('Signed APK certificate or scheme verification failed');
 await verifySignedContent(signed);
 if(sha(await readFile(apk))!==approval.unsignedApkSha256)throw Error('Original unsigned APK changed during signing');
 return Object.freeze({signedApkSha256:sha(await readFile(signed)),signedApkBytes:(await lstat(signed)).size,certificateSha256,v2Verified:true,v3Verified:true,alignmentVerified:true,contentVerified:true,ephemeralKey:true,keyRetained:false,artifactRetained:false,deviceApproved:false});
}
