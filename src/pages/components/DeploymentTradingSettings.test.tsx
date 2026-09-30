import assert from 'node:assert/strict';
import { cleanup, render } from '@testing-library/react';
import type { SpecDeploymentSummary } from '@services/specApi';
import DeploymentTradingSettings from './DeploymentTradingSettings';

const deployment = { symbolOverride: 'BIYA', subscriptionBindings: [{ symbol: 'MNQ' }],
  runtimeOverride: { quantity: 1000, maxCompletedTrades: 1, _screenerSource: { screenerId: 'small-cap-hod' } }
} as unknown as SpecDeploymentSummary;
try {
  const view = render(<DeploymentTradingSettings deployment={deployment} />);
  assert(view.getByText('BIYA'));
  assert(view.getByText('1000'));
  assert(view.getByText('1'));
  assert(view.getByText('small-cap-hod'));
  view.rerender(<DeploymentTradingSettings deployment={{ ...deployment, symbolOverride: null, runtimeOverride: { quantity: 2 } }} />);
  assert(view.getByText('MNQ'));
  assert(view.getByText('2'));
  assert.equal(view.queryByText('small-cap-hod'), null);
} finally { cleanup(); }
