import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const source = readFileSync('src/components/brokerAccounts/BrokerAccountsModal.tsx', 'utf8');

describe('Broker Accounts equity curve contract', () => {
  it('uses the same daily account-equity source as the mobile equity curve', () => {
    assert.match(source, /from '@services\/pnlShareApi'/);
    assert.match(source, /fetchBrokerEquityCurve\(token, selectedBrokerAccountId, range\)/);
    assert.match(source, /\['week', '1W'\][\s\S]*\['ytd', 'YTD'\]/);
  });

  it('replaces the recent raw equity sample list with a chart', () => {
    assert.doesNotMatch(source, /Recent Broker equity|<ol>/);
    assert.match(source, /<EquityCurve points=\{equityPoints\}/);
  });
});
