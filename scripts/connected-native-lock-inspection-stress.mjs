import assert from 'node:assert/strict';
import {inspectNativeLock} from '../dev/connected/native-lock-inspection.mjs';
const pkg={name:'fixture',version:'1.0.0',dependencies:{alpha:'1.2.3'},devDependencies:{beta:'2.3.4'}};
const item=version=>({version,resolved:'https://registry.npmjs.org/fixture/-/fixture-'+version+'.tgz',integrity:'sha512-YWJjZA=='});
const lock={name:pkg.name,version:pkg.version,lockfileVersion:3,packages:{'':structuredClone(pkg),'node_modules/alpha':item('1.2.3'),'node_modules/beta':{...item('2.3.4'),hasInstallScript:true},'node_modules/alpha/node_modules/gamma':{...item('3.0.0'),optional:true,integrity:'sha1-YWJjZA=='}}};
assert.deepEqual(inspectNativeLock(pkg,lock),{directDependencies:2,lockedPackages:3,optionalPackages:1,legacyIntegrity:1,packagesWithInstallScripts:1});
for(const mutate of [
 x=>x.lockfileVersion=2,
 x=>x.packages[''].dependencies.alpha='^1.2.3',
 x=>x.packages['node_modules/alpha'].version='1.2.4',
 x=>x.packages['node_modules/alpha'].resolved='https://unreviewed.invalid/alpha.tgz',
 x=>x.packages['node_modules/alpha'].resolved='https://registry.npmjs.org/alpha.tgz?token=fixture',
 x=>x.packages['node_modules/alpha'].integrity=undefined,
 x=>x.packages['node_modules/alpha'].link=true,
 x=>x.packages['../outside']=item('1.0.0'),
 x=>delete x.packages['node_modules/beta']
]){
 const copy=structuredClone(lock);mutate(copy);assert.throws(()=>inspectNativeLock(pkg,copy));
}
console.log('CONNECTED_NATIVE_LOCK_INSPECTION_PASS');
