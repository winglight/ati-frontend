import assert from 'node:assert/strict';
import { it } from 'node:test';
import { StrictMode, useState } from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import Modal from './Modal';
import FieldHelp from '@components/FieldHelp/FieldHelp';

function Harness() {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  const [guard, setGuard] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>Open</button>
    <Modal open={open} title="Parent" onClose={() => { if (!guard) setOpen(false); }}>
      <button onClick={() => setNested(true)}>Nested</button>
      <button onClick={() => setGuard(value => !value)}>{guard ? 'Allow dismissal' : 'Block dismissal'}</button>
      <input aria-label="Editor" onKeyDown={event => { if (event.key === 'Escape') event.preventDefault(); }} />
      <FieldHelp label="Help" description="Help content" />
      <Modal open={nested} title="Child" onClose={() => setNested(false)}><button>Child control</button></Modal>
    </Modal>
  </>;
}

it('dismisses only a completed backdrop click, traps focus and restores the trigger', () => {
  const view = render(<StrictMode><Harness /></StrictMode>);
  try {
    const trigger = view.getByRole('button', { name: 'Open' });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = view.getByRole('dialog', { name: 'Parent' });
    const backdrop = dialog.parentElement!;
    assert.equal(document.activeElement, dialog);
    const close = within(dialog).getByRole('button', { name: /关闭|Close/ });
    close.focus(); fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, view.getByRole('button', { name: 'Help' }));
    fireEvent.click(view.getByRole('textbox', { name: 'Editor' }));
    assert(view.queryByRole('dialog', { name: 'Parent' }));
    fireEvent.mouseDown(dialog, { clientX: 1, clientY: 1 });
    fireEvent.mouseUp(backdrop, { clientX: 10, clientY: 10 });
    fireEvent.click(backdrop, { detail: 1, clientX: 10, clientY: 10 });
    assert(view.queryByRole('dialog', { name: 'Parent' }), 'dragging from content must not dismiss');
    fireEvent.mouseDown(backdrop, { clientX: 2, clientY: 2 });
    fireEvent.click(backdrop, { detail: 1, clientX: 50, clientY: 50 });
    assert(view.queryByRole('dialog', { name: 'Parent' }), 'dragging the backdrop must not dismiss');
    fireEvent.mouseDown(backdrop, { clientX: 2, clientY: 2 });
    fireEvent.pointerCancel(backdrop);
    fireEvent.click(backdrop, { detail: 1, clientX: 2, clientY: 2 });
    assert(view.queryByRole('dialog', { name: 'Parent' }), 'cancelled gestures must not dismiss');
    fireEvent.mouseDown(backdrop, { clientX: 2, clientY: 2 });
    fireEvent.click(backdrop, { detail: 1, clientX: 2, clientY: 2 });
    assert.equal(view.queryByRole('dialog', { name: 'Parent' }), null);
    assert.equal(document.activeElement, trigger);
  } finally { cleanup(); }
});

