import assert from 'node:assert/strict';
import {it} from 'node:test';
import {act, cleanup, fireEvent, render, within} from '@testing-library/react';
import i18n from '@i18n';
import type {OrderItem} from '@features/dashboard/types';
import WorkspaceOrdersTable, {orderActionLabel} from './WorkspaceOrdersTable';
import {formatOrderAge, formatOrderNumber, orderDeploymentId, orderExecutionTime, orderStrategyName} from './orderTablePresentation';

const order: OrderItem = {
  id: 'fixture', adapterId: 'fixture', symbol: 'QQQ', side: 'sell', type: 'limit',
  quantity: 40, filled: 40, status: 'filled', source: 'strategy', strategy: 'spec-deployment:43',
  deploymentId: 43, fillPrice: 677.521234, commission: -1.558396, pnl: -67.36,
  createdAt: '2026-11-09T12:00:00Z', executedAt: '2026-11-09T12:34:56Z', updatedAt: '2026-11-09T13:00:00Z'
};

it('uses exact deployment IDs and does not treat technical references as strategy names', () => {
  assert.equal(orderDeploymentId(order), 43);
  assert.equal(orderDeploymentId({...order, deploymentId: null}), 43);
  assert.equal(orderDeploymentId({...order, deploymentId: 6}), 6);
  assert.equal(orderDeploymentId({...order, deploymentId: null, strategy: 'manual'}), null);
  assert.equal(orderStrategyName(order), null);
  assert.equal(orderStrategyName({...order, strategyName: 'spec-deployment:43', strategy: 'Actual strategy'}), 'Actual strategy');
});

it('rounds display values to two or three decimals without mutating the data', () => {
  assert.equal(formatOrderNumber(order.fillPrice, 'en'), '677.521');
  assert.equal(formatOrderNumber(order.commission, 'en'), '-1.558');
  assert.equal(formatOrderNumber(2, 'en'), '2.00');
  assert.equal(formatOrderNumber(-0.00001, 'en'), '0.00');
  assert.equal(formatOrderNumber(1.123456, 'en', true), '1.123');
  assert.equal(formatOrderNumber(40, 'en', true), '40');
  assert.equal(formatOrderNumber(Infinity, 'en'), '—');
  assert.equal(formatOrderNumber(NaN, 'en'), '—');
  assert.equal(formatOrderNumber(null, 'en'), '—');
  assert.equal(order.commission, -1.558396);
});

it('only reports real execution timestamps, including partial fills and cancelled remainders', () => {
  assert.equal(orderExecutionTime(order), order.executedAt);
  assert.equal(orderExecutionTime({...order, filled: 1, status: 'working'}), order.executedAt);
  assert.equal(orderExecutionTime({...order, filled: 1, status: 'cancelled'}), order.executedAt);
  assert.equal(orderExecutionTime({...order, filled: 0, status: 'working'}), null);
  assert.equal(orderExecutionTime({...order, executedAt: null}), null);
  assert.equal(orderExecutionTime({...order, executedAt: 'invalid'}), null);
});

it('shows compact columns, actual strategy plus deployment, distinct fill/placement time and native actions', async () => {
  const language = i18n.language;
  await i18n.changeLanguage('en');
  const selected: string[] = [], details: OrderItem[] = [], cancellations: OrderItem[] = [];
  const working = {...order, id: 'working', status: 'working' as const, filled: 0, executedAt: null};
  const view = render(<WorkspaceOrdersTable orders={[order, working]} deploymentNames={{43: 'Actual QQQ strategy', 6: 'Wrong strategy'}} onSelectSymbol={value => selected.push(value)} onViewDetail={value => details.push(value)} onCancel={value => cancellations.push(value)}/>);
  try {
    const table = view.getByRole('table', {name: 'Account orders'});
    const headers = within(table).getAllByRole('columnheader').map(cell => cell.textContent);
    for (const name of ['Symbol/side', 'Fill/Qty', 'Fees', 'Action/reason', 'Filled at', 'Strategy', 'Placed at']) assert(headers.includes(name));
    assert.deepEqual(headers.slice(0, 3), ['ID', 'Order age', 'Symbol/side']);
    const rows = table.querySelectorAll('tbody tr');
    assert.equal(rows[0].children[0].textContent, 'fixture');
    assert(rows[0].textContent?.includes('Actual QQQ strategy#43'));
    assert(!table.textContent?.includes('spec-deployment:'));
    assert(!table.textContent?.includes('Wrong strategy'));
    assert(rows[0].textContent?.includes('677.521'));
    assert(rows[0].textContent?.includes('-1.558'));
    assert.equal(rows[0].querySelectorAll('time')[0].dateTime, order.executedAt);
    assert.equal(rows[0].querySelectorAll('time')[1].dateTime, order.createdAt);
    assert.equal(rows[1].querySelectorAll('time')[0].textContent, '—');
    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', {name: 'QQQ'}));
    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', {name: 'Details'}));
    fireEvent.click(within(rows[1] as HTMLElement).getByRole('button', {name: 'Cancel'}));
    assert.deepEqual(selected, ['QQQ']); assert.equal(details[0], order); assert.equal(cancellations[0], working);
  } finally {cleanup(); await i18n.changeLanguage(language);}
});

