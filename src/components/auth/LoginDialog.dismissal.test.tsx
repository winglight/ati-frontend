import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import LoginDialog from './LoginDialog';

const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(JSON.stringify({ version: 'fixture-v1', content: 'Fixture terms' }));
let closed = 0;
const props = { open: true, onSubmit: () => undefined, onCancel: () => { closed++; } };
try {
  const view = render(<LoginDialog {...props} />);
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(closed, 1, 'Escape works outside the dialog focus target');
  fireEvent.click(view.getByRole('dialog').parentElement!);
  assert.equal(closed, 2, 'outside click uses cancellation, never sign-in');
  fireEvent.click(view.getByRole('dialog'));
  assert.equal(closed, 2);
  view.rerender(<LoginDialog {...props} loading />);
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(view.getByRole('dialog').parentElement!);
  assert.equal(closed, 2, 'loading blocks every cancellation route');
  view.rerender(<LoginDialog open onSubmit={() => { throw new Error('dismissal must not submit credentials'); }} />);
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(view.getByRole('dialog').parentElement!);
  assert(view.queryByRole('dialog'), 'mandatory login remains an auth gate');
} finally { cleanup(); globalThis.fetch = originalFetch; }
