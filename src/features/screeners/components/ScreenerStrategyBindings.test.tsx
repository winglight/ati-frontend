import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import ScreenerStrategyBindings from './ScreenerStrategyBindings';

const packages = [
  { id: 1, name: 'Momentum', usage: 'SCREENER', latestVersionId: 11, latestVersionLabel: 'v1' },
  { id: 2, name: 'Pullback', usage: 'SCREENER', latestVersionId: 22, latestVersionLabel: 'v2' },
  { id: 3, name: 'General strategy', usage: 'GENERAL', latestVersionId: 33 },
  { id: 4, name: 'No version', usage: 'SCREENER', latestVersionId: null }
];
const binding = (id: number) => ({
  bindingId: `binding-${id}`, packageId: id, versionId: id === 1 ? 11 : 22,
  strategyName: id === 1 ? 'Momentum' : 'Pullback', versionLabel: 'v1', enabled: true, revision: 1
});

async function fixture(run: (calls: Array<{ path: string; body?: Record<string, unknown> }>, view: ReturnType<typeof render>) => Promise<void>,
  handler?: (path: string, init?: RequestInit) => Promise<Response>) {
  const original = globalThis.fetch;
  const calls: Array<{ path: string; body?: Record<string, unknown> }> = [];
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    assert.ok(path === '/specs/packages' || /^\/spec\/screener-bindings(?:\/binding-\d+)?$/.test(path), `Unexpected request: ${path}`);
    if (handler) return handler(path, init);
    return new Response(JSON.stringify(path === '/specs/packages' ? { items: packages } :
      { items: init?.body ? [binding(JSON.parse(String(init.body)).packageId)] : [] }));
  };
  await act(async () => { await i18n.changeLanguage('en'); });
  const view = render(<ScreenerStrategyBindings token="mock-token" screenerId="mock-screener" />);
  try {
    await waitFor(() => assert.equal((view.getByRole('button', { name: 'Set automatic trading' }) as HTMLButtonElement).disabled, false));
    await run(calls, view);
  } finally {
    cleanup();
    globalThis.fetch = original;
  }
}

it('retains the binding read across a same-session credential rotation', async () => {
  await fixture(async (calls, view) => {
    view.rerender(<ScreenerStrategyBindings token="current" sessionScope="mock-token" screenerId="mock-screener" />);
    await act(async () => { await Promise.resolve(); });
    assert.equal(calls.filter(call => call.path === '/spec/screener-bindings').length, 1);
    view.rerender(<ScreenerStrategyBindings token="next-user" sessionScope="new-scope" screenerId="mock-screener" />);
    await waitFor(() => assert.equal(calls.filter(call => call.path === '/spec/screener-bindings').length, 2));
  });
});
async function open(view: ReturnType<typeof render>) {
  fireEvent.click(view.getByRole('button', { name: 'Set automatic trading' }));
  await view.findByRole('checkbox', { name: 'Momentum · v1' });
}
const postCalls = (calls: Array<{ body?: Record<string, unknown> }>) => calls.filter(call => call.body);

it('lists only active strategies and displays their already pinned versions as selected', async () => {
  const active = { ...binding(1), versionId: 10, versionLabel: 'v0' };
  await fixture(async (calls, view) => {
    view.getByText('Momentum · v0');
    assert.equal(view.queryByText('Pullback · v1'), null);
    fireEvent.click(view.getByRole('button', { name: 'Set automatic trading' }));
    const pinned = await view.findByRole('checkbox', { name: 'Momentum · v0' }) as HTMLInputElement;
    assert.equal(pinned.checked, true);
    assert.equal(pinned.disabled, false);
    assert.equal((view.getByRole('checkbox', { name: 'Momentum · v1' }) as HTMLInputElement).checked, false);
    fireEvent.click(view.getByRole('checkbox', { name: 'Pullback · v2' }));
    assert.equal((view.getByRole('checkbox', { name: 'Pullback · v2' }) as HTMLInputElement).checked, true);
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    await waitFor(() => assert.equal(Boolean(view.queryByRole('dialog')), false));
    assert.deepEqual(postCalls(calls).map(call => call.body?.packageId), [2]);
  }, async (path, init) => new Response(JSON.stringify({
    items: path === '/specs/packages' ? packages : [active, { ...binding(2), enabled: Boolean(init?.body) }]
  })));
});