it('keeps the deployment visible when metadata is missing and localizes the new columns', async () => {
  const language = i18n.language;
  await i18n.changeLanguage('zh');
  const view = render(<WorkspaceOrdersTable orders={[{...order, executedAt: null}]} onSelectSymbol={() => {}} onViewDetail={() => {}}/>);
  try {
    assert(view.getByRole('columnheader', {name: '成交时间'}));
    assert(view.getByRole('columnheader', {name: '委托时间'}));
    assert(view.getByText('未知策略'));
    assert(view.getByText('#43'));
    assert.equal(view.container.querySelector('time')?.textContent, '—');
  } finally {cleanup(); await i18n.changeLanguage(language);}
});


it('shows specific exit evidence ahead of generic CLOSE and exit tags in both languages', async () => {
  const language = i18n.language;
  try {
    for (const [locale, takeProfit, stopLoss, reversal] of [['en', 'Take Profit', 'Stop Loss', 'Strategy reversal signal'], ['zh', '止盈', '止损', '策略反向信号']]) {
      await i18n.changeLanguage(locale);
      const cases: [Partial<OrderItem>, string][] = [
        [{positionEffect: 'CLOSE', source: 'risk', ruleId: 'TP'}, takeProfit],
        [{positionEffect: 'CLOSE', source: 'risk', ruleId: 'SL'}, stopLoss],
        [{executionKind: 'exit', notes: 'strategy_exit_take_profit'}, takeProfit],
        [{positionEffect: 'CLOSE', notes: 'strategy_exit_stop_loss'}, stopLoss],
        [{positionEffect: 'CLOSE', notes: 'strategy_reverse_signal'}, reversal],
        [{positionEffect: 'CLOSE', exitReasonSemantic: 'strategy_reversal'}, reversal],
        [{positionEffect: 'CLOSE', raw: {raw_payload: {metadata: {exit_reason_semantic: 'stop_loss'}}}}, stopLoss],
        [{positionEffect: 'CLOSE', source: 'risk', ruleId: 'Exit Rule: Custom', notes: 'strategy_exit_custom_tp'}, takeProfit],
        [{positionEffect: 'CLOSE', exitReasonSemantic: 'custom_exit_reason'}, 'custom_exit_reason'],
      ];
      for (const [fields, expected] of cases) {
        const view = render(<WorkspaceOrdersTable orders={[{...order, ...fields}]} onSelectSymbol={() => {}} onViewDetail={() => {}}/>);
        assert(view.container.querySelector('tbody tr')?.children[9].textContent?.includes(expected), JSON.stringify(fields));
        cleanup();
      }
      const view = render(<WorkspaceOrdersTable orders={[{...order, positionEffect: 'CLOSE', source: 'risk'}]} onSelectSymbol={() => {}} onViewDetail={() => {}}/>);
      assert(!view.container.querySelector('tbody tr')?.children[9].textContent?.includes(stopLoss), 'Unknown exits must not invent a stop loss');
      cleanup();
    }
  } finally {cleanup(); await i18n.changeLanguage(language);}
});

