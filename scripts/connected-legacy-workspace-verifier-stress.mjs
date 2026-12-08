import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createLegacyWorkspaceVerifier} from '../src/connected/legacy-workspace-verifier.mjs';
const digest=x=>createHash('sha256').update(x).digest('hex');
const owner='account-a',device='device-a',environmentId='fixture',providerUrl='https://fixture.invalid',publishableKey='sb_publishable_fixture';
const projection=['profile','settings','favorites','exercise_preferences','bodyweight','app_state'].map(type=>({type,id:'singleton',hash:digest(type)}));
projection.push({type:'session',id:'a-workout',hash:digest('workout')});
let records=projection.map((x,i)=>({...x,ownerId:owner,seq:i+1,deleted:false})),snapshotDigest=digest('snapshot'),candidateOwner=owner,consent=true,held=true,reads=0,confirmations=0,hook=null;
const service={readConnectedReviewCandidate:()=>({ownerId:candidateOwner,deviceId:device,snapshotDigest,records:structuredClone(projection)}),async readConnectedReviewPage({ownerId,afterSeq,limit}){
 reads++;if(hook)await hook();assert.equal(ownerId,owner);return structuredClone(records.filter(x=>x.seq>afterSeq).slice(0,limit));
}};
const runtime={getService:n=>{assert.equal(n,'cloudSync');return service}};
const verifier=createLegacyWorkspaceVerifier({runtime,environmentId,providerUrl,publishableKey,pageSize:3,maxRecords:20,assertWriter(){if(!held)throw Error('no writer')},async confirmOwnership(c){confirmations++;assert.equal(c.recordCount,7);return consent},makeEvidence:()=> 'review-evidence'});
const request={ownerId:owner,deviceId:device,environmentId,snapshotDigest,lineageId:'lineage',mode:'review',evidenceId:null};
consent=false;await assert.rejects(verifier(request));assert.equal(reads,0);
consent=true;const evidence=await verifier(request);assert.equal(evidence.verified,true);assert.equal(evidence.evidenceId,'review-evidence');assert.equal(reads,3);
const resumed=await verifier({...request,mode:'resume',evidenceId:evidence.evidenceId});assert.equal(resumed.evidenceId,evidence.evidenceId);assert.equal(confirmations,2);
const baseline=structuredClone(records);
records=records.filter(r=>r.id!=='a-workout');await assert.rejects(verifier(request));
records=structuredClone(baseline);records[0].ownerId='foreign';await assert.rejects(verifier(request));
records=structuredClone(baseline);records[0].hash=digest('mismatch');await assert.rejects(verifier(request));
records=structuredClone(baseline);records.push({ownerId:owner,type:'session',id:'extra',seq:8,deleted:false,hash:digest('extra')});await assert.rejects(verifier(request));
records=structuredClone(baseline);records.push({ownerId:owner,type:'session',id:'deleted',seq:8,deleted:true,hash:null});assert.equal((await verifier(request)).verified,true);
records=structuredClone(baseline);hook=async()=>{snapshotDigest=digest('changed')};await assert.rejects(verifier(request));snapshotDigest=request.snapshotDigest;hook=null;
candidateOwner='foreign';const before=reads;await assert.rejects(verifier(request));assert.equal(reads,before);candidateOwner=owner;
held=false;await assert.rejects(verifier(request));held=true;
// Exercise existing production SHA implementation without loading SDK or
// exposing data. Compare exact UTF-8 strings to Node's independent SHA.
const src=readFileSync(new URL('../src/js/10f-cloud-sync.js',import.meta.url),'utf8');
const start=src.indexOf('const SWOLE_CAT_SYNC_TEXT_ENCODER'),end=src.indexOf('function syncHashPayload(',start);
assert(start>=0&&end>start);
const ctx=vm.createContext({TextEncoder,Uint8Array,Uint32Array,Math});
vm.runInContext(src.slice(start,end),ctx);
for(const text of ['', 'abc','workout 🐈 125 lb','x'.repeat(1500000)])assert.equal(ctx.syncSha256HexText(text),digest(text));
console.log('CONNECTED_LEGACY_READ_ONLY_WORKSPACE_REVIEW_PASS');
