import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDynamicImportFailure } from './chunkLoadRecovery.js';

describe('chunk load recovery', () => {
  it('recognizes stale Vite dynamic imports', () => {
    assert.equal(
      isDynamicImportFailure(new TypeError('Failed to fetch dynamically imported module: http://localhost/assets/Dialog-old.js')),
      true
    );
    assert.equal(isDynamicImportFailure(new Error('Loading chunk 42 failed')), true);
  });

  it('does not treat application errors as stale assets', () => {
    assert.equal(isDynamicImportFailure(new Error('screeners_request_failed')), false);
  });
});

