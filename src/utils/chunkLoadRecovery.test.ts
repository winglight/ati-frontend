import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { installChunkLoadRecovery, isDynamicImportFailure } from './chunkLoadRecovery.js';

function createRecoveryWindow() {
  const events = new EventTarget();
  const values = new Map<string, string>();
  let reloads = 0;
  const target = {
    addEventListener: events.addEventListener.bind(events),
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key)
    },
    location: { reload: () => { reloads += 1; } },
    setTimeout: () => 0
  } as unknown as Window;
  return { events, target, reloads: () => reloads };
}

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

  it('leaves recovery to the user without reloading or discarding drafts', () => {
    const recovery = createRecoveryWindow();
    installChunkLoadRecovery(recovery.target);

    const first = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: unknown };
    first.payload = new TypeError('Failed to fetch dynamically imported module: /assets/Dialog-old.js');
    recovery.events.dispatchEvent(first);
    assert.equal(first.defaultPrevented, false);
    assert.equal(recovery.reloads(), 0);

    const second = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: unknown };
    second.payload = first.payload;
    recovery.events.dispatchEvent(second);
    assert.equal(recovery.reloads(), 0);
  });
});
