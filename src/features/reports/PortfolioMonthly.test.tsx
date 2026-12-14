import { useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import PortfolioMonthly from './PortfolioMonthly';

function Harness() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>月报</button>
    {open && <PortfolioMonthly token="test-token" onClose={() => setOpen(false)}/>}
  </>;
}

const requests: Array<{ url: string; signal?: AbortSignal | null }> = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  requests.push({ url, signal: init?.signal });
  const data = url.endsWith('/LIVE') ? { status: 'READY', report: {
    revision: 2, planned_days: 1, incomplete_days: 1, missing_operating_cost_days: 1,
    known_net: '125', average_net: null, average_after_all_costs: null, meets_target: null,
    days: [{ day: '2026-11-30', trading: { known_net: '125', net: null }, operating_cost: null, after_all_costs: null }],
  } } : { status: 'SCOPE_REQUIRED', report: null };
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
};

try {
  const view = render(<Harness/>);
  const trigger = view.getByRole('button', { name: '月报' });
  if (requests.length) throw new Error('A closed dialog must not fetch the portfolio');
  trigger.focus();
  fireEvent.click(trigger);
  await waitFor(() => view.getByText('该月份尚未冻结账户、策略版本和交易日范围。'));
  if (!/^\/api\/portfolio\/monthly\/\d{4}-\d{2}-01\/PAPER$/.test(new URL(requests[0].url, 'https://local.test').pathname)) {
    throw new Error('Portfolio requests must pass through the production API gateway');
  }
  fireEvent.change(view.getByLabelText('报告账户环境'), { target: { value: 'LIVE' } });
  if (requests.some(request => request.url.endsWith('/LIVE'))) throw new Error('Draft filters must not issue requests');
  fireEvent.click(view.getByRole('button', { name: '读取月报' }));
  await waitFor(() => view.getByRole('table', { name: '逐日损益' }));
  if (!view.getAllByText('待定').length || !view.getByText(/已知交易净额.*125/)) {
    throw new Error('Partial evidence must keep its subtotal and leave full amounts pending');
  }
  fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => {
    if (view.queryByRole('dialog') || document.activeElement !== trigger) throw new Error('Dialog did not restore focus');
  });
  if (requests.length !== 2 || requests.some(request => !request.signal?.aborted)) {
    throw new Error('Only the initial read and explicit refresh may fetch the portfolio');
  }
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
