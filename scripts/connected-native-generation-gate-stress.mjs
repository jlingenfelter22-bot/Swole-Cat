import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createMinimalNativePackage} from '../dev/connected/minimal-native-package.mjs';
import {verifyNativeGenerationEvidence,rehearseNativeGeneration} from '../dev/connected/offline-native-generation.mjs';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const originalPackage=JSON.parse(await read('package.json')),plan=JSON.parse(await read('dev/connected/device-lab-plan.json'));
const configured=JSON.parse(await read('dev/connected/native-generation-approval.json'));
const locked={version:1,reviewedCandidateCommit:null,packageSha256:null,lockSha256:null,auditSha256:null,approvedForOfflineGeneration:false};
if(configured.approvedForOfflineGeneration===false)await assert.rejects(()=>rehearseNativeGeneration('/nonexistent-evidence-directory'),/approval locked/);
else{
 assert.equal(configured.approvedForOfflineGeneration,true);
 await assert.rejects(()=>rehearseNativeGeneration('/nonexistent-evidence-directory'),{code:'ENOENT'});
}
assert.equal(plan.approvedForDeviceBuild,false);
const pkg=createMinimalNativePackage(originalPackage);
assert.equal(pkg.devDependencies['@capacitor/assets'],undefined);
assert.equal(pkg.scripts,undefined);
assert.deepEqual(pkg.dependencies,originalPackage.dependencies);
const direct={...pkg.dependencies,...pkg.devDependencies};
const lock={name:pkg.name,version:pkg.version,lockfileVersion:3,packages:{'':structuredClone(pkg),...Object.fromEntries(Object.entries(direct).map(([n,v])=>['node_modules/'+n,{version:v,resolved:'https://registry.npmjs.org/fixture/-/fixture-'+v+'.tgz',integrity:'sha512-YWJjZA=='}]))}};
lock.packages['node_modules/tar']={version:'8.0.2',resolved:'https://registry.npmjs.org/tar/-/tar-8.0.2.tgz',integrity:'sha512-YWJjZA=='};
const bytes=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex');
const packageBytes=bytes(pkg),lockBytes=bytes(lock),auditBytes=bytes({metadata:{vulnerabilities:{high:0,critical:0}}});
const approval={version:1,reviewedCandidateCommit:'a'.repeat(40),packageSha256:hash(packageBytes),lockSha256:hash(lockBytes),auditSha256:hash(auditBytes),approvedForOfflineGeneration:true};
const report={sourceCommit:approval.reviewedCandidateCommit,packageSha256:approval.packageSha256,lockSha256:approval.lockSha256,installed:false,artifactApproved:false,directDependencies:Object.keys(direct).length,lockedPackages:Object.keys(direct).length+1,optionalPackages:0,legacyIntegrity:0,packagesWithInstallScripts:0};
const evidence={approval,plan,originalPackage,packageBytes,lockBytes,auditBytes,report};
assert.equal(verifyNativeGenerationEvidence(evidence).lockSha256,approval.lockSha256);
for(const changed of [
 {approval:locked},
 {plan:{...plan,approvedForDeviceBuild:true}},
 {plan:{...plan,providerOrigin:'https://fixture.invalid'}},
 {packageBytes:bytes({...pkg,version:'0.0.0'})},
 {lockBytes:bytes({...lock,lockfileVersion:2})},
 {auditBytes:bytes({metadata:{vulnerabilities:{high:1,critical:0}}})},
 {report:{...report,sourceCommit:'b'.repeat(40)}},
 {report:{...report,installed:true}},
 {report:{...report,packagesWithInstallScripts:1}}
])assert.throws(()=>verifyNativeGenerationEvidence({...evidence,...changed}));
const badAudit=bytes({metadata:{vulnerabilities:{high:1,critical:0}}});
assert.throws(()=>verifyNativeGenerationEvidence({...evidence,auditBytes:badAudit,approval:{...approval,auditSha256:hash(badAudit)}}),/audit not cleared/);
console.log('CONNECTED_NATIVE_GENERATION_LOCKED_GATE_PASS (synthetic evidence only, no install or generation)');
