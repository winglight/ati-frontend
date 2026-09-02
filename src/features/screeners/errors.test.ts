import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatScreenerError } from './errors';

const messages: Record<string, string> = {
  'screeners.errors.screener_catalog_item_stale': 'The catalog selection needs to be updated.',
  'screeners.errors.default': 'The operation failed.'
};
const t = (key: string): string => messages[key] ?? key;

describe('Screeners user-facing errors', () => {
  it('maps a backend domain code to an actionable message', () => {
    assert.equal(
      formatScreenerError(
        { code: 'screener_catalog_item_stale' },
        t
      ),
      'The catalog selection needs to be updated.'
    );
  });

  it('does not expose unknown backend error keys', () => {
    assert.equal(formatScreenerError('screener_internal_secret_error', t), 'The operation failed.');
  });
});
