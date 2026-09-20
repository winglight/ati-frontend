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

  it('refreshes the optimistic-lock revision after failed edits', () => {
    assert.match(source, /reason instanceof BrokerProfilesApiError && reason\.status === 412/);
    assert.match(source, /if \(editingId\) \{[\s\S]*await load\(\);/);
    assert.match(source, /Latest version loaded; review and save again\./);
  });

  it('keeps save and read-only validation as separate actions', () => {
    assert.doesNotMatch(
      source,
      /await updateBrokerAccount[\s\S]*await validateBrokerAccount[\s\S]*} else/
    );
    assert.match(source, /editingId \? 'Save changes' : 'Create account'/);
    assert.match(source, />Validate<\/button>/);
  });
});
