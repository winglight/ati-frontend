import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { cleanup, fireEvent, render } from '@testing-library/react';
import i18n from '@i18n';
import PnLCalendarPage from './index';

await i18n.changeLanguage('en');
const store = configureStore({ reducer: () => ({
  auth: { token: null, user: null }, system: { info: null }, account: { summary: null },
  brokerRuntime: { profiles: [], activeProfileId: null }
}) });
try {
  const view = render(<Provider store={store}><PnLCalendarPage /></Provider>);
  const trigger = view.getByRole('button', { name: 'Open logs' });
  trigger.focus(); fireEvent.click(trigger);
  const sidebar = view.getByRole('dialog', { name: 'Trade Logs' });
  fireEvent.click(sidebar);
  assert(view.queryByRole('dialog', { name: 'Trade Logs' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert(!view.queryByRole('dialog', { name: 'Trade Logs' }), 'sidebar should close');
  assert(document.activeElement === trigger, `focus should return to trigger, got ${document.activeElement?.outerHTML.slice(0,200)}`);
  fireEvent.click(trigger);
  fireEvent.click(view.getByRole('button', { name: 'Close log sidebar' }));
  assert(!view.queryByRole('dialog', { name: 'Trade Logs' }), 'sidebar should close');
  fireEvent.click(view.getAllByRole('button', { name: 'New log' })[0]);
  assert.equal(view.getAllByRole('dialog').length, 2, 'Create opens the sidebar and editor together');
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.getAllByRole('dialog').length, 1, 'First Escape closes only the top log editor');
  assert(view.getByRole('dialog', { name: 'Trade Logs' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.queryAllByRole('dialog').length, 0);
} finally { cleanup(); }