it('preserves busy/dirty close guards and a nested control consuming Escape', () => {
  const view = render(<Harness />);
  try {
    fireEvent.click(view.getByRole('button', { name: 'Open' }));
    const dialog = view.getByRole('dialog', { name: 'Parent' });
    fireEvent.click(view.getByRole('button', { name: 'Block dismissal' }));
    fireEvent.keyDown(window, { key: 'Escape' }); fireEvent.click(dialog.parentElement!);
    assert(view.queryByRole('dialog', { name: 'Parent' }));
    fireEvent.click(view.getByRole('button', { name: 'Allow dismissal' }));
    fireEvent.keyDown(view.getByRole('textbox', { name: 'Editor' }), { key: 'Escape' });
    assert(view.queryByRole('dialog', { name: 'Parent' }), 'control-handled Escape cannot close its modal');
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
    assert(view.queryByRole('dialog', { name: 'Parent' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Parent' }), null);
  } finally { cleanup(); }
});

it('closes nested modal and help one layer at a time without held-key fallthrough', () => {
  const view = render(<Harness />);
  try {
    fireEvent.click(view.getByRole('button', { name: 'Open' }));
    const trigger = view.getByRole('button', { name: 'Nested' });
    trigger.focus(); fireEvent.click(trigger);
    const child = view.getByRole('dialog', { name: 'Child' });
    fireEvent.click(view.getByRole('dialog', { name: 'Parent' }).parentElement!);
    assert(view.queryByRole('dialog', { name: 'Child' }));
    fireEvent.keyDown(child, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Child' }), null);
    assert.equal(document.activeElement, trigger);
    fireEvent.keyDown(document, { key: 'Escape', repeat: true });
    assert(view.queryByRole('dialog', { name: 'Parent' }));
    const help = view.getByRole('button', { name: 'Help' });
    help.focus(); fireEvent.click(help);
    assert(view.queryByText('Help content'));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByText('Help content'), null);
    assert(view.queryByRole('dialog', { name: 'Parent' }));
    assert.equal(document.activeElement, help);
    fireEvent.click(help);
    fireEvent.click(view.getByRole('dialog', { name: 'Parent' }).parentElement!);
    assert.equal(view.queryByText('Help content'), null);
    assert(view.queryByRole('dialog', { name: 'Parent' }), 'one outside click cannot close both layers');
  } finally { cleanup(); }
});


it('keeps an initially mounted nested modal above its parent in StrictMode', () => {
  let parentClosed = 0;
  function InitialNested() {
    const [childOpen, setChildOpen] = useState(true);
    return <Modal open title="Initial parent" onClose={() => { parentClosed++; }}>
      <Modal open={childOpen} title="Initial child" onClose={() => setChildOpen(false)}><button>Initial child control</button></Modal>
    </Modal>;
  }
  const view = render(<StrictMode><InitialNested /></StrictMode>);
  try {
    const parent = view.getByRole('dialog', { name: 'Initial parent' });
    const child = view.getByRole('dialog', { name: 'Initial child' });
    assert.equal(document.activeElement, child, 'parent must not steal child focus');
    assert(Number(child.parentElement!.style.zIndex) > Number(parent.parentElement!.style.zIndex), 'nested portal must render above its parent');
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'Initial child' }), null);
    assert.equal(parentClosed, 0, 'first Escape closes only the initially nested layer');
    assert.equal(document.activeElement, parent);
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(parentClosed, 1);
  } finally { cleanup(); }
});


it('returns focus to the opener when dialog children use React autoFocus', () => {
  function AutofocusHarness() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open autofocus</button>
      <Modal open={open} title="Autofocus" onClose={() => setOpen(false)}><input aria-label="Autofocus input" autoFocus /></Modal></>;
  }
  const view = render(<AutofocusHarness />);
  try {
    const trigger = view.getByRole('button', { name: 'Open autofocus' });
    trigger.focus(); fireEvent.click(trigger);
    assert.equal(document.activeElement, view.getByRole('textbox', { name: 'Autofocus input' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(document.activeElement, trigger);
  } finally { cleanup(); }
});


it('keeps a newer unrelated modal visually above an existing nested stack', () => {
  function MultipleRoots() {
    const [newRoot, setNewRoot] = useState(false);
    return <>
      <Modal open title="Older root" onClose={() => undefined}>
        <Modal open title="Older child" onClose={() => undefined}><button onClick={() => setNewRoot(true)}>Open new root</button></Modal>
      </Modal>
      <Modal open={newRoot} title="New root" onClose={() => setNewRoot(false)}><p>Latest modal</p></Modal>
    </>;
  }
  const view = render(<MultipleRoots />);
  try {
    fireEvent.click(view.getByRole('button', { name: 'Open new root' }));
    const child = view.getByRole('dialog', { name: 'Older child' });
    const latest = view.getByRole('dialog', { name: 'New root' });
    assert(Number(latest.parentElement!.style.zIndex) > Number(child.parentElement!.style.zIndex));
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(view.queryByRole('dialog', { name: 'New root' }), null);
    assert(view.queryByRole('dialog', { name: 'Older child' }));
  } finally { cleanup(); }
});
