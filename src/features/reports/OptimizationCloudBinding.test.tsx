import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import i18n from '@i18n';
import type { LicenseSnapshot } from '@services/licenseApi';
import OptimizationReports from './OptimizationReports';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const originalFetch = globalThis.fetch;
const originalLanguage = i18n.language;
const calls: Array<{ path: string; method: string }> = [];
const period = { grain: 'month' as const, anchorDate: '2026-10-16' };
const unbound: LicenseSnapshot = {
  license_state: 'inactive', onboarding_reason: 'cloud_membership_unbound',
  environment_id: null, install_id: 'PRIVATE_INSTALL', machine_fingerprint_hash: 'PRIVATE_FINGERPRINT',
  activation_required: true, activation_session_id: 'PRIVATE_ACTIVATION',
  allowed_services: [], service_policies: {}, available_plans: [],
  subscription: { status: 'expired', plan_code: null, billing_interval: 'monthly', trial_days: 0,
    trial_ends_at: null, current_period_end: null, auto_convert_to_billing_interval: 'monthly' }
};
globalThis.fetch = async (input, init) => {
  const path = new URL(String(input), 'http://localhost').pathname;
  calls.push({ path, method: init?.method ?? 'GET' });
  if (init?.method && init.method !== 'GET') throw new Error('No mutations expected');
  if (!['/spec/reports/v2/optimization', '/spec/reports/v2/optimization/strategies'].includes(path)) {
    throw new Error(`Unexpected request: ${path}`);
  }
  return new Response(JSON.stringify({ items: [] }));
};
try {
  await act(async () => { await i18n.changeLanguage('en'); });
  const view = render(<OptimizationReports token="test" period={period} />);
  await act(async () => { await Promise.resolve(); });
  assert(calls.length === 0, 'Hidden cloud route does not load cloud reports');
  assert(!view.queryByRole('region', { name: 'Cached Cloud binding' }), 'Default local route does not show binding prompts');
  assert(view.getByRole('button', { name: /^Local manual selection/ }).getAttribute('aria-pressed') === 'true', 'Local route remains default and ungated');
  fireEvent.click(view.getByRole('button', { name: /^Cloud Studio research/ }));
  await waitFor(() => assert(calls.length === 2, 'Selecting cloud loads the two report resources'));
  const panel = () => within(view.getByRole('region', { name: 'Cached Cloud binding' }));
  const status = () => panel().getByRole('status').textContent;
  assert(status()?.includes('unknown'), 'Omitted snapshot means unknown, not unbound');
  const checkBoundaries = (): void => {
    assert(panel().getByText(/not verified in real time/), 'Cache is explicitly not live validation');
    assert(panel().getByText(/does not prove an active connection, valid membership, or research eligibility/), 'Binding is not membership or research proof');
    assert(panel().getByRole('link').getAttribute('href') === '/onboarding', 'Setup is a clean user-operated link without account data');
    assert(!(view.getByRole('button', { name: /^Local manual selection/ }) as HTMLButtonElement).disabled, 'Local route remains available regardless of cache');
    assert(!view.container.innerHTML.includes('PRIVATE_'), 'No identifiers, error detail, or credentials are rendered');
  };
  checkBoundaries();
  view.rerender(<OptimizationReports token="test" period={period} licenseSnapshot={unbound} />);
  assert(status()?.startsWith('No Cloud binding record'), 'A present unbound snapshot is distinct from unknown');
  checkBoundaries();
  // Each previously supported binding marker is a cached record, even with expired membership.
  for (const marker of [
    { environment_id: 'PRIVATE_ENVIRONMENT' },
    { runtime_lease: { user_id: 'PRIVATE_USER', expires_at: '2000-01-01T00:00:00Z' } },
    { cloud_authorization: { enabled: true, gateway_url: 'PRIVATE_GATEWAY', last_error: 'PRIVATE_ERROR' } },
    { cloud_authorization: { environment_id: 'PRIVATE_CLOUD_ENVIRONMENT' } }
  ]) {
    view.rerender(<OptimizationReports token="test" period={period} licenseSnapshot={{ ...unbound, ...marker }} />);
    assert(status() === 'The cache contains a Cloud binding record.', 'Cached markers show a record without asserting validity');
    checkBoundaries();
  }
  view.rerender(<OptimizationReports token="test" period={period} licenseSnapshot={null} />);
  assert(status()?.includes('unknown'), 'Cleared snapshot immediately returns to unknown');
  fireEvent.click(view.getByRole('button', { name: /^Cloud Studio research/ }));
  assert(!(view.getByRole('button', { name: 'Assess strategies' }) as HTMLButtonElement).disabled, 'Unknown cache does not gate existing cloud report controls');
  assert(panel().getByRole('link').getAttribute('href') === '/onboarding', 'Manual setup remains available on cloud route');
  fireEvent.click(view.getByRole('button', { name: /^Local manual selection/ }));
  assert(!view.queryByRole('region', { name: 'Cached Cloud binding' }), 'Returning to local removes the cloud setup prompt');
  fireEvent.click(view.getByRole('button', { name: /^Cloud Studio research/ }));
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  const chinese = within(view.getByRole('region', { name: 'Cloud 绑定缓存' }));
  assert(chinese.getByRole('status').textContent?.includes('未知'), 'Unknown status is localized');
  assert(chinese.getByText(/未经实时验证/), 'Localized cache warning stays explicit');
  await act(async () => { await Promise.resolve(); });
  await waitFor(() => assert(calls.length === 4, 'Returning to cloud refreshes its two report resources'));
  assert(calls.every(call => call.method === 'GET'), 'Cached status and navigation never bind or mutate automatically');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
  await i18n.changeLanguage(originalLanguage);
}
console.log('Cached Cloud binding status, privacy, manual setup and no-request boundaries passed');
