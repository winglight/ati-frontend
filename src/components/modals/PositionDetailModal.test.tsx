import assert from 'node:assert/strict';
import { fireEvent, render, within } from '@testing-library/react';
import { setLanguage } from '@i18n';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';
import type { PositionItem } from '@features/dashboard/types';
import type { StrategyPositionExitSummary } from '@services/riskApi';

setLanguage('en');

const position: PositionItem = {
  id: 'account-position', accountId: 'fixture-account', symbol: 'MNQ', localSymbol: 'MNQZ6',
  contractId: 42, direction: 'short', quantity: -1, avgPrice: 26016, markPrice: 26014.75, pnl: 2.5,
};
const owner: StrategyPositionExitSummary = {
  position_id: 'strategy-lot', owner_id: 'spec-deployment:6', deployment_id: 6,
  strategy_name: 'Fixture Strategy', position_qty: -1, avg_cost: 26016,
  position_opened_at: '2026-11-23T14:30:00Z',
  contract_id: 42, atr_value: null, stop_loss_price: 26081.25, take_profit_price: 25949.75,
  price_editable: true,
};
const otherPosition: PositionItem = { ...position, id: 'other-position', localSymbol: 'MNQH7', contractId: 43 };
const calls: Array<[string, PositionItem]> = [];
let opened = 0;
const props = {
  compact: true,
  exactExitTargets: true,
  positions: [position, otherPosition],
  exitTargets: { 'POSITION:account-position': { sl: owner.stop_loss_price, tp: owner.take_profit_price, strategyPositions: [owner] } },
  onSelectSymbol: () => {},
  onConfigureRiskRule: () => {},
  onOpenPositionDetail: () => { opened += 1; },
  onQuickClosePosition: (symbol: string, target: PositionItem) => { calls.push([symbol, target]); },
};
const view = render(<PositionsPanel {...props} />);
try {
  const rows = within(view.getByRole('table')).getAllByRole('row');
  const selectedRow = within(rows.find(row => row.textContent?.includes('MNQZ6'))!);
  fireEvent.click(selectedRow.getByRole('button', { name: 'Close' }));
  assert.deepEqual(calls, [['MNQ', position]]);
  assert.equal(opened, 0);

  view.rerender(<PositionsPanel {...props} quickCloseStatus="loading" />);
  for (const button of within(view.getByRole('table')).getAllByRole<HTMLButtonElement>('button', { name: 'Closing…' })) {
    assert(button.disabled, 'A pending close disables the row actions across positions');
    fireEvent.click(button);
  }
  assert.equal(calls.length, 1);

  view.rerender(<PositionsPanel {...props} />);
  fireEvent.click(selectedRow.getByRole('button', { name: 'Details' }));
  assert.equal(opened, 1);
  const modal = within(view.getByRole('dialog'));
  assert(modal.getByText('Fixture Strategy'));
  assert(modal.getByText('26,081.25'));
  assert(modal.getByText('25,949.75'));
  for (const tab of modal.getAllByRole('tab')) {
    fireEvent.click(tab);
    assert(!modal.queryByRole('region', { name: 'Position protection' }));
    assert(!modal.queryByRole('button', { name: /refresh position protection|set stop loss|set take profit/i }));
  }

  fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' });
  view.rerender(<PositionsPanel {...props} deploymentId={6} />);
  assert(!within(view.getByRole('table')).queryByRole('button', { name: 'Close' }));
} finally {
  view.unmount();
}
