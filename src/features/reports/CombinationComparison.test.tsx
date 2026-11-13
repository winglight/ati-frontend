import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import CombinationComparison from './CombinationComparison';
import type {Combination} from './reportsApi';

const assert=(value:unknown,message:string)=>{if(!value)throw new Error(message);};
const originalFetch=globalThis.fetch;
const items=[1,2].map(id=>({comboId:`combo-${id}`,screenerName:'Small Cap',strategyName:`Template ${id}`,versionLabel:'v1',currency:'USD'} as Combination));
let requests=0,signal:AbortSignal|undefined;
globalThis.fetch=async(_input,init)=>{requests++;signal=init?.signal??undefined;
  return new Response(JSON.stringify({comparable:false,differences:[],commonDates:[],excludedDates:[],items:[]}));};
try {
  const view=render(<CombinationComparison token="test-token" items={items}/>);
  assert(requests===0,'Closed comparison does not load details');
  fireEvent.click(view.getByRole('button',{name:'横向对比'}));
  assert(requests===0,'Opening comparison does not issue a calculation or fetch history');
  assert((view.getByRole('button',{name:'比较所选组合'}) as HTMLButtonElement).disabled,'At least two distinct combinations are required');
  fireEvent.click(view.getByRole('button',{name:'全选'}));
  fireEvent.click(view.getByRole('button',{name:'比较所选组合'}));
  await waitFor(()=>assert(view.queryByText('尚无筛选证据一致的共同完整交易日。'),'Missing evidence is not displayed as zero performance'));
  assert(requests===1,'Only the explicit compare action issues the read request');
  fireEvent.click(view.getByRole('button',{name:'清空'}));
  assert(signal?.aborted,'Changing selection invalidates prior request');
  assert(!view.queryByText('尚无筛选证据一致的共同完整交易日。'),'Changing selection clears stale comparison');
} finally {cleanup();globalThis.fetch=originalFetch;}
