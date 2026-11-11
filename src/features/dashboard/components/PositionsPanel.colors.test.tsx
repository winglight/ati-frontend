import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import PositionsPanel from './PositionsPanel';
import { POSITION_PRICE_COLORS, positionPriceStyle } from '@utils/positionPriceColors';
import type { PositionItem } from '../types';

const fixture: PositionItem = {
  id: 'colors', symbol: 'MNQ', direction: 'long', quantity: 1,
  avgPrice: 28000, markPrice: 28100, pnl: 100
};
for (const theme of ['light', 'dark', 'system']) {
  for (const compact of [true, false]) {
    for (const quantity of [1, -1]) {
      test(`${theme} ${compact ? 'table' : 'card'} ${quantity > 0 ? 'long' : 'short'} uses chart semantic colors`, () => {
        const html = renderToStaticMarkup(<div data-theme={theme}><PositionsPanel compact={compact}
          positions={[{ ...fixture, quantity, direction: quantity > 0 ? 'long' : 'short' }]}
          exitTargets={{ MNQ: { sl: 27900, tp: 28300 } }}
          onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} /></div>);
        for (const [color, value] of [[POSITION_PRICE_COLORS.cost, '28,000.00'],
          [POSITION_PRICE_COLORS.latest, '28,100.00'], [POSITION_PRICE_COLORS.stopLoss, '27,900.00'],
          [POSITION_PRICE_COLORS.takeProfit, '28,300.00']]) {
          assert.ok(html.includes(`style="color:${color}">${value}`), `${color}: ${value}`);
        }
      });
    }
  }
}
test('missing or non-finite price has no semantic color, including flat protection cells', () => {
  for (const kind of Object.keys(POSITION_PRICE_COLORS) as (keyof typeof POSITION_PRICE_COLORS)[]) {
    for (const value of [null, undefined, NaN, Infinity, -Infinity]) assert.deepEqual(positionPriceStyle(kind, value), {});
    assert.deepEqual(positionPriceStyle(kind, 0), { color: POSITION_PRICE_COLORS[kind] });
  }
  const html = renderToStaticMarkup(<PositionsPanel compact positions={[{ ...fixture, quantity: 0 }]}
    exitTargets={{ MNQ: { sl: 27900, tp: 28300 } }}
    onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
  assert.ok(!html.includes(`style="color:${POSITION_PRICE_COLORS.stopLoss}"`));
  assert.ok(!html.includes(`style="color:${POSITION_PRICE_COLORS.takeProfit}"`));
});
test('desktop and mobile charts use the same shared tokens as the positions list', () => {
  for (const file of ['src/features/dashboard/components/MarketMonitorPanel.tsx', 'src/pages/MobileMonitorPage.tsx']) {
    const source = readFileSync(file, 'utf8');
    for (const kind of Object.keys(POSITION_PRICE_COLORS)) assert.ok(source.includes(`color: POSITION_PRICE_COLORS.${kind}`));
  }
});

test('strategy-scoped table and allocation cards color their own prices', () => {
  for (const compact of [true, false]) {
    const html = renderToStaticMarkup(<PositionsPanel compact={compact} deploymentId={7}
      positions={[fixture]} exitTargets={{ MNQ: { sl: null, tp: null, strategyPositions: [{
        position_id: 'strategy-position', owner_id: 'spec-deployment:7', deployment_id: 7,
        strategy_name: 'Fixture', position_qty: 1, avg_cost: 28010,
        position_opened_at: '2026-11-11T00:00:00Z',
        atr_value: null, atr_timeframe: null, initial_stop_loss_price: 27800,
        stop_loss_price: 27910, take_profit_price: 28310
      }] } }} onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
    for (const [color, value] of [[POSITION_PRICE_COLORS.cost, '28,010.00'],
      [POSITION_PRICE_COLORS.stopLoss, '27,910.00'], [POSITION_PRICE_COLORS.takeProfit, '28,310.00']]) {
      assert.ok(html.includes(`style="color:${color}">${value}`));
    }
  }
});
test('unavailable targets render neutral placeholders in both layouts', () => {
  for (const compact of [true, false]) {
    const html = renderToStaticMarkup(<PositionsPanel compact={compact} positions={[fixture]}
      exitTargets={{ MNQ: { sl: null, tp: null } }}
      onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
    assert.ok(!html.includes(`style="color:${POSITION_PRICE_COLORS.stopLoss}"`));
    assert.ok(!html.includes(`style="color:${POSITION_PRICE_COLORS.takeProfit}"`));
  }
});
