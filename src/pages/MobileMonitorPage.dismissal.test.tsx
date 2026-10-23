import assert from 'node:assert/strict';
import { it } from 'node:test';
import { useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import Modal from '@components/modals/Modal';
import { MobileMonitorSheet } from './MobileMonitorPage';

function Harness() {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}>Open mobile details</button>
    {open ? <MobileMonitorSheet title="Mobile details" closeLabel="Close mobile details" onClose={() => setOpen(false)}>
      <p>Read-only details</p>
      <button type="button" onClick={() => setNested(true)}>Open nested details</button>
      <button type="button">Last control</button>
      <Modal open={nested} title="Nested details" onClose={() => setNested(false)}><button type="button">Nested control</button></Modal>
    </MobileMonitorSheet> : null}
  </>;
}

it('dismisses mobile sheets with Escape or outside click, not content clicks, and returns focus', async () => {
  const view = render(<Harness />);
  try {
    const trigger = view.getByRole('button', { name: 'Open mobile details' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = view.getByRole('dialog', { name: 'Mobile details' });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    await waitFor(() => assert(dialog.contains(document.activeElement)));
    fireEvent.click(view.getByText('Read-only details'));
    assert(view.queryByRole('dialog', { name: 'Mobile details' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Mobile details' }), null);
    await waitFor(() => assert.equal(document.activeElement, trigger));
    fireEvent.click(trigger);
    fireEvent.click(view.getByRole('button', { name: 'Close mobile details' }));
    assert.equal(view.queryByRole('dialog', { name: 'Mobile details' }), null);
  } finally { cleanup(); }
});

it('dismisses only the top layer when a modal is nested in a mobile sheet', async () => {
  const view = render(<Harness />);
  try {
    fireEvent.click(view.getByRole('button', { name: 'Open mobile details' }));
    const nestedTrigger = view.getByRole('button', { name: 'Open nested details' });
    nestedTrigger.focus();
    fireEvent.click(nestedTrigger);
    assert(view.getByRole('dialog', { name: 'Nested details' }));
    fireEvent.click(view.getByRole('button', { name: 'Close mobile details' }));
    assert(view.queryByRole('dialog', { name: 'Mobile details' }), 'A covered sheet backdrop must not close it');
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Nested details' }), null);
    assert(view.queryByRole('dialog', { name: 'Mobile details' }), 'Escape must preserve the underlying sheet');
    await waitFor(() => assert.equal(document.activeElement, nestedTrigger));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Mobile details' }), null);
  } finally { cleanup(); }
});
