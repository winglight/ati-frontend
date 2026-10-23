import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render } from '@testing-library/react';
import i18n from '@i18n';
import OnboardingPage from './OnboardingPage';

await i18n.changeLanguage('en');
const key = 'ati.licenseRecoveryOperationId';
window.sessionStorage.setItem(key, 'fixture-recovery');
const store = configureStore({ reducer: () => ({
  auth: { status: 'anonymous', token: null },
  license: { snapshot: null, onboardingStatus: 'idle', onboardingError: null }
}) });
try {
  const view = render(<Provider store={store}><MemoryRouter><OnboardingPage /></MemoryRouter></Provider>);
  const dialog = view.getByRole('dialog', { name: 'Restarting local containers' });
  fireEvent.click(dialog);
  assert(view.queryByRole('dialog'));
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(window.sessionStorage.getItem(key), 'fixture-recovery', 'hide must not cancel the active recovery');
  fireEvent.click(view.getByRole('button', { name: 'Show startup progress' }));
  fireEvent.click(view.getByRole('dialog').parentElement!);
  assert.equal(view.queryByRole('dialog'), null);
  assert.equal(window.sessionStorage.getItem(key), 'fixture-recovery');
  fireEvent.click(view.getByRole('button', { name: 'Show startup progress' }));
  assert(view.queryByRole('dialog'));
} finally { cleanup(); window.sessionStorage.removeItem(key); }
