// Execute the actual classic-script provider in a minimal VM runtime.
// No SDK loading, live network, or authentication storage access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const url='https://fixture.invalid',key='sb_publishable_fixture';
let owner=a,config={configured:true,provider:'supabase',supabaseUrl:url,supabasePublishableKey:key},reads=0,hook=null;
const services={cloudConfig:{read:()=>config},identity:{snapshot:()=>({status:'signed_in',signedIn:true,configured:true,providerReady:true,user:{id:owner}})}};
const runtime={events:new EventTarget(),getService:n=>services[n],registerService(n,s){services[n]=s;return s}};
const context=vm.createContext({URL,window:{location:{href:'https://app.invalid/'}},SwoleCatRuntime:runtime,isNativeApp:()=>false,console,fixtureClient:{supabaseUrl:url,supabaseKey:key,auth:{async getSession(){reads++;if(hook)await hook();return {data:{session:{user:{id:owner,email:'private@example.test'},access_token:'fixture-token',refresh_token:'never-copy'}}}}}}});
vm.runInContext(readFileSync(new URL('../src/js/10c-supabase-auth-provider.js',import.meta.url),'utf8'),context);
const read=services.identityProviderLoader.readConnectedSession;
const request={ownerId:a,providerUrl:url,publishableKey:key};
await assert.rejects(read(request));assert.equal(reads,0);
vm.runInContext('swoleCatSupabaseClient=fixtureClient',context);
assert.equal(JSON.stringify(await read(request)),JSON.stringify({user:{id:a},access_token:'fixture-token'}));
const baseline=reads;
await assert.rejects(read({...request,providerUrl:'https://other.invalid'}));assert.equal(reads,baseline);
await assert.rejects(read({...request,ownerId:b}));assert.equal(reads,baseline);
await assert.rejects(read({...request,publishableKey:'sb_secret_wrong'}));assert.equal(reads,baseline);
hook=async()=>{owner=b};await assert.rejects(read(request));assert.equal(reads,baseline+1);
owner=a;hook=null;config={...config,supabasePublishableKey:'sb_publishable_changed'};await assert.rejects(read(request));assert.equal(reads,baseline+1);
console.log('CONNECTED_EXISTING_AUTH_SESSION_READER_PASS');
