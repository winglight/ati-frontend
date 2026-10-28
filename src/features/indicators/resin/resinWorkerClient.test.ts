import { ResinWorkerClient } from './resinWorkerClient';
const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
class WorkerFixture {
  static all: WorkerFixture[] = [];
  terminated = false;
  listeners = new Set<(event: MessageEvent) => void>();
  requests: Array<{requestId: number}> = [];
  constructor() { WorkerFixture.all.push(this); }
  addEventListener(_type: string, listener: (event: MessageEvent) => void) { this.listeners.add(listener); }
  removeEventListener(_type: string, listener: (event: MessageEvent) => void) { this.listeners.delete(listener); }
  postMessage(request: {requestId: number}) { this.requests.push(request); }
  terminate() { this.terminated = true; }
  finish() { const request = this.requests[this.requests.length - 1]!; for (const listener of [...this.listeners]) listener({data:{...request,ok:true,diagnostics:[]}} as MessageEvent); }
}
const oldWorker=globalThis.Worker;
globalThis.Worker=WorkerFixture as unknown as typeof Worker;
const client=new ResinWorkerClient();
try {
  for(let n=0;n<10;n++) {
    client.cancelPending();
    const pending=client.compile('fixture','1m');
    WorkerFixture.all[WorkerFixture.all.length - 1]!.finish();await pending;
  }
  assert(WorkerFixture.all.length===1,'completed worker must survive consecutive chart tick cancellations');
  assert(!WorkerFixture.all[0].terminated,'idle cancellation must not terminate worker');
  assert(WorkerFixture.all[0].listeners.size===0,'completed requests release listeners');
  const pending=client.compile('pending','1m').catch(error=>error);
  client.cancelPending();
  assert((await pending).message==='Indicator request superseded','real pending work still cancels');
  assert(WorkerFixture.all[0].terminated,'synchronous pending work needs termination');
  const resumed=client.compile('resume','1m');WorkerFixture.all[WorkerFixture.all.length - 1]!.finish();await resumed;
  assert(WorkerFixture.all.length===2,'new worker only after actual pending cancellation');
} finally {client.dispose();globalThis.Worker=oldWorker;}
assert(WorkerFixture.all.every(worker=>worker.terminated),'dispose releases all created workers');
console.log('Resin worker reuse, real pending cancellation and unmount disposal passed');
