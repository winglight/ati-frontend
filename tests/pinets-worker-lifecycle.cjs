const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const ts = require(process.env.TYPESCRIPT_PATH || 'typescript');
const file = path.resolve(__dirname, '../src/features/indicators/pinets/pinetsWorkerClient.ts');
const out = file.replace(/\.ts$/, '.test-build.mjs');
fs.writeFileSync(out, ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
class WorkerFixture {
  static all = [];
  listeners = new Set(); requests = []; terminated = false;
  constructor() { WorkerFixture.all.push(this); }
  addEventListener(type, fn) { assert.equal(type,'message'); this.listeners.add(fn); }
  removeEventListener(type, fn) { this.listeners.delete(fn); }
  postMessage(request) { this.requests.push(request); }
  terminate() { this.terminated = true; }
  finish(ok=true) { for(const fn of [...this.listeners]) fn({data:{requestId:this.requests.at(-1).requestId,ok,diagnostics:ok?[]:['real compile error']}}); }
}
const timers = new Map();let next=0;
global.Worker = WorkerFixture;
global.window = {setTimeout(fn){timers.set(++next,fn);return next;},clearTimeout(id){timers.delete(id);}};
(async()=>{
 const {PineTsWorkerClient} = await import(pathToFileURL(out).href);
 const client=new PineTsWorkerClient();
 for(let i=0;i<120;i++) { client.cancelPending();const p=client.compile('fixture','1m');WorkerFixture.all.at(-1).finish();await p; }
 assert.equal(WorkerFixture.all.length,1,'120 completed tick refreshes must reuse one worker');
 assert.equal(WorkerFixture.all[0].terminated,false);assert.equal(timers.size,0);
 const failed=client.compile('bad','1m');WorkerFixture.all.at(-1).finish(false);assert.deepEqual((await failed).diagnostics,['real compile error']);
 const p=client.compile('pending','5m').catch(e=>e);client.cancelPending();assert.equal((await p).message,'Indicator request superseded');
 assert.equal(WorkerFixture.all[0].terminated,true);assert.equal(WorkerFixture.all[0].listeners.size,0);
 const timed=client.compile('timeout','5m').catch(e=>e);[...timers.values()][0]();assert.equal((await timed).message,'PineTS execution timed out');
 const again=client.compile('recover','1d');WorkerFixture.all.at(-1).finish();await again;
 assert.equal(WorkerFixture.all.length,3);client.cancelPending();assert.equal(WorkerFixture.all.at(-1).terminated,false);
 client.dispose();assert(WorkerFixture.all.every(w=>w.terminated));assert.equal(timers.size,0);
 console.log('PineTS lifecycle: 120 idle ticks, real errors, pending cancel, timeout recovery, dispose passed');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.unlinkSync(out));
