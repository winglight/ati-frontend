import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import i18n from '@i18n';
import Modal from '@components/modals/Modal';
import CandidateDateNavigator from './CandidateDateNavigator';

await i18n.changeLanguage('en');
const oldFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(JSON.stringify({ datesWithCandidates: [], tradingDates: [] }));
function Harness() {
  const [open, setOpen] = useState(true);
  return <Modal open={open} title="Screener" onClose={() => setOpen(false)}>
    <CandidateDateNavigator screenerId="fixture" selectedDate="2026-10-22" previousTradingDate={null} nextTradingDate={null} onSelect={() => undefined} />
    <button>Other control</button>
  </Modal>;
}
try {
  const view = render(<Harness />);
  const trigger = view.getByRole('button', { name: /calendar/i });
  trigger.focus(); fireEvent.click(trigger);
  assert.equal(view.getAllByRole('dialog').length, 2);
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.getAllByRole('dialog').length, 1);
  assert.equal(document.activeElement, trigger);
  fireEvent.click(trigger);
  fireEvent.click(view.getByRole('button', { name: 'Other control' }));
  assert.equal(view.getAllByRole('dialog').length, 1, 'outside click inside parent closes calendar');
  fireEvent.click(trigger);
  fireEvent.click(view.getByRole('dialog', { name: 'Screener' }).parentElement!);
  assert.equal(view.getAllByRole('dialog').length, 1, 'calendar backdrop dismissal must preserve parent');
} finally { cleanup(); globalThis.fetch = oldFetch; }
