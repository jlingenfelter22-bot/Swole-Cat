// Verify a candidate npm lock before it can be reviewed. This does not
// approve the lock, install packages, or run dependency lifecycle scripts.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const canonical=x=>JSON.stringify(Object.entries(x??{}).sort(([a],[b])=>a.localeCompare(b)));
export function inspectNativeLock(pkg,lock){
 if(lock.lockfileVersion!==3||lock.name!==pkg.name||lock.version!==pkg.version||!lock.packages||Array.isArray(lock.packages))throw Error('Invalid lock identity');
 const root=lock.packages[''];
 if(!root||root.name!==pkg.name||root.version!==pkg.version||canonical(root.dependencies)!==canonical(pkg.dependencies)||canonical(root.devDependencies)!==canonical(pkg.devDependencies))throw Error('Lock root differs from reviewed package');
 const direct={...pkg.dependencies,...pkg.devDependencies};
 for(const [name,version] of Object.entries(direct)){
  if(!/^\d+\.\d+\.\d+$/.test(version)||lock.packages['node_modules/'+name]?.version!==version)throw Error('Direct dependency not exactly pinned');
 }
 let count=0,optional=0,legacyIntegrity=0,lifecycle=0;
 for(const [name,entry] of Object.entries(lock.packages)){
  if(name==='')continue;
  if(!/^node_modules\//.test(name)||name.split('/').some(p=>p==='..'||p==='.')||entry.link||typeof entry.version!=='string')throw Error('Non-registry lock entry');
  let url;try{url=new URL(entry.resolved)}catch{throw Error('Missing package registry resolution')}
  if(url.origin!=='https://registry.npmjs.org'||url.username||url.password||url.search||url.hash||!url.pathname.endsWith('.tgz'))throw Error('Unexpected package registry origin');
  if(typeof entry.integrity!=='string'||!/^sha(?:512|1)-[A-Za-z0-9+/]+={0,2}$/.test(entry.integrity))throw Error('Missing package integrity');
  if(entry.integrity.startsWith('sha1-'))legacyIntegrity++;
  if(entry.optional)optional++;
  if(entry.hasInstallScript)lifecycle++;
  count++;
 }
 if(count<Object.keys(direct).length)throw Error('Incomplete lock');
 return {directDependencies:Object.keys(direct).length,lockedPackages:count,optionalPackages:optional,legacyIntegrity,packagesWithInstallScripts:lifecycle};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [packagePath,lockPath,reportPath,sourceCommit]=process.argv.slice(2);
 if(!packagePath||!lockPath||!reportPath||!/^[a-f0-9]{40}$/.test(sourceCommit??''))throw Error('Expected package, lock, report and exact source SHA');
 const pkgBytes=await readFile(packagePath),lockBytes=await readFile(lockPath);
 const result=inspectNativeLock(JSON.parse(pkgBytes),JSON.parse(lockBytes));
 const sha=b=>createHash('sha256').update(b).digest('hex');
 const report={version:1,sourceCommit,packageSha256:sha(pkgBytes),lockSha256:sha(lockBytes),...result,reviewRequired:true,installed:false,artifactApproved:false};
 await writeFile(reportPath,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log('CONNECTED_NATIVE_LOCK_CANDIDATE_INSPECTED',JSON.stringify(report));
}
