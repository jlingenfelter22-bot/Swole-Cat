import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,symlink,rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {inventoryMavenCache} from '../dev/connected/android-maven-inventory.mjs';
const root=await mkdtemp(join(tmpdir(),'swolecat-maven-inventory-'));
const sha=(algorithm,b)=>createHash(algorithm).update(b).digest('hex');
const add=async(group,module,version,file,content)=>{
 const dir=join(root,group,module,version,sha('sha1',content));
 await mkdir(dir,{recursive:true});await writeFile(join(dir,file),content);
 return join(dir,file);
};
try{
 await assert.rejects(()=>inventoryMavenCache(root),/Empty Gradle Maven inventory/);
 const first=await add('org.example','lib','1.0','lib-1.0.jar','fixture jar');
 await add('com.example','app','2.0','app-2.0.pom','fixture pom');
 const candidate=await inventoryMavenCache(root);
 assert.equal(candidate.artifactCount,2);
 assert.equal(candidate.independentlyVerified,false);
 assert.equal(candidate.artifacts[0].group,'com.example');
 assert.equal(candidate.artifacts[1].sha256,sha('sha256','fixture jar'));
 assert.deepEqual(await inventoryMavenCache(root),candidate);
 const {inventorySha256,...payload}=candidate;
 assert.equal(inventorySha256,sha('sha256',JSON.stringify(payload)));
 await writeFile(first,'tampered');
 await assert.rejects(()=>inventoryMavenCache(root),/cache identity mismatch/);
 await writeFile(first,'fixture jar');
 const duplicate=await add('org.example','lib','1.0','lib-1.0.jar','other jar');
 await assert.rejects(()=>inventoryMavenCache(root),/Conflicting duplicate/);
 await rm(join(duplicate,'..'),{recursive:true});
 const link=join(root,'linked.group');
 await symlink(join(root,'org.example'),link);
 await assert.rejects(()=>inventoryMavenCache(root),/Unexpected Gradle Maven cache directory/);
 await rm(link);
 const rootLink=root+'-link';
 await symlink(root,rootLink);
 try{await assert.rejects(()=>inventoryMavenCache(rootLink),/Unexpected Gradle Maven cache root/);}
 finally{await rm(rootLink);}
 assert.deepEqual(await inventoryMavenCache(root),candidate);
 // Gradle cache keys may omit leading zeroes; both canonical representations
 // must give identical content evidence, never accept a mismatched digest.
 let fixture;
 for(let i=0;i<10000;i++){
  const value='compact fixture '+i;
  if(/^0{2}[1-9a-f]/.test(sha('sha1',value))){fixture=value;break;}
 }
 assert.ok(fixture);
 const full=sha('sha1',fixture),compact=full.replace(/^0+/,'');
 const file=await add('org.compact','lib','1','lib-1.jar',fixture);
 const fullDir=join(file,'..'),versionDir=join(fullDir,'..'),compactDir=join(versionDir,compact);
 const padded=await inventoryMavenCache(root);
 await rename(fullDir,compactDir);
 assert.deepEqual(await inventoryMavenCache(root),padded);
 await writeFile(join(compactDir,'lib-1.jar'),'tampered compact');
 await assert.rejects(()=>inventoryMavenCache(root),/cache identity mismatch/);
 await writeFile(join(compactDir,'lib-1.jar'),fixture);
 const noncanonical=join(versionDir,'0'+compact);
 await rename(compactDir,noncanonical);
 await assert.rejects(()=>inventoryMavenCache(root),/Unexpected Gradle Maven cache directory/);
 await rename(noncanonical,compactDir);
 await add('org.compact','lib','1','lib-1.jar',fixture);
 await assert.rejects(()=>inventoryMavenCache(root),/Conflicting duplicate/);
 await rm(join(root,'org.compact'),{recursive:true});
 assert.deepEqual(await inventoryMavenCache(root),candidate);
 console.log('CONNECTED_MAVEN_INVENTORY_PARSER_PASS (fixture only)');
}finally{await rm(root,{recursive:true,force:true});}
