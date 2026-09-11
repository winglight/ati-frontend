import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const source = readFileSync('src/features/dashboard/components/PositionsPanel.tsx', 'utf8');

describe('Watch List realtime quote contracts', () => {
  it('uses backend ticker pushes instead of a quote polling loop', () => {
    assert.match(source, /subscribeWebSocket/);
    assert.match(source, /market\.ticker-\$\{symbol\}/);
    assert.match(source, /payload\.type !== 'event'/);
    assert.doesNotMatch(source, /fetchMarketSnapshot|loadMarketSnapshot|setInterval/);
  });
});
