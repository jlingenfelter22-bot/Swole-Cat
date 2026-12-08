import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {chromium} from 'playwright';
import {createGuardedCoreBoot,CORE_WRITER_LOCK} from '../src/connected/core-writer-bootstrap.mjs';
// Fault injection independent of Chromium.
let starts=0,installs=0;
const noLocks=createGuardedCoreBoot({locks:null,installGuard(){installs++},startCore(){starts++}});
assert.equal(await noLocks.boot(),'unsupported');assert.equal(starts,0);assert.equal(installs,0);
await assert.rejects(noLocks.boot());
const busy=createGuardedCoreBoot({locks:{request(name,options,cb){assert.equal(name,CORE_WRITER_LOCK);assert.equal(options.ifAvailable,true);return Promise.resolve(cb(null))}},installGuard(){installs++},startCore(){starts++}});
assert.equal(await busy.boot(),'writer-busy');assert.equal(starts,0);assert.equal(installs,0);
const root=process.cwd(),index=await fs.readFile('www/index.html','utf8');
const shell=index.replace('<script src="./app.js"></script>','<script type="module" src="/dev/connected/guarded-core-preview.mjs"></script>');
assert.notEqual(shell,index);assert(!shell.includes('<script src="./app.js"></script>'));
const server=http.createServer(async(req,res)=>{
 try{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/www/guarded-core.html'){res.setHeader('Content-Type','text/html');res.end(shell);return}
  if(!/^\/(www\/|src\/connected\/|dev\/connected\/)/.test(pathname))throw Error('Not fixture resource');
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep))throw Error('Outside fixture');
  const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));
 }catch{res.statusCode=404;res.end('Not found')}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser,context;
try{
 browser=await chromium.launch({headless:true});
 context=await browser.newContext({serviceWorkers:'block'});
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 const open=async()=>{
  const p=await context.newPage();p.on('dialog',d=>d.accept());
  await p.goto(origin+'/www/guarded-core.html');
  await p.waitForFunction(()=>!!window.guardedCoreStatus);
  return p;
 };
 const p=await open();assert.equal(await p.evaluate(()=>guardedCoreStatus),'ready');
 await p.evaluate(()=>{state.ui.onboardingDone=true;state.profile.name='Guarded fixture';if(!save())throw Error('fixture save failed')});
 const raw=await p.evaluate(()=>localStorage.getItem('overload_v3'));
 assert.equal(JSON.parse(raw).profile.name,'Guarded fixture');
 const q=await open();assert.equal(await q.evaluate(()=>guardedCoreStatus),'writer-busy');
 assert.equal(await q.evaluate(()=>typeof window.SwoleCatRuntime),'undefined');
 assert.equal(await q.evaluate(()=>localStorage.getItem('overload_v3')),raw);
 assert.match(await q.getByRole('status').textContent(),/Swole Cat is already open/);
 await q.close();await p.close();
 const r=await open();assert.equal(await r.evaluate(()=>guardedCoreStatus),'ready');
 assert.equal(await r.evaluate(()=>state.profile.name),'Guarded fixture');
 assert.equal(await r.evaluate(()=>JSON.parse(localStorage.getItem('overload_v3')).profile.name),'Guarded fixture');
 await r.close();
 const unsupported=await context.newPage();
 await unsupported.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
 await unsupported.goto(origin+'/www/guarded-core.html');await unsupported.waitForFunction(()=>!!window.guardedCoreStatus);
 assert.equal(await unsupported.evaluate(()=>guardedCoreStatus),'unsupported');
 assert.equal(await unsupported.evaluate(()=>typeof window.SwoleCatRuntime),'undefined');
 assert.equal(await unsupported.evaluate(()=>JSON.parse(localStorage.getItem('overload_v3')).profile.name),'Guarded fixture');
 console.log('CONNECTED_GUARDED_CORE_WRITER_BROWSER_PASS');
}finally{
 await context?.close().catch(()=>{});await browser?.close().catch(()=>{});await new Promise(resolve=>server.close(resolve));
}
