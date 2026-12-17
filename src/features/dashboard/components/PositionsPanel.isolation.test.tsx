import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import PositionsPanel from './PositionsPanel';
import type { PositionItem } from '../types';
import type { StrategyPositionExitSummary } from '@services/riskApi';
import { mergeExitOverlayItems, positionExitTargetKey, resolveVerifiedPositionExitTarget } from '@pages/dashboardExitTargets';
import i18n from '@i18n';

const position: PositionItem = {
  id: 'fixture-position', symbol: 'MNQ', localSymbol: 'MNQZ6', contractId: 815824267,
  direction: 'long', quantity: 3, avgPrice: 28000, markPrice: 28100, pnl: 600
};
const allocations: StrategyPositionExitSummary[] = [
  { position_id: 'fixture-a', owner_id: 'spec-deployment:6', deployment_id: 6,
    strategy_name: 'ATR Strategy A', position_qty: 1, avg_cost: 27900,
    position_opened_at: '2026-11-04T05:00:00Z', atr_value: 35.75, atr_timeframe: '3m',
    entry_atr_value: 30.5, initial_stop_loss_price: 27839,
    stop_loss_price: 27828.5, take_profit_price: 28329 },
  { position_id: 'fixture-b', owner_id: 'spec-deployment:44', deployment_id: 44,
    strategy_name: 'Fixed Strategy B', position_qty: 2, avg_cost: 28050,
    position_opened_at: '2026-11-04T06:00:00Z', atr_value: null, atr_timeframe: null,
    stop_loss_price: 28010, take_profit_price: 28130 }
];
const render = (positions: PositionItem[], strategyPositions: StrategyPositionExitSummary[]) =>
  renderToStaticMarkup(<PositionsPanel positions={positions}
    exitTargets={{ 'CONTRACT:815824267': { sl: null, tp: null, strategyPositions } }}
    onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);

