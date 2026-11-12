import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import PositionsPanel from './PositionsPanel';
import type { PositionItem } from '../types';

const fixture: PositionItem = {
  id: 'quantity', symbol: 'MNQ', direction: 'short', quantity: -1,
  avgPrice: 28000, markPrice: 28100, pnl: -100
};

for (const quantity of [-1, -2.5, 0, 1, 2.5]) {
  test(`account table preserves signed quantity ${quantity}`, () => {
    const position = { ...fixture, quantity, direction: quantity < 0 ? 'short' as const : 'long' as const };
    const html = renderToStaticMarkup(<PositionsPanel compact positions={[position]}
      onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
    const cells = [...html.matchAll(/<td\b[^>]*>(.*?)<\/td>/g)].map(match => match[1]);
    assert.equal(cells[1], String(quantity));
    assert.equal(position.quantity, quantity, 'render must not mutate position quantity');
  });
}

test('strategy table uses its own signed quantity rather than the account quantity', () => {
  const html = renderToStaticMarkup(<PositionsPanel compact deploymentId={7}
    positions={[{ ...fixture, quantity: 3, direction: 'long' }]}
    exitTargets={{ MNQ: { sl: null, tp: null, strategyPositions: [{
      position_id: 'short-strategy', owner_id: 'spec-deployment:7', deployment_id: 7,
      strategy_name: 'Short strategy', position_qty: -1, avg_cost: 28000,
      position_opened_at: '2026-11-11T00:00:00Z', atr_value: null, atr_timeframe: null,
      initial_stop_loss_price: null, stop_loss_price: null, take_profit_price: null
    }] } }} onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
  const cells = [...html.matchAll(/<td\b[^>]*>(.*?)<\/td>/g)].map(match => match[1]);
  assert.equal(cells[1], '-1');
  assert.match(cells[0], /data-tone="negative"/);
});

test('card layout continues to display the short quantity with its sign', () => {
  const html = renderToStaticMarkup(<PositionsPanel positions={[fixture]}
    onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
  assert.match(html, /class="inlineQuantity">-1<\/span>/);
});
