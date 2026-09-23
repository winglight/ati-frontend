import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import ExecutionSettingsEditor from './ExecutionSettingsEditor';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const globalSettings = {
  defaults: { entryOrderType: 'MKT', exitOrderType: 'MKT', timeInForce: 'BROKER_DEFAULT', limitOffsetTicks: 0, quoteMaxAgeSeconds: 5, marketFallback: false },
  quoteAgeCeilingSeconds: 30, allowMarketFallback: false, requestTimeoutSeconds: 10
};
const account = { preferences: {}, assetRules: [] };
const globalResponse = { revision: 3, settings: globalSettings, defaults: globalSettings, defaultsVersion: 'execution.v1' };
const accountResponse = { revision: 7, settings: account, defaults: account, defaultsVersion: 'execution.v1', accountId: 'B', global: globalResponse };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const originalFetch = globalThis.fetch;
const requests: Array<{ url: string; method: string; body?: { revision: number; settings: unknown } }> = [];

try {
  globalThis.fetch = async (url, options) => {
    const body = options?.body ? JSON.parse(String(options.body)) : undefined;
    requests.push({ url: String(url), method: options?.method ?? 'GET', body });
    return reply(options?.method === 'PUT' ? { revision: 8, settings: body.settings } : accountResponse);
  };
  let dirty = false;
  const view = render(<ExecutionSettingsEditor profileId="viewed-B" token="test" readOnly={false} onDirtyChange={value => { dirty = value; }} />);
  await waitFor(() => assert(view.getByLabelText('Override Entry order')));
  assert.equal(view.queryByLabelText('Entry order'), null, 'inherited preferences are not editable until explicitly overridden');
  fireEvent.click(view.getByLabelText('Override Entry order'));
  fireEvent.change(view.getByLabelText('Entry order'), { target: { value: 'LMT' } });
  assert(dirty);
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => assert.equal(dirty, false));
  assert(requests.every(request => request.url.includes('/broker-accounts/viewed-B/order-settings')));
  assert.deepEqual(requests[1].body, { revision: 7, settings: { preferences: { entryOrderType: 'LMT' }, assetRules: [] } });
  fireEvent.click(view.getByLabelText('Override Entry order'));
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => assert.equal(requests.length, 3));
  assert.deepEqual(requests[2].body, { revision: 8, settings: account });
  cleanup();

  globalThis.fetch = async (_url, options) => options?.method === 'PUT' ? reply({ detail: 'Execution settings changed; reload before saving' }, 412) : reply(globalResponse);
  const stale = render(<ExecutionSettingsEditor token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(stale.getByLabelText('Request timeout (seconds)')));
  fireEvent.change(stale.getByLabelText('Request timeout (seconds)'), { target: { value: '25' } });
  fireEvent.submit(stale.container.querySelector('form')!);
  await waitFor(() => assert(stale.getByRole('alert').textContent?.includes('reload before saving')));
  assert.equal((stale.getByLabelText('Request timeout (seconds)') as HTMLInputElement).value, '25', 'conflict keeps the unsaved draft');
  cleanup();

  let resolveA: ((response: Response) => void) | undefined;
  globalThis.fetch = async url => String(url).includes('slow-A') ? new Promise<Response>(resolve => { resolveA = resolve; }) : reply({ ...accountResponse, settings: { ...account, preferences: { entryOrderType: 'LMT' } } });
  const switched = render(<ExecutionSettingsEditor profileId="slow-A" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(resolveA));
  switched.rerender(<ExecutionSettingsEditor profileId="fast-B" token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert.equal((switched.getByLabelText('Entry order') as HTMLSelectElement).value, 'LMT'));
  await act(async () => { resolveA?.(reply(accountResponse)); });
  assert.equal((switched.getByLabelText('Entry order') as HTMLSelectElement).value, 'LMT');
  cleanup();

  globalThis.fetch = async () => reply({ detail: 'Unavailable' }, 503);
  const failed = render(<ExecutionSettingsEditor token="test" readOnly={false} onDirtyChange={() => {}} />);
  await waitFor(() => assert(failed.getByRole('alert')));
  assert.equal(failed.queryByText('Save settings'), null);
  assert.equal(failed.queryByLabelText('Entry order'), null);
  cleanup();
} finally { globalThis.fetch = originalFetch; cleanup(); }
