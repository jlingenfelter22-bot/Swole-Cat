// Derive an explicitly smaller Lab-only npm input, never edit package.json.
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export function createMinimalNativePackage(pkg){
 if(pkg.name!=='swole-cat'||pkg.private!==true||pkg.devDependencies?.['@capacitor/cli']!=='8.5.2'||pkg.devDependencies?.['@capacitor/assets']!=='3.0.5'||Object.keys(pkg.devDependencies).length!==2||pkg.dependencies?.['@capacitor/android']!=='8.5.2'||pkg.dependencies?.['@capacitor/core']!=='8.5.2')throw Error('Unexpected native dependency inputs');
 if(Object.values(pkg.dependencies).some(v=>typeof v!=='string'||!/^\d+\.\d+\.\d+$/.test(v)))throw Error('Unpinned native dependency');
 return {name:pkg.name,version:pkg.version,private:true,engines:structuredClone(pkg.engines),swoleCat:structuredClone(pkg.swoleCat),dependencies:structuredClone(pkg.dependencies),devDependencies:{'@capacitor/cli':pkg.devDependencies['@capacitor/cli']}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [source,destination]=process.argv.slice(2);if(!source||!destination)throw Error('Expected source and new candidate destination');
 await writeFile(destination,JSON.stringify(createMinimalNativePackage(JSON.parse(await readFile(source,'utf8'))),null,2)+'\n',{flag:'wx'});
}
