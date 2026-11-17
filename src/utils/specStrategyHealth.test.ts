import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setLanguage } from '@i18n';
import type { SpecDeploymentSummary, SpecRuntimeEventSummary, SpecRuntimeLogGroupsResponse } from '@services/specApi';
import { resolveSpecStrategyAlert, specSubscriptionHealth } from './specStrategyHealth';

const deployment: SpecDeploymentSummary = {
  deploymentId: 9, packageId: 1, versionId: 21, deploymentVersion: 1,
  packageKey: 'test', packageName: 'Test', packageType: 'STRATEGY_DEFINITION_PACKAGE',
  versionNo: 21, versionLabel: 'v21', runtimeProfileKey: 'test', status: 'running',
  runId: 'current-run', startedAt: '2026-11-17T12:00:00Z', runtimeState: {},
  subscriptionBindings: ['5m', '1h'].map(timeframe => ({
    symbol: 'MNQ', subscriptionId: `MNQ|bar_${timeframe}`, stream: 'bars', timeframe
  })), compatibilitySnapshot: {}, deploymentValidation: {}, requiresDeploymentUpdate: false
};
const groups = (subscription: SpecRuntimeEventSummary[]): SpecRuntimeLogGroupsResponse =>
  ({ subscription, processing: [], signal: [], risk: [], order: [] });
const event = (timeframe: string, status: string, changes: Partial<SpecRuntimeEventSummary> = {}): SpecRuntimeEventSummary => ({
  id: timeframe === '5m' ? 1 : 2, deploymentId: 9, versionId: 21, runId: 'current-run',
  occurredAt: '2026-11-17T13:00:00Z', eventScope: 'deployment', eventType: 'subscription',
  eventName: `subscription.${status}`, traceType: 'subscription_state', severity: 'info',
  payload: { subscriptionId: `MNQ|bar_${timeframe}`, symbol: 'MNQ', stream: 'bars', timeframe, status }, ...changes
});

it('requires attention when the current run has missing or partial subscription evidence', async () => {
  await setLanguage('en');
  for (const subscription of [[], [event('5m', 'active')],
    [event('5m', 'active', { runId: 'old-run' }), event('1h', 'active', { runId: 'old-run' })],
    [event('5m', 'active', { versionId: 20 }), event('1h', 'active', { versionId: 20 })]]) {
    const data = groups(subscription);
    const rows = specSubscriptionHealth(deployment, data);
    assert(rows.some(row => row.status === 'unknown' && row.warning));
    const alert = resolveSpecStrategyAlert(deployment, data);
    assert.equal(alert?.tone, 'warning');
    assert.equal(alert?.target, 'configuration');
    assert(alert?.detail.includes('current run'));
  }
});

it('preserves explicit unknown, stale and missing states and their recovery reason', async () => {
  await setLanguage('en');
  for (const status of ['unknown', 'stale', 'missing']) {
    const data = groups([event('5m', status, { payload: { ...event('5m', status).payload, reason: 'Original recovery reason' } }), event('1h', 'active')]);
    assert.equal(specSubscriptionHealth(deployment, data)[0].status, status);
    assert.equal(specSubscriptionHealth(deployment, data)[0].warning, true);
    assert(resolveSpecStrategyAlert(deployment, data)?.detail.includes('Original recovery reason'));
    if (status === 'stale') assert(resolveSpecStrategyAlert(deployment, data)?.title.includes('delayed'));
  }
});

it('keeps proven active or idle, stopped subscriptions and deployments without bindings clear', () => {
  for (const status of ['active', 'idle']) {
    assert.equal(resolveSpecStrategyAlert(deployment, groups([event('5m', status), event('1h', status)])), null);
  }
  const stopped = { ...deployment, status: 'stopped' };
  assert(specSubscriptionHealth(stopped, groups([])).every(row => row.status === 'off' && !row.warning));
  assert.equal(resolveSpecStrategyAlert(stopped, groups([])), null);
  assert.equal(resolveSpecStrategyAlert({ ...deployment, subscriptionBindings: [] }, groups([])), null);
});

it('keeps a runtime blocking error ahead of absent subscription evidence and localizes the fallback', async () => {
  const blocked = { ...deployment, runtimeState: { runtimeBlockingError: { code: 'invalid_spec', message: 'Fix the spec' } } };
  assert.equal(resolveSpecStrategyAlert(blocked, groups([]))?.tone, 'danger');
  assert(resolveSpecStrategyAlert(blocked, groups([]))?.detail.includes('invalid_spec'));
  await setLanguage('zh');
  assert(resolveSpecStrategyAlert(deployment, groups([]))?.detail.includes('当前运行'));
});