it('pauses the pinned strategy only after saving an unchecked selection', async () => {
  const active = { ...binding(1), versionId: 10, versionLabel: 'v0', revision: 4 };
  await fixture(async (calls, view) => {
    const configure = view.getByRole('button', { name: 'Set automatic trading' });
    fireEvent.click(configure);
    const pinned = await view.findByRole('checkbox', { name: 'Momentum · v0' }) as HTMLInputElement;
    fireEvent.click(view.getByRole('button', { name: 'Clear' }));
    assert.equal(pinned.checked, false);
    assert.equal(postCalls(calls).length, 0);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(configure);
    const reopened = await view.findByRole('checkbox', { name: 'Momentum · v0' }) as HTMLInputElement;
    assert.equal(reopened.checked, true);
    fireEvent.click(reopened);
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    await waitFor(() => assert.equal(Boolean(view.queryByRole('dialog')), false));
    assert.deepEqual(postCalls(calls), [
      { path: '/spec/screener-bindings/binding-1', body: { enabled: false, expectedRevision: 4 } }
    ]);
    assert.equal(view.queryByText('Momentum · v0'), null);
    view.getByText('Automatic trading settings saved.');
  }, async (path, init) => {
    if (path === '/specs/packages') return Response.json({ items: packages });
    if (path === '/spec/screener-bindings/binding-1') {
      assert.equal(init?.method, 'PATCH');
      return Response.json({ items: [{ ...active, enabled: false, revision: 5 }] });
    }
    return Response.json({ items: [active] });
  });
});

it('renders English and switches the card and portal between English and Chinese', async () => {
  await fixture(async (_, view) => {
    assert.ok(!/[\u3400-\u9fff]/u.test(document.body.textContent ?? ''));
    await open(view);
    assert.equal(view.queryByText('General strategy'), null);
    assert.equal(view.queryByText('No version'), null);
    assert.ok(!/[\u3400-\u9fff]/u.test(document.body.textContent ?? ''));
    await act(async () => { await i18n.changeLanguage('zh'); });
    view.getByRole('dialog', { name: '设置自动交易' });
    view.getByRole('button', { name: '全选' });
    view.getByRole('button', { name: '保存自动交易' });
    await act(async () => { await i18n.changeLanguage('en'); });
    view.getByRole('dialog', { name: 'Set automatic trading' });
    view.getByRole('button', { name: 'Select all' });
  });
});

it('uses explicit system button classes inside the portal and right-aligned action containers', async () => {
  await fixture(async (_, view) => {
    const configure = view.getByRole('button', { name: 'Set automatic trading' });
    assert.ok(configure.className.includes('primaryButton'));
    assert.ok(configure.parentElement?.className.includes('bindingActions'));
    await open(view);
    for (const name of ['Select all', 'Clear', 'Cancel']) {
      assert.ok(view.getByRole('button', { name }).className.includes('secondaryButton'));
    }
    const save = view.getByRole('button', { name: 'Save automatic trading' });
    assert.ok(save.className.includes('primaryButton'));
    assert.ok(save.parentElement?.className.includes('bindingActions'));
    assert.ok(save.closest('[role="dialog"]'));
  });
});

it('supports select-all and clear without including general or unversioned strategies', async () => {
  await fixture(async (_, view) => {
    await open(view);
    assert.equal(view.getAllByRole('checkbox').length, 2);
    fireEvent.click(view.getByRole('button', { name: 'Select all' }));
    view.getByText('2 selected');
    fireEvent.click(view.getByRole('button', { name: 'Clear' }));
    view.getByText('0 selected');
    assert.equal((view.getByRole('button', { name: 'Save automatic trading' }) as HTMLButtonElement).disabled, true);
  });
});

it('discards selections on cancel, close and Escape, and never saves on dismissal', async () => {
  await fixture(async (calls, view) => {
    for (const mode of ['cancel', 'close', 'escape']) {
      await open(view);
      assert.equal((view.getByRole('checkbox', { name: 'Momentum · v1' }) as HTMLInputElement).checked, false);
      fireEvent.click(view.getByRole('checkbox', { name: 'Momentum · v1' }));
      if (mode === 'cancel') fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
      else if (mode === 'close') fireEvent.click(view.getByRole('button', { name: 'Close' }));
      else fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
      await waitFor(() => assert.equal(Boolean(view.queryByRole('dialog')), false));
    }
    assert.equal(postCalls(calls).length, 0);
  });
});