it('does not invent action or strategy reversal evidence', async () => {
  const language = i18n.language;
  try {
    await i18n.changeLanguage('en');
    assert.equal(orderActionLabel({...order, raw: {}}), '—');
    assert.equal(orderActionLabel({...order, notes: 'broker order synced'}), '—');
    assert.equal(orderActionLabel({...order, positionEffect: 'UNKNOWN'}), 'UNKNOWN');
    assert.equal(orderActionLabel({...order, positionEffect: 'OPEN', source: 'risk'}), 'Entry');
    assert.equal(orderActionLabel({...order, executionKind: 'intent', source: 'risk'}), 'Entry');
    assert(!orderActionLabel({...order, positionEffect: 'reverse', source: 'manual'}).includes('Strategy reversal'));
  } finally {await i18n.changeLanguage(language);}
});


it('formats placement age at unit boundaries, missing times and clock skew', () => {
  const now = Date.parse('2026-11-13T12:00:00Z');
  for (const [seconds, zh, en] of [[2,'2秒','2 seconds'], [59,'59秒','59 seconds'], [60,'1分钟','1 minute'], [180,'3分钟','3 minutes'], [3599,'59分钟','59 minutes'], [3600,'1小时','1 hour'], [86399,'23小时','23 hours'], [86400,'1天','1 day']] as const) {
    const placed = new Date(now - seconds * 1000).toISOString();
    assert.equal(formatOrderAge(placed, now, 'zh'), zh);
    assert.equal(formatOrderAge(placed, now, 'en'), en);
  }
  for (const invalid of [null, undefined, '', 'invalid']) assert.equal(formatOrderAge(invalid, now, 'en'), '—');
  assert.equal(formatOrderAge(new Date(now + 1000).toISOString(), now, 'zh'), '0秒');
});

it('uses the same UTC server clock for placement age in Shanghai, New York and across DST', () => {
  const before = process.env.TZ;
  try {
    for (const zone of ['Asia/Shanghai', 'America/New_York', 'UTC']) {
      process.env.TZ = zone;
      const now = Date.parse('2026-11-13T08:15:29Z');
      for (const placed of ['2026-11-12T13:40:10', '2026-11-12T13:40:10Z',
                            '2026-11-12T21:40:10+08:00', '2026-11-12 13:40:10.123456']) {
        assert.equal(formatOrderAge(placed, now, 'en'), '18 hours', `${zone}: ${placed}`);
        assert.equal(formatOrderAge(placed, now, 'zh'), '18小时', `${zone}: ${placed}`);
      }
      // The repeated New York wall hour never reinterprets a UTC server timestamp.
      const afterFallback = Date.parse('2026-11-01T07:30:00Z');
      for (const placed of ['2026-11-01T05:30:00', '2026-11-01T05:30:00Z',
                            '2026-11-01T01:30:00-04:00']) {
        assert.equal(formatOrderAge(placed, afterFallback, 'en'), '2 hours', `${zone}: ${placed}`);
      }
      assert.equal(formatOrderAge('not-a-date', now, 'en'), '—');
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

it('refreshes age locally and releases its single timer when empty or unmounted', async () => {
  const language = i18n.language;
  await i18n.changeLanguage('en');
  const originalNow = Date.now, originalSet = window.setInterval, originalClear = window.clearInterval;
  let now = Date.parse(order.createdAt!) + 2000;
  let tick: (() => void) | undefined;
  let started = 0, cleared = 0;
  Date.now = () => now;
  window.setInterval = ((callback: () => void) => { tick = callback; started++; return 123; }) as typeof window.setInterval;
  window.clearInterval = (() => {cleared++;}) as typeof window.clearInterval;
  try {
    const props = {onSelectSymbol: () => {}, onViewDetail: () => {}};
    const view = render(<WorkspaceOrdersTable orders={[order]} {...props}/>);
    assert(view.getByText('2 seconds'));
    now += 1000;
    act(() => tick?.());
    assert(view.getByText('3 seconds'));
    view.rerender(<WorkspaceOrdersTable orders={[{...order, updatedAt: new Date(now).toISOString()}]} {...props}/>);
    assert(view.getByText('3 seconds'));
    assert.equal(started, 1);
    view.rerender(<WorkspaceOrdersTable orders={[]} {...props}/>);
    assert.equal(cleared, 1);
    view.rerender(<WorkspaceOrdersTable orders={[order]} {...props}/>);
    assert.equal(started, 2);
    view.unmount();
    assert.equal(cleared, 2);
  } finally {
    cleanup(); Date.now = originalNow; window.setInterval = originalSet; window.clearInterval = originalClear;
    await i18n.changeLanguage(language);
  }
});
