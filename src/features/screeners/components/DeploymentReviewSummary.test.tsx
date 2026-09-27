import assert from 'node:assert/strict';
import { cleanup, render } from '@testing-library/react';
import type { SpecRiskEEEditablePayload } from '@services/specApi';
import Review from './DeploymentReviewSummary';
const original: SpecRiskEEEditablePayload = { risk: {}, ee: {}, thresholds: [
  { key: 'stop', section: 'ee', rule: 'hard_stop.atr_multiple', parameter: 'value', unit: 'ATR', value: 1.8 },
  { key: 'target', section: 'ee', rule: 'take_profit.rr', parameter: 'rr', unit: 'R', value: 3 },
] };
try {
  const view = render(<Review symbol="XYZ" strategy="Momentum" version={47} quantity="100" maxTrades="1" original={original}
    draft={{ ...original, thresholds: original.thresholds?.map(field => field.key === 'stop' ? { ...field, value: 2.2 } : field) }} />);
  assert.equal(view.getAllByRole('listitem').length, 1);
  assert.match(view.getByRole('listitem').textContent ?? '', /初始止损.*1.8 → 2.2 ATR/);
  assert.equal(view.queryByRole('combobox'), null);
  assert.equal(view.queryByRole('spinbutton'), null);
  assert.equal(original.thresholds?.[0].value, 1.8);
  view.rerender(<Review symbol="XYZ" strategy="Momentum" version={47} quantity="100" maxTrades="1" original={original} draft={original} />);
  assert(view.getByText('Risk / EE 阈值全部继承策略版本。'));
} finally { cleanup(); }
