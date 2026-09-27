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
  fireEvent.change(view.getByLabelText(/max_trades/), { target: { value: '2.5' } });
  assert(invalidDeploymentThresholds(changed));
  assert.equal(invalidDeploymentThresholds(draft), false);
} finally { cleanup(); }
