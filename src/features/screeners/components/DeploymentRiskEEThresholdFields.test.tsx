import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpecRiskEEEditablePayload } from '@services/specApi';
import Fields, { invalidDeploymentThresholds } from './DeploymentRiskEEThresholdFields';

const draft: SpecRiskEEEditablePayload = { risk: {}, ee: { timeframe: '5m' }, thresholds: [
  { key: 'stop', section: 'ee', rule: 'hard_stop.atr_multiple', parameter: 'value', unit: 'ATR', value: 1.8, exclusiveMinimum: true },
  { key: 'target', section: 'ee', rule: 'take_profit', parameter: 'value', unit: 'ATR', value: 3, exclusiveMinimum: true },
  { key: 'risk', section: 'risk', rule: 'max_trades', parameter: 'maxTradesPerDay', value: 5, integer: true },
] };
let changed = draft;
try {
  const view = render(<Fields value={draft} onChange={(value) => { changed = value; }} />);
  assert.equal(view.getAllByRole('spinbutton').length, 3);
  assert.equal(view.queryByRole('combobox'), null);
  assert.equal(view.queryByDisplayValue('5m'), null);
  assert.equal(view.getAllByRole('region').map((region) => region.getAttribute('aria-label')).join(','), 'Risk Spec,EE Spec');
  assert.equal(view.getAllByRole('group').map((group) => group.querySelector('legend')?.textContent).join(','), '入场前,初始保护,保本底线与利润兑现');
  const stop = view.getByLabelText(/初始止损.*ATR/);
  fireEvent.change(stop, { target: { value: '2.2' } });
  assert.equal(changed.thresholds?.[0].value, 2.2);
  assert.equal(changed.thresholds?.[1].value, 3);
  assert.equal(changed.ee.timeframe, '5m');
  assert.equal(draft.thresholds?.[0].value, 1.8);
  fireEvent.change(stop, { target: { value: '' } });
  assert(invalidDeploymentThresholds(changed));
  fireEvent.change(stop, { target: { value: '0' } });
  assert(invalidDeploymentThresholds(changed));
  fireEvent.change(view.getByLabelText(/每日交易次数上限/), { target: { value: '2.5' } });
  assert(invalidDeploymentThresholds(changed));
  assert.equal(invalidDeploymentThresholds(draft), false);
} finally { cleanup(); }

try {
  const value: SpecRiskEEEditablePayload = { risk: {}, ee: {}, thresholds: [
    { key: 'riskManagementSpec/rules/strategy/0/params/maxQuantity', section: 'risk', rule: 'max_order_quantity', parameter: 'maxQuantity', value: 10 },
    { key: 'riskManagementSpec/rules/strategy/1/params/maxOpenPositions', section: 'risk', rule: 'max_open_positions', parameter: 'maxOpenPositions', value: 2 },
    { key: 'exitEngineSpec/strategyEESpec/layers/profit/0/params/distance', section: 'ee', rule: 'trailing_stop', parameter: 'distance', value: 3 },
    { key: 'exitEngineSpec/strategyEESpec/layers/state/0/params/maxHoldingBars', section: 'ee', rule: 'time_stop', parameter: 'maxHoldingBars', value: 10 },
  ] };
  const view = render(<Fields value={value} onChange={() => undefined} />);
  assert.equal(view.getAllByRole('group').map((group) => group.querySelector('legend')?.textContent).join(','), '订单,持仓,分阶段保护,可选退出');
  view.rerender(<Fields value={value} section="risk" onChange={() => undefined} />);
  assert.equal(view.getAllByRole('spinbutton').length, 2);
  assert.equal(view.queryByRole('region', { name: 'EE Spec' }), null);
} finally { cleanup(); }
