// Inventory actual Maven artifacts resolved into the disposable Gradle cache.
// This is candidate evidence, not independent upstream verification.
import {readdir,lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const sha=(algorithm,bytes)=>createHash(algorithm).update(bytes).digest('hex');
const safeSegment=s=>typeof s==='string'&&s.length>0&&s.length<=240&&s!=='.'&&s!=='..'&&/^[A-Za-z0-9_.+-]+$/.test(s);
const order=(a,b)=>a<b?-1:a>b?1:0;
const cacheDigestName=s=>/^(?:[a-f0-9]{40}|[1-9a-f][a-f0-9]{0,38}|0)$/.test(s);
async function directories(path,validate,level){
 const names=(await readdir(path)).sort(order);
 for(const name of names){
  const stat=await lstat(join(path,name));
  if(!validate(name)||!stat.isDirectory()){
   console.error('CONNECTED_MAVEN_CACHE_SHAPE',JSON.stringify({level,nameLength:name.length,lowerHex:/^[a-f0-9]+$/.test(name),validName:validate(name),directory:stat.isDirectory(),symlink:stat.isSymbolicLink()}));
   throw Error('Unexpected Gradle Maven cache directory');
  }
 }
 return names;
}
export async function inventoryMavenCache(cacheRoot){
 if(!(await lstat(cacheRoot)).isDirectory())throw Error('Unexpected Gradle Maven cache root');
 const artifacts=[],seen=new Set();
 for(const group of await directories(cacheRoot,safeSegment,'group')){
  const groupDir=join(cacheRoot,group);
  for(const module of await directories(groupDir,safeSegment,'module')){
   const moduleDir=join(groupDir,module);
   for(const version of await directories(moduleDir,safeSegment,'version')){
    const versionDir=join(moduleDir,version);
    for(const cacheDigest of await directories(versionDir,cacheDigestName,'digest')){
     const digestDir=join(versionDir,cacheDigest);
     const files=(await readdir(digestDir)).sort(order);
     if(files.length===0)throw Error('Empty Gradle Maven digest directory');
     for(const file of files){
      const path=join(digestDir,file),stat=await lstat(path);
      if(!safeSegment(file)||!stat.isFile()||stat.size<1||stat.size>512*1024*1024)throw Error('Unexpected Gradle Maven artifact');
      const key=[group,module,version,file].join(':');
      if(seen.has(key))throw Error('Conflicting duplicate Maven artifact');
      seen.add(key);
      const bytes=await readFile(path);
      // Gradle's SHA-1 directory is a cache identity, not a trust anchor.
      if(sha('sha1',bytes)!==cacheDigest.padStart(40,'0'))throw Error('Gradle Maven cache identity mismatch');
      artifacts.push({group,module,version,file,bytes:bytes.length,sha256:sha('sha256',bytes)});
      if(artifacts.length>10000)throw Error('Gradle Maven inventory exceeds limit');
     }
    }
   }
  }
 }
 if(!artifacts.length)throw Error('Empty Gradle Maven inventory');
 artifacts.sort((a,b)=>order([a.group,a.module,a.version,a.file].join(':'),[b.group,b.module,b.version,b.file].join(':')));
 const inventory={version:1,source:'disposable-gradle-cache',independentlyVerified:false,artifactCount:artifacts.length,artifacts};
 return Object.freeze({...inventory,inventorySha256:sha('sha256',Buffer.from(JSON.stringify(inventory)))});
}