it('saves the pinned version once under repeated clicks and displays the enabled native binding state', async () => {
  let resolvePost: ((response: Response) => void) | undefined;
  await fixture(async (calls, view) => {
    await open(view);
    fireEvent.click(view.getByRole('checkbox', { name: 'Momentum · v1' }));
    const save = view.getByRole('button', { name: 'Save automatic trading' });
    fireEvent.click(save);
    fireEvent.click(save);
    assert.equal(postCalls(calls).length, 1);
    assert.deepEqual(postCalls(calls)[0].body, { screenerId: 'mock-screener', packageId: 1, versionId: 11 });
    assert.equal((view.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled, true);
    assert.equal((view.getByRole('checkbox', { name: 'Momentum · v1' }) as HTMLInputElement).disabled, true);
    await act(async () => { resolvePost?.(new Response(JSON.stringify({ items: [binding(1)] }))); });
    await waitFor(() => assert.equal(Boolean(view.queryByRole('dialog')), false));
    view.getByText('Automatic trading settings saved.');
    view.getByText('Momentum · v1');
    await open(view);
    assert.equal((view.getByRole('checkbox', { name: 'Momentum · v1' }) as HTMLInputElement).checked, true);
    assert.equal(calls.some(call => /report|combination|deployment|start/.test(call.path)), false);
  }, async (path, init) => init?.body ? new Promise(resolve => { resolvePost = resolve; }) :
    new Response(JSON.stringify({ items: path === '/specs/packages' ? packages : [] })));
});

it('shows localized save failures inside the dialog and allows a retry', async () => {
  let attempts = 0;
  await fixture(async (calls, view) => {
    await open(view);
    fireEvent.click(view.getByRole('checkbox', { name: 'Momentum · v1' }));
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    const error = await view.findByRole('alert');
    assert.ok(error.closest('[role="dialog"]'));
    assert.equal(error.textContent, 'Could not save or load automatic trading settings. Please try again.');
    assert.equal((view.getByRole('checkbox', { name: 'Momentum · v1' }) as HTMLInputElement).checked, true);
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    await waitFor(() => assert.equal(Boolean(view.queryByRole('dialog')), false));
    assert.equal(postCalls(calls).length, 2);
  }, async (path, init) => {
    if (init?.body && ++attempts === 1) return new Response('not json', { status: 500 });
    return new Response(JSON.stringify({ items: path === '/specs/packages' ? packages : init?.body ? [binding(1)] : [] }));
  });
});

it('retains only unsaved selections when a later binding fails', async () => {
  let failed = false;
  await fixture(async (calls, view) => {
    await open(view);
    fireEvent.click(view.getByRole('button', { name: 'Select all' }));
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    await view.findByRole('alert');
    assert.equal((view.getByRole('checkbox', { name: 'Momentum · v1' }) as HTMLInputElement).checked, true);
    assert.equal((view.getByRole('checkbox', { name: 'Pullback · v2' }) as HTMLInputElement).checked, true);
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    await waitFor(() => assert.equal(Boolean(view.queryByRole('dialog')), false));
    assert.deepEqual(postCalls(calls).map(call => call.body?.packageId), [1, 2, 2]);
  }, async (path, init) => {
    const id = init?.body ? JSON.parse(String(init.body)).packageId : 0;
    if (id === 2 && !failed) { failed = true; return new Response('{}', { status: 500 }); }
    return new Response(JSON.stringify({ items: path === '/specs/packages' ? packages : id ? [binding(id)] : [] }));
  });
});

it('keeps a package-load failure localized and recovers after reopening', async () => {
  let loads = 0;
  await fixture(async (_, view) => {
    fireEvent.click(view.getByRole('button', { name: 'Set automatic trading' }));
    await view.findByRole('alert');
    view.getByText('Could not load strategy versions. Close and reopen to try again.');
    assert.equal((view.getByRole('button', { name: 'Save automatic trading' }) as HTMLButtonElement).disabled, true);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    await open(view);
    assert.equal(Boolean(view.queryByRole('alert')), false);
  }, async (path) => {
    if (path === '/specs/packages' && ++loads === 1) return new Response('{}', { status: 500 });
    return new Response(JSON.stringify({ items: path === '/specs/packages' ? packages : [] }));
  });
});

it('does not show an empty-bindings success state on a failed initial read', async () => {
  await fixture(async (_, view) => {
    view.getByRole('alert');
    assert.equal(view.queryByText('No strategies have automatic trading enabled.'), null);
    await act(async () => { await i18n.changeLanguage('zh'); });
    assert.equal(view.getByRole('alert').textContent, '无法保存或读取自动交易设置，请重试。');
  }, async () => new Response('{}', { status: 503 }));
});

it('ignores stale package responses after closing and reopening the editor', async () => {
  let resolveOld: ((response: Response) => void) | undefined;
  let loads = 0;
  await fixture(async (_, view) => {
    fireEvent.click(view.getByRole('button', { name: 'Set automatic trading' }));
    assert.equal((view.getByRole('button', { name: 'Save automatic trading' }) as HTMLButtonElement).disabled, true);
    assert.equal(Boolean(view.queryByText('No Screener strategy versions are available.')), false);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(view.getByRole('button', { name: 'Set automatic trading' }));
    await view.findByRole('checkbox', { name: 'Fresh · v9' });
    await act(async () => { resolveOld?.(new Response(JSON.stringify({ items: packages }))); });
    assert.equal(Boolean(view.queryByRole('checkbox', { name: 'Momentum · v1' })), false);
  }, async (path) => {
    if (path === '/specs/packages' && ++loads === 1) return new Promise(resolve => { resolveOld = resolve; });
    return new Response(JSON.stringify({ items: path === '/specs/packages'
      ? [{ ...packages[0], id: 9, name: 'Fresh', latestVersionId: 99, latestVersionLabel: 'v9' }] : [] }));
  });
});

it('aborts and ignores an old save response when the Screener changes', async () => {
  let finish: ((response: Response) => void) | undefined;
  let signal: AbortSignal | null | undefined;
  await fixture(async (calls, view) => {
    await open(view);
    fireEvent.click(view.getByRole('checkbox', { name: 'Momentum · v1' }));
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    view.rerender(<ScreenerStrategyBindings token="mock-token" screenerId="different-screener" />);
    assert.equal(signal?.aborted, true);
    await act(async () => { finish?.(new Response(JSON.stringify({ items: [binding(1)] }))); });
    await waitFor(() => assert.equal((view.getByRole('button', { name: 'Set automatic trading' }) as HTMLButtonElement).disabled, false));
    assert.equal(Boolean(view.queryByRole('dialog')), false);
    assert.equal(Boolean(view.queryByText('Momentum · v1')), false);
    assert.equal(postCalls(calls).length, 1);
    await open(view);
    assert.equal((view.getByRole('button', { name: 'Save automatic trading' }) as HTMLButtonElement).disabled, true);
  }, async (path, init) => {
    if (init?.body) { signal = init.signal; return new Promise(resolve => { finish = resolve; }); }
    return new Response(JSON.stringify({ items: path === '/specs/packages' ? packages : [] }));
  });
});

it('keeps the dialog open when an older execution service only saved a disabled binding', async () => {
  await fixture(async (_, view) => {
    await open(view);
    fireEvent.click(view.getByRole('checkbox', { name: 'Momentum · v1' }));
    fireEvent.click(view.getByRole('button', { name: 'Save automatic trading' }));
    await view.findByText(/Automatic trading could not be enabled/);
    assert.ok(view.getByRole('dialog'));
    assert.equal(view.queryByText('Automatic trading settings saved.'), null);
  }, async (path, init) => new Response(JSON.stringify({ items: path === '/specs/packages' ? packages :
    init?.body ? [{ ...binding(1), enabled: false }] : [] })));
});

it('pauses an enabled binding using its revision and ignores a pause response after switching screeners', async () => {
  let finish: ((response: Response) => void) | undefined;
  let pauseBody: unknown;
  await fixture(async (_, view) => {
    fireEvent.click(await view.findByRole('button', { name: 'Pause automatic trading' }));
    assert.deepEqual(pauseBody, { enabled: false, expectedRevision: 1 });
    view.rerender(<ScreenerStrategyBindings token="mock-token" screenerId="new-screener" />);
    await act(async () => { finish?.(new Response(JSON.stringify({ items: [{ ...binding(1), enabled: false }] }))); });
    await waitFor(() => assert.equal(view.queryByText('· Automatic trading off'), null));
  }, async (path, init) => {
    if (init?.method === 'PATCH') {
      pauseBody = JSON.parse(String(init.body));
      return new Promise(resolve => { finish = resolve; });
    }
    return new Response(JSON.stringify({ items: path === '/specs/packages' ? packages : [binding(1)] }));
  });
});
