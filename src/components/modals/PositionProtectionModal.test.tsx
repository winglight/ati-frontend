import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import type { PositionItem } from '@features/dashboard/types';
import type { PositionExitLevels, StrategyPositionExitSummary } from '@services/riskApi';
import PositionProtectionModal from './PositionProtectionModal';

test('position protection loads the verified lot, preserves edits across pushes, and saves both prices', async () => {
  await i18n.changeLanguage('en');
  const position: PositionItem = { id: 'mnq', symbol: 'MNQ', contractId: 42,
    localSymbol: 'MNQH7', direction: 'long', quantity: 1, avgPrice: 26550, markPrice: 26809.50, pnl: 519 };
  const copilot: StrategyPositionExitSummary = {
    position_id: 'copilot-lot', owner_id: 'copilot', deployment_id: null, strategy_name: 'Copilot',
    position_opened_at: '2026-12-17T10:00:00Z', position_qty: 1, avg_cost: 26550, atr_value: null,
    price_editable: true, stop_loss_price: null, take_profit_price: 26878.25,
    confirmed_protection: { stop_loss_price: null, stop_loss_source: null,
      saved_unconfirmed_stop_loss_price: 26771.50, last_recorded_stop_loss_price: 26750,
      take_profit_price: 26878.25, take_profit_source: 'risk_trigger' },
  };
  const submissions: PositionExitLevels[] = [];
  const props = { position, symbols: [], account: 'fixture', getToken: () => 'fixture',
    refresh: () => {}, onClose: () => {},
    save: async (_position: PositionItem, row: StrategyPositionExitSummary, levels: PositionExitLevels) => {
      assert.equal(row.position_id, copilot.position_id);
      submissions.push(levels);
      return levels;
    },
  };
  const view = render(<PositionProtectionModal {...props} />);
  try {
    assert.match(view.getByRole('dialog').textContent!, /Verified protection is unavailable/);
    view.rerender(<PositionProtectionModal {...props} rows={[copilot]} />);
    const stop = view.getByRole('spinbutton', { name: 'Stop loss' }) as HTMLInputElement;
    const target = view.getByRole('spinbutton', { name: 'Take profit' }) as HTMLInputElement;
    assert.equal(stop.value, '26771.5');
    assert.equal(target.value, '26878.25');
    fireEvent.change(target, { target: { value: '26801' } });
    view.rerender(<PositionProtectionModal {...props} rows={[{ ...copilot, take_profit_price: 26900 }]} />);
    assert.equal(target.value, '26801', 'a Risk push cannot replace an edit');
    fireEvent.change(stop, { target: { value: '26790' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    await waitFor(() => assert.deepEqual(submissions, [{ sl: 26790, tp: 26801 }]));
    assert.match((await view.findByRole('status')).textContent!, /SL 26790 · TP 26801/);

    view.rerender(<PositionProtectionModal {...props} rows={[{ ...copilot,
      position_id: 'strategy-lot', owner_id: 'spec-deployment:2', exit_level_source: 'asset_ee',
      price_editable: false }]} />);
    assert.equal((view.getByRole('spinbutton', { name: 'Stop loss' }) as HTMLInputElement).readOnly, true);
    assert.equal(view.queryByRole('button', { name: 'Save' }), null);
  } finally {
    cleanup();
  }
});
