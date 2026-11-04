import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import MobileCalendarTradesDialog from './MobileCalendarTradesDialog';
import type { PnLCalendarDayAggregate } from '@services/pnlCalendarApi';
import fixture from './pnl-calendar/fixtures/round-100-split.json';
const originalFetch=globalThis.fetch;
const day=fixture.days[0];
let calls=0, signal:AbortSignal|null|undefined;
globalThis.fetch=async (_input,init)=>{calls++;signal=init?.signal;return new Response(JSON.stringify({...fixture,trades:fixture.trades,date:day.date,symbol:day.groups[0].symbol}));};
function Harness(){const [open,setOpen]=useState(false);return <><button onClick={()=>setOpen(true)}>Open date</button>{open&&<MobileCalendarTradesDialog date={day.date} day={day as unknown as PnLCalendarDayAggregate} token="fixture" onClose={()=>setOpen(false)} />}</>;}
try {
  const view=render(<Harness/>);assert.equal(calls,0);
  const trigger=view.getByRole('button',{name:'Open date'});trigger.focus();fireEvent.click(trigger);
  await waitFor(()=>assert.equal(view.getAllByRole('row').length,2));
  assert.equal(calls,1,'One detail request per unique symbol');
  assert(view.getByText('QQQ'));assert(view.getByText('100'),'Split matches from one actual round combine to one quantity');
  assert(view.getByRole('columnheader',{name:'策略'}));
  fireEvent.click(view.getByText('QQQ'));assert(view.getByRole('dialog'));
  fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);
  assert.equal(signal?.aborted,true);assert.equal(document.activeElement,trigger);
} finally {cleanup();globalThis.fetch=originalFetch;}
