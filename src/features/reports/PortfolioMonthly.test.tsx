import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter, useLocation } from 'react-router-dom';
import ReportsPage from './ReportsPage';

const initialState = {
  auth: { token: 'test-token', user: { roles: ['admin'] } },
  license: { snapshot: null },
  brokerRuntime: {
    profiles: [{ profileId: 'configured-broker', brokerAccountId: 'first-account' }],
    activeProfileId: 'configured-broker',
  },
};
const store = configureStore({ reducer: (state = initialState, action: { type: string }) => {
  if (action.type !== 'switch-account') return state;
  return { ...state, brokerRuntime: {
    ...state.brokerRuntime, profiles: [{ profileId: 'configured-broker', brokerAccountId: 'next-account' }],
  } };
} });

function Location() {
  return <output data-testid="location">{useLocation().search}</output>;
}

const harness = (initialEntry = '/reports') => (
  <Provider store={store}><MemoryRouter initialEntries={[initialEntry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <ReportsPage/><Location/>
  </MemoryRouter></Provider>
);

const requests: Array<{ url: string; signal?: AbortSignal | null }> = [];
const originalFetch = globalThis.fetch;
const originalSocket = globalThis.WebSocket;
globalThis.WebSocket = class extends EventTarget {
  readyState = 0;
  close() { this.readyState = 3; }
} as unknown as typeof WebSocket;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (!url.includes('/portfolio/monthly/')) return Response.json({ detail: 'Fixture account unavailable' }, { status: 503 });
  requests.push({ url, signal: init?.signal });
  const brokerAccount = store.getState().brokerRuntime.profiles[0].brokerAccountId;
  const data = url.endsWith('/2001-10-01') && brokerAccount === 'first-account' ? { status: 'READY', report: {
    revision: 2, planned_days: 1, incomplete_days: 1, missing_operating_cost_days: 1,
    known_net: '125', average_net: null, average_after_all_costs: null, meets_target: null,
    days: [{ day: '2026-11-30', trading: { known_net: '125', net: null }, operating_cost: null, after_all_costs: null }],
  } } : { status: 'SCOPE_REQUIRED', report: null };
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
};

try {
  const view = render(harness());
  const trigger = view.getByRole('tab', { name: '组合月报' });
  const tabs = view.getAllByRole('tab');
  if (tabs.length !== 4 || tabs[3] !== trigger) throw new Error('The portfolio is the fourth report tab');
  if (requests.length) throw new Error('The account tab must not fetch the portfolio');
  fireEvent.click(trigger);
  await waitFor(() => view.getByText('该月份尚未冻结账户、策略版本和交易日范围。'));
  view.getByRole('tabpanel', { name: '组合月报' });
  if (view.queryByRole('dialog') || trigger.getAttribute('aria-selected') !== 'true' ||
      !view.getByTestId('location').textContent?.includes('tab=portfolio')) {
    throw new Error('The portfolio must render inline with a shareable tab URL');
  }
  if (!/^\/api\/portfolio\/monthly\/\d{4}-\d{2}-01$/.test(new URL(requests[0].url, 'https://local.test').pathname) ||
      view.queryByRole('combobox')) {
    throw new Error('Portfolio must load the current broker automatically through the API gateway');
  }
  fireEvent.change(view.getByLabelText('报告月份'), { target: { value: '2001-10' } });
  if (Number(requests.length) !== 1) throw new Error('Draft filters must not issue requests');
  fireEvent.click(view.getByRole('button', { name: '读取月报' }));
  await waitFor(() => view.getByRole('table', { name: '逐日损益' }));
  if (!view.getAllByText('待定').length || !view.getByText(/已知交易净额.*125/)) {
    throw new Error('Partial evidence must keep its subtotal and leave full amounts pending');
  }
  act(() => { store.dispatch({ type: 'switch-account' }); });
  await view.findByText('该月份尚未冻结账户、策略版本和交易日范围。');
  if (view.queryByRole('table', { name: '逐日损益' }) || requests[2].url !== requests[1].url) {
    throw new Error('Changing the current account reloads the month and removes the previous account report');
  }
  fireEvent.click(tabs[0]);
  await waitFor(() => {
    if (view.queryByRole('table', { name: '逐日损益' })) throw new Error('Leaving the report must remove its content');
  });
  if (Number(requests.length) !== 3 || requests.some(request => !request.signal?.aborted)) {
    throw new Error('Portfolio requests must follow the month or active broker and abort when superseded');
  }
  view.unmount();
  const direct = render(harness('/reports?tab=portfolio'));
  await direct.findByText('该月份尚未冻结账户、策略版本和交易日范围。');
  if (direct.getByRole('tab', { name: '组合月报' }).getAttribute('aria-selected') !== 'true') {
    throw new Error('The portfolio link must restore its selected tab');
  }
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalSocket;
}
