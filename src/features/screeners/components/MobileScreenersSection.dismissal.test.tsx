import assert from 'node:assert/strict';
import { it } from 'node:test';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import Modal from '@components/modals/Modal';
import { initialScreenersState } from '@store/slices/screenersSlice';
import MobileScreenersSection from './MobileScreenersSection';

const store = configureStore({ reducer: () => ({
  auth: { token: null },
  screeners: {
    ...initialScreenersState,
    order: ['one'],
    itemsById: { one: { definition: { id: 'one', name: 'Mobile screener' }, runtime: { state: 'RUNNING', summary: { candidateCount: 3 } } } }
  }
}) });

it('closes the mobile screener summary with Escape and backdrop, preserving content clicks and focus', async () => {
  const view = render(<Provider store={store}><MobileScreenersSection /></Provider>);
  try {
    const trigger = view.getByRole('button', { name: /Mobile screener/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = view.getByRole('dialog', { name: 'Mobile screener' });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    await waitFor(() => assert.equal(document.activeElement, dialog));
    fireEvent.click(dialog);
    assert(view.queryByRole('dialog', { name: 'Mobile screener' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Mobile screener' }), null);
    await waitFor(() => assert.equal(document.activeElement, trigger));
    fireEvent.click(trigger);
    fireEvent.click(view.getByRole('button', { name: '关闭 Screener 摘要' }));
    assert.equal(view.queryByRole('dialog', { name: 'Mobile screener' }), null);
  } finally { cleanup(); }
});

it('keeps an underlying modal open when dismissing its mobile screener summary', () => {
  function Harness() {
    const [open, setOpen] = useState(true);
    return <Provider store={store}><Modal open={open} title="Screeners parent" onClose={() => setOpen(false)}><MobileScreenersSection /></Modal></Provider>;
  }
  const view = render(<Harness />);
  try {
    fireEvent.click(view.getByRole('button', { name: /Mobile screener/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Mobile screener' }), null);
    assert(view.queryByRole('dialog', { name: 'Screeners parent' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Screeners parent' }), null);
  } finally { cleanup(); }
});
