import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cleanup, render } from '@testing-library/react';
import { setLanguage } from '@i18n';
import OrderSummaryCard from './OrderSummaryCard';
import type { OrderItem } from '../features/dashboard/types';

const order = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: 'execution-price-test', adapterId: 'test', symbol: 'ES', side: 'buy',
  type: 'limit', quantity: 4, filled: 1, remaining: 3, status: 'working',
  source: 'manual', updatedAt: '2026-10-30T00:00:00Z',
  limitPrice: 4200, stopPrice: 4210, price: 4205, fillPrice: 4198.5,
  commission: -0.61, ...overrides
});

it('distinguishes the screenshot stop from market orders and pending cancellation', async () => {
  await setLanguage('en');
  const view = render(<OrderSummaryCard order={order({ type: 'stop', filled: 0, remaining: 1,
    quantity: 1, stopPrice: 28290.75, rawStatus: 'PreSubmitted' })} onCancel={() => undefined} />);
  try {
    assert(view.container.textContent!.includes('STP@28290.75'));
    assert(view.container.textContent!.includes('Awaiting trigger'));
    assert(!view.container.textContent!.includes('M@'));
    view.rerender(<OrderSummaryCard order={order({ status: 'pending', rawStatus: 'PendingCancel' })}
      onCancel={() => undefined} />);
    assert(view.container.textContent!.includes('Cancel pending'));
    assert((view.getByRole('button', { name: /^Cancel$/ }) as HTMLButtonElement).disabled);
  } finally { cleanup(); }
});

it('uses executed average for partial/full fills across order types and terminal states', async () => {
  await setLanguage('en');
  for (const type of ['limit', 'stop', 'market'] as const) {
    for (const status of ['working', 'pending', 'cancelled', 'inactive', 'rejected', 'filled'] as const) {
      const filled = status === 'filled' ? 4 : 1;
      const view = render(<OrderSummaryCard order={order({ type, status, filled, remaining: 4 - filled })} />);
      try {
        const text = view.container.textContent!;
        assert(text.includes('@4198.50'));
        assert(!text.includes('M@') && !text.includes('@4200') && !text.includes('@4210'));
        assert(text.includes(`Buy 4 / ${filled} / ${4 - filled}`));
        assert(text.includes('Fee -0.61'));
      } finally { cleanup(); }
    }
  }
});

it('never substitutes reference prices for missing or non-finite execution evidence', async () => {
  await setLanguage('en');
  for (const type of ['limit', 'stop', 'market'] as const) {
    for (const status of ['working', 'filled'] as const) {
      for (const fillPrice of [null, undefined, NaN, Infinity, -Infinity]) {
        const view = render(<OrderSummaryCard order={order({ type, status, fillPrice })} />);
        try {
          assert(view.container.textContent!.includes('@—'));
          assert(!view.container.textContent!.includes('@4200') && !view.container.textContent!.includes('@4210'));
          assert(!view.container.textContent!.includes('@0.00'));
        } finally { cleanup(); }
      }
    }
  }
});

it('does not invent execution for zero quantity and keeps unfilled reference prices explicit', async () => {
  await setLanguage('en');
  for (const type of ['limit', 'stop', 'market'] as const) {
    for (const status of ['working', 'pending'] as const) {
      const view = render(<OrderSummaryCard order={order({ type, status, filled: 0, remaining: 4 })} />);
      try {
        const text = view.container.textContent!;
        assert(!text.includes('@4198.50'));
        assert(text.includes('Buy 4 / 0 / 4'));
        assert(text.includes(type === 'market' ? 'MKT@—' : type === 'stop' ? 'STP@4210.00' : 'LMT@4200.00'));
      } finally { cleanup(); }
    }
  }
});

it('rerenders pending to partial to cancelled without stale reference price or lost quantities/fees', async () => {
  await setLanguage('en');
  const view = render(<OrderSummaryCard order={order({ filled: 0, remaining: 4, status: 'pending' })} />);
  try {
    assert(view.container.textContent!.includes('LMT@4200.00'));
    view.rerender(<OrderSummaryCard order={order()} />);
    assert(view.container.textContent!.includes('@4198.50'));
    assert(!view.container.textContent!.includes('LMT@4200.00'));
    view.rerender(<OrderSummaryCard order={order({ status: 'cancelled', fillPrice: null })} />);
    assert(view.container.textContent!.includes('@—'));
    assert(view.container.textContent!.includes('Buy 4 / 1 / 3'));
    assert(view.container.textContent!.includes('Fee -0.61'));
    view.rerender(<OrderSummaryCard order={order({ status: 'filled', filled: 4, remaining: 0, fillPrice: 4199 })} />);
    assert(view.container.textContent!.includes('@4199.00'));
    assert(view.container.textContent!.includes('Buy 4 / 4 / 0'));
  } finally { cleanup(); }
});


it('retains Filled execution price with missing/inconsistent quantity and explicitly diagnoses quantity', async () => {
  await setLanguage('en');
  for (const filled of [0, NaN, -1, Infinity, undefined as unknown as number]) {
    for (const fillPrice of [4198.5, null]) {
      const view = render(<OrderSummaryCard order={order({ status: 'filled', filled, fillPrice })} />);
      try {
        assert(view.container.textContent!.includes(fillPrice === null ? '@—' : '@4198.50'));
        assert(!view.container.textContent!.includes('M@'));
        assert(view.container.querySelector('[title="Filled status; executed quantity is missing or inconsistent."]'));
      } finally { cleanup(); }
    }
  }
});