test('same-contract strategies render their own quantity, ATR and targets', () => {
  const html = render([position], allocations);
  assert.match(html, /ATR Strategy A · #6 · 1/);
  assert.match(html, /Fixed Strategy B · #44 · 2/);
  for (const value of ['35.75', '30.50', '27,839.00', '27,828.50', '28,329.00', '28,010.00', '28,130.00']) {
    assert.ok(html.includes(value), `Missing allocation value ${value}`);
  }
  assert.doesNotMatch(render([{ ...position, contractId: 999, localSymbol: 'MNQH7' }], allocations),
    /ATR Strategy A|Fixed Strategy B/);
});

test('a strategy covering the full position renders one detail block and one current ATR', () => {
  const [allocation] = allocations;
  const html = render([{ ...position, quantity: allocation.position_qty }], [allocation]);
  assert.equal((html.match(/class="positionDetails"/g) ?? []).length, 1);
  assert.equal((html.match(/28,100\.00/g) ?? []).length, 1);
  assert.equal((html.match(/35\.75/g) ?? []).length, 1);
  assert.match(html, /ATR Strategy A · #6 · 1/);
  assert.match(html, /30\.50/);

  const partial = render([position], [allocation]);
  assert.equal((partial.match(/class="positionDetails"/g) ?? []).length, 2);
  assert.match(partial, /28,000\.00/);
  assert.match(partial, /27,900\.00/);
});

test('authoritative missing/reopened protection removes prior lifecycle targets', () => {
  const old = { sl: 27828.5, tp: 28329, strategyPositions: allocations };
  const next = mergeExitOverlayItems({ MNQ: old }, { MNQ: 35.75 }, [
    { symbol: 'MNQ', sl: null, tp: null, atr: null, strategyPositions: [] }
  ]);
  const html = render([position], next.targets.MNQ.strategyPositions ?? []);
  assert.doesNotMatch(html, /ATR Strategy A|Fixed Strategy B|27,828.50|28,329.00/);
  assert.equal(next.targets.MNQ.sl, null);
  assert.equal(next.atrValues.MNQ, null);
});


test('compact positions retain costs, quote, ATR and verified protection without borrowing another contract',()=>{
  const html = renderToStaticMarkup(<PositionsPanel compact positions={[{...position,quantity:1}]}
    exitTargets={{'CONTRACT:815824267':{sl:null,tp:null,strategyPositions:[allocations[0]]}}}
    onSelectSymbol={()=>{}} onConfigureRiskRule={()=>{}}/>);
  for(const value of ['28,000.00','28,100.00','35.75','27,828.50','28,329.00','>SL<','>TP<'])assert(html.includes(value),value);
  const wrongContract = renderToStaticMarkup(<PositionsPanel compact positions={[{...position,contractId:999}]}
    exitTargets={{'CONTRACT:815824267':{sl:123,tp:456,strategyPositions:allocations}}}
    onSelectSymbol={()=>{}} onConfigureRiskRule={()=>{}}/>);
  assert(!wrongContract.includes('35.75'));
  assert(!wrongContract.includes('27,828.50'));
});

test('compact SL displays a single price without status text in either language', async () => {
  const renderStopCell = (current: number | null, recorded: number | null, saved: number | null) => {
    const owner = {
      ...allocations[0], stop_loss_price: current, take_profit_price: 27422.75,
      confirmed_protection: {
        stop_loss_price: current, stop_loss_source: current == null ? null : 'broker_stp' as const,
        take_profit_price: 27422.75, take_profit_source: 'risk_trigger' as const,
        last_recorded_stop_loss_price: recorded, saved_unconfirmed_stop_loss_price: saved,
      },
    };
    const panel = document.createElement('div');
    panel.innerHTML = renderToStaticMarkup(<PositionsPanel compact exactExitTargets
      positions={[{ ...position, quantity: 1 }]}
      exitTargets={{ 'POSITION:fixture-position': { sl: current, tp: 27422.75, strategyPositions: [owner] } }}
      onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
    const stopColumn = [...panel.querySelectorAll('th')].findIndex(heading => heading.textContent === 'SL');
    return panel.querySelectorAll<HTMLTableCellElement>('tbody td')[stopColumn];
  };

  const originalLanguage = i18n.language;
  try {
    for (const language of ['en', 'zh']) {
      await i18n.changeLanguage(language);
      const savedOnly = renderStopCell(null, null, 27176.25);
      const scenarios = [
        [savedOnly, '27,176.25', 'sl_saved_pending'],
        [renderStopCell(27165, 27150, 27176.25), '27,176.25', 'sl_saved_pending'],
        [renderStopCell(null, 27150, 27176.25), '27,176.25', 'sl_saved_pending'],
        [renderStopCell(null, 27150, null), '27,150.00', 'sl_last_recorded'],
        [renderStopCell(null, null, null), '—', null],
      ] as const;
      for (const [cell, expectedPrice, status] of scenarios) {
        assert.equal(cell.textContent, expectedPrice);
        assert.equal(cell.getAttribute('title'), status ? i18n.t(`dashboard.positions.${status}`) : null);
      }
      assert.equal(savedOnly.style.color, '');
    }
  } finally {
    await i18n.changeLanguage(originalLanguage);
  }
});


test('compact TP displays the verified lot strategy reference when an active trigger is absent', async () => {
  const scope = {
    nativeAccountId: 'fixture-native', brokerAccountId: 'fixture-account',
    brokerProfileId: 'fixture-profile', environment: 'PAPER'
  };
  const holding = { ...position, quantity: 1, accountId: scope.nativeAccountId };
  const lot: StrategyPositionExitSummary = {
    ...allocations[0],
    contract_id: holding.contractId,
    local_symbol: holding.localSymbol,
    broker_account_id: scope.brokerAccountId,
    broker_profile_id: scope.brokerProfileId,
    broker_environment: scope.environment,
    take_profit_price: 28050.48,
    confirmed_protection: {
      stop_loss_price: null, stop_loss_source: null,
      take_profit_price: null, take_profit_source: null,
    }
  };
  const renderTakeProfit = (row: StrategyPositionExitSummary, ownershipStatus = 'verified') => {
    const target = resolveVerifiedPositionExitTarget(holding, {
      [`CONTRACT:${holding.contractId}`]: { sl: null, tp: 99999, strategyPositions: [row], ownershipStatus }
    }, scope);
    const panel = document.createElement('div');
    panel.innerHTML = renderToStaticMarkup(<PositionsPanel compact exactExitTargets positions={[holding]}
      exitTargets={target ? { [positionExitTargetKey(holding)]: target } : {}}
      onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
    const column = [...panel.querySelectorAll('th')].findIndex(heading => heading.textContent === 'TP');
    return { target, cell: panel.querySelectorAll<HTMLTableCellElement>('tbody td')[column] };
  };

  const originalLanguage = i18n.language;
  try {
    await i18n.changeLanguage('en');
    const reference = renderTakeProfit(lot);
    assert.equal(reference.target?.tp, null);
    assert.equal(reference.cell.textContent, '28,050.50');
    assert.equal(reference.cell.title, 'Strategy take-profit reference');
    assert.equal(reference.cell.style.color, '');
    const active = renderTakeProfit({
      ...lot,
      confirmed_protection: {
        stop_loss_price: null, stop_loss_source: null,
        take_profit_price: 28100, take_profit_source: 'risk_trigger',
      }
    });
    assert.equal(active.target?.tp, 28100);
    assert.equal(active.cell.textContent, '28,100.00');
    assert.equal(active.cell.title, 'Risk-managed take-profit trigger');

    for (const missing of [
      renderTakeProfit(lot, 'unavailable'),
      renderTakeProfit({ ...lot, broker_account_id: 'another-account' }),
      renderTakeProfit({ ...lot, confirmed_protection: undefined }),
      renderTakeProfit({ ...lot, deployment_id: null, owner_id: 'MANUAL' }),
      renderTakeProfit({ ...lot, take_profit_price: null }),
    ]) {
      assert.equal(missing.cell.textContent, '-');
      assert.equal(missing.cell.title, '');
    }
  } finally {
    await i18n.changeLanguage(originalLanguage);
  }
});

test('strategy scope uses verified allocations and never borrows the account net PnL or another deployment',()=>{
  const html=renderToStaticMarkup(<PositionsPanel compact deploymentId={6} positions={[position]} exitTargets={{'CONTRACT:815824267':{sl:null,tp:null,strategyPositions:allocations}}} onSelectSymbol={()=>{}} onConfigureRiskRule={()=>{}}/>);
  assert(html.includes('27,900.00'));assert(html.includes('27,828.50'));assert(!html.includes('28,010.00'));assert(!html.includes('+600.00'));
});

test('an account short displays the broker cost and the strategy SL and TP', () => {
  const short = { ...position, symbol: 'QQQ', localSymbol: 'QQQ', contractId: 320227571,
    direction: 'short' as const, quantity: -40, avgPrice: 661, markPrice: 665.93, pnl: -197.40 };
  const owner = { ...allocations[0], position_qty: -40, avg_cost: 655.45,
    contract_id: short.contractId, local_symbol: 'QQQ', stop_loss_price: 657.45, take_profit_price: 651.45 };
  const html = renderToStaticMarkup(<PositionsPanel compact positions={[short]}
    exitTargets={{ 'CONTRACT:320227571': { sl: 657.45, tp: 651.45, strategyPositions: [owner] } }}
    onSelectSymbol={() => {}} onConfigureRiskRule={() => {}} />);
  assert.match(html, />-40<.*>661\.00<.*>657\.45<.*>651\.45<.*>-197\.40</);
  assert.doesNotMatch(html, /655\.45|Strategy entry cost|策略入场成本/);
});
