import assert from 'node:assert/strict';
import { fetchSpecPerformanceSummary, fetchSpecDeploymentPerformanceList, fetchSpecDeploymentPerformance, fetchSpecPackagePerformance } from './specApi';
const originalFetch=globalThis.fetch;
const pending: Array<(value: unknown)=>void> = [];
globalThis.fetch=async()=>new Promise<Response>(resolve=>pending.push(value=>resolve(new Response(JSON.stringify(value)))));
try {
  const reads=[()=>fetchSpecPerformanceSummary('same-token'),()=>fetchSpecDeploymentPerformanceList('same-token'),
    ()=>fetchSpecDeploymentPerformance('same-token',1),()=>fetchSpecPackagePerformance('same-token',1)];
  for (const read of reads) {
    pending.length=0;
    const oldAccount=read();
    const newAccount=read();
    assert.equal(pending.length,2,'Account-sensitive reads must not reuse an earlier account request');
    pending[1]({account:'new'});
    assert.deepEqual(await newAccount,{account:'new'});
    pending[0]({account:'old'});
    assert.deepEqual(await oldAccount,{account:'old'});
  }
} finally {globalThis.fetch=originalFetch;}
