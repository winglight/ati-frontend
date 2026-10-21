import assert from 'node:assert/strict';
import i18n from '@i18n';
import type { SpecRuntimeEventSummary } from '@services/specApi';
import { describeExitSignalObservation } from './exitSignalObservation';
import { buildEventBadge, buildEventSummary } from '@components/modals/SpecStrategyDetailModal';

const event: SpecRuntimeEventSummary = {
  id: 44, eventScope: 'runtime', eventType: 'signal', eventName: 'signal.ignored',
  severity: 'warning', occurredAt: '2026-10-19T18:25:04Z',
  payload: {action: 'EXIT_SHORT', symbol: 'MNQ', orderSubmitted: false,
    reason: 'action_not_supported_by_entry_order_path'}
};
for (const language of ['en', 'zh']) {
  await i18n.changeLanguage(language);
  for (const action of ['EXIT_LONG', 'EXIT_SHORT']) {
    const current = {...event, payload: {...event.payload, action}};
    const original = JSON.stringify(current);
    const observation = describeExitSignalObservation(current);
    assert(observation);
    assert.match(observation.label, new RegExp(action));
    assert.match(observation.message, language === 'en' ? /Exit execution is not verified/ : /不代表退出已执行/);
    assert.equal(buildEventBadge(current).className, 'logBadgeNeutral');
    assert(!buildEventSummary(current).includes('action_not_supported_by_entry_order_path'));
    assert.equal(JSON.stringify(current), original, 'presentation must retain original audit evidence');
  }
  for (const reason of [
    'exit_engine_missing', 'exit_engine_disabled', 'strategy_exit_policy_missing',
    'reverse_signal_rule_missing', 'reverse_signal_rule_disabled', 'not_consumed_by_risk_route', 'ml_authority'
  ]) {
    const current = {...event, severity: 'info', payload: {...event.payload, observationReason: 'exit_signal_observation_' + reason}};
    const description = describeExitSignalObservation(current);
    assert(description);
    assert(!description.message.includes('exit_signal_observation_'));
    assert(description.message.length > describeExitSignalObservation(event)!.message.length);
  }
}
await i18n.changeLanguage('en');
for (const mutation of [
  {eventName: 'signal.failed'}, {eventType: 'order'}, {severity: 'error'},
  {payload: {...event.payload, action: 'BUY'}},
  {payload: {...event.payload, action: 'SELL'}},
  {payload: {...event.payload, action: 'UNKNOWN'}},
  {payload: {...event.payload, orderSubmitted: true}},
  {payload: {...event.payload, orderSubmitted: undefined}},
  {payload: {...event.payload, symbol: ''}},
  {payload: {...event.payload, reason: 'risk_rejected'}},
  {payload: {...event.payload, error: 'broker_rejected'}}
]) assert.equal(describeExitSignalObservation({...event, ...mutation}), null);
