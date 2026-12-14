// Read-only Gradle template requirements; not execution or approval.
export function inspectAndroidToolchain({wrapper,variables,buildGradle}){
  const distribution=wrapper.split(/\r?\n/).filter(line=>line.startsWith('distributionUrl='));
  if(distribution.length!==1)throw Error('Unexpected Gradle distribution declaration');
  const distributionUrl=distribution[0].slice('distributionUrl='.length).replaceAll('\\:',':');
  if(!/^https:\/\/services\.gradle\.org\/distributions\/gradle-[0-9]+(?:\.[0-9]+){1,2}-(?:bin|all)\.zip$/.test(distributionUrl))throw Error('Unexpected Gradle distribution URL');
  const wrapperChecksum=wrapper.split(/\r?\n/).filter(line=>line.startsWith('distributionSha256Sum='));
  if(wrapperChecksum.length>1||wrapperChecksum.some(line=>!/^distributionSha256Sum=[a-f0-9]{64}$/.test(line)))throw Error('Invalid Gradle distribution checksum declaration');
  const sdk={};
  for(const field of ['minSdkVersion','compileSdkVersion','targetSdkVersion']){
   const matches=[...variables.matchAll(new RegExp('^\\s*'+field+'\\s*=\\s*([0-9]+)\\s*$','gm'))];
   if(matches.length!==1)throw Error('Unexpected SDK requirement: '+field);
   sdk[field]=Number(matches[0][1]);
  }
  const agp=[...buildGradle.matchAll(/com\.android\.tools\.build:gradle:([0-9]+(?:\.[0-9]+){1,2})['"]/g)];
  if(agp.length!==1)throw Error('Unexpected Android Gradle plugin declaration');
  return Object.freeze({distributionUrl,distributionSha256Sum:wrapperChecksum[0]?.split('=')[1]??null,androidGradlePlugin:agp[0][1],...sdk});
}
