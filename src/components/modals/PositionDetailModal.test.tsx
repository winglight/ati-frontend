import assert from 'node:assert/strict';
import { fireEvent, render, within } from '@testing-library/react';
import { setLanguage } from '@i18n';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';
import type { PositionItem } from '@features/dashboard/types';
import { positionActionKey, type PositionActions } from '@features/dashboard/utils/positionActions';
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

  const positionActions: PositionActions = {
    [positionActionKey(position)]: { kind: 'close', status: 'loading', requestId: 'first-close' }
  };
  view.rerender(<PositionsPanel {...props} positionActions={positionActions} />);
  const pending = selectedRow.getByRole<HTMLButtonElement>('button', { name: 'Closing…' });
  assert(pending.disabled);
  fireEvent.click(pending);
  assert.deepEqual(calls, [['MNQ', position]]);
  const otherRow = within(rows.find(row => row.textContent?.includes('MNQH7'))!);
  const otherClose = otherRow.getByRole<HTMLButtonElement>('button', { name: 'Close' });
  assert(!otherClose.disabled, 'A second contract with the same symbol can still close');
  fireEvent.click(otherClose);
  assert.deepEqual(calls, [['MNQ', position], ['MNQ', otherPosition]]);

  fireEvent.click(selectedRow.getByRole('button', { name: 'Details' }));
  assert.equal(opened, 1);
  const modal = within(view.getByRole('dialog'));
  assert(modal.getByText('Fixture Strategy'));
  assert(modal.getByText('26,081.25'));
  assert(modal.getByText('25,949.75'));
  fireEvent.click(modal.getByRole('tab', { name: 'Risk & exits' }));
  assert(modal.getByRole<HTMLButtonElement>('button', { name: 'Closing…' }).disabled);
  view.rerender(<PositionsPanel {...props} positionActions={{
    [positionActionKey(otherPosition)]: { kind: 'close', status: 'loading', requestId: 'second-close' },
    [positionActionKey(position)]: { kind: 'close', status: 'failed', error: 'Close was rejected' }
  }} />);
  assert(!selectedRow.getByRole<HTMLButtonElement>('button', { name: 'Close' }).disabled);
  assert.equal(selectedRow.getByRole('alert').textContent, 'Close was rejected');
  assert(otherRow.getByRole<HTMLButtonElement>('button', { name: 'Closing…' }).disabled);
  assert(!otherRow.queryByRole('alert'));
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
