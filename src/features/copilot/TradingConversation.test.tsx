import assert from 'node:assert/strict';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act, cleanup, fireEvent, render, waitFor, within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import {CopilotConversation} from './CopilotPanel';
import type {TradingRun, TradingTask} from './automationApi';

class Socket extends EventTarget {
  static OPEN = 1;
  static CONNECTING = 0;
  static instance: Socket;
  readyState = 0;
  constructor() {
    super();
    Socket.instance = this;
    queueMicrotask(() => {this.readyState = Socket.OPEN; this.dispatchEvent(new Event('open'));});
  }
  send(data: string) {
    const message = JSON.parse(data);
    if (message.action === 'subscribe') {
      queueMicrotask(() => this.receive({type: 'ack', action: 'subscribe', topics: message.topics}));
    }
  }
  close() { this.readyState = 3; }
  push(payload: unknown) {
    this.receive({type: 'event', event: 'copilot.conditional.changed', payload});
  }
  private receive(message: unknown) {
    const event = new Event('message');
    Object.assign(event, {data: JSON.stringify(message)});
    this.dispatchEvent(event);
  }
}

const originalFetch = globalThis.fetch;
const originalSocket = globalThis.WebSocket;
globalThis.WebSocket = Socket as unknown as typeof WebSocket;
setLanguage('zh');
const account = {accountId: 'fixture-paper', environment: 'PAPER'};
const run: TradingRun = {id: 'b'.repeat(32), taskId: 'a'.repeat(32), revision: 2, cause: 'scheduled', name: 'MNQ',
  symbol: 'MNQ', timeframe: '5m', environment: 'PAPER', state: 'completed', createdAt: 1795791605,
  updatedAt: 1795791606, answer: '模拟任务的分析结果。',
  planMonitor: {status: 'waiting_breakout', expiresAt: 1795793400, revision: 1}};
const failures: TradingRun[] = ['COPILOT_AUTOMATION_INFERENCE_TIMEOUT', 'COPILOT_REQUEST_FAILED', 'COPILOT_TEST_FAILURE'].map((errorCode, index) => ({
  ...run, id: String(index).repeat(32), name: '失败任务', state: 'failed', answer: undefined, planMonitor: undefined, errorCode,
}));
const observation: TradingRun = {...run, id: 'c'.repeat(32), name: '行情分析示例', planMonitor: undefined,
  recommendation: 'OBSERVATION', answer: '最新成交为 100。',
  suggestedPlan: {side: 'buy', entryPrice: '100', stopLossPrice: '98', takeProfitPrices: ['110']},
  analysisNotes: ['COPILOT_AUTOMATION_PLAN_PRICE_UNSUPPORTED', 'COPILOT_CONDITIONAL_PRE_ARM_STOP_TOUCHED', 'COPILOT_TEST_NOTE']};
let task: TradingTask | undefined;
let taskReads = 0;
let historyReads = 0;
let pushedReads = 0;
const json = (value: unknown) => Response.json(value);
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input), window.location.origin);
  if (url.pathname.endsWith('/automation/tasks') || url.pathname.endsWith('/automation/tasks/' + run.taskId)) {
    if (init?.method === 'POST' || init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      task = {...account, id: run.taskId, revision: body.revision + 1, enabled: body.enabled, config: body.config};
      return json(task);
    }
    if (init?.method === 'DELETE') {
      assert.equal(url.searchParams.get('revision'), '2');
      task = undefined;
      return new Response(null, {status: 204});
    }
    taskReads++;
    return json({items: task ? [task] : [], account});
  }
  if (url.pathname.endsWith('/automation/runs/' + run.id)) {
    pushedReads++;
    return json(run);
  }
  if (url.pathname.endsWith('/automation/runs')) {
    historyReads++;
    return json({items: [observation, ...failures], nextCursor: null});
  }
  if (url.pathname.endsWith('/sessions/resolve')) return json({id: 'trading-fixture', cursor: 0, authorized: true, canAdopt: false});
  if (url.pathname.endsWith('/sessions') || url.pathname.endsWith('/messages')) return json({items: [], nextCursor: null});
  if (url.pathname.endsWith('/events')) return new Response(new ReadableStream({
    start(controller) {init?.signal?.addEventListener('abort', () => controller.close(), {once: true});},
  }));
  assert.fail('Unexpected request ' + url.pathname);
};

try {
  const store = configureStore({reducer: () => ({
    auth: {token: 'fixture-trading', user: {username: 'trading-fixture', roles: ['admin']}},
    license: {snapshot: null},
    brokerRuntime: {activeProfileId: 'fixture-profile', profiles: [{
      profileId: 'fixture-profile', brokerAccountId: account.accountId, accountDisplayName: '研究模拟账户', environment: 'PAPER',
    }]},
  })});
  const view = render(<Provider store={store}><CopilotConversation scope={{domain: 'chart', instrument: 'MNQ'}} embedded/></Provider>);
  assert.equal(taskReads, 0);
  const tab = view.getByRole('tab', {name: '交易对话'});
  fireEvent.click(tab);
  const panel = within(view.getByRole('tabpanel', {name: '交易对话'}));
  assert.equal(view.queryByRole('tab', {name: '普通对话'})?.getAttribute('aria-selected'), 'false');
  assert.equal(panel.queryByRole('dialog'), null);
  const create = view.getByRole('button', {name: '新建任务'}) as HTMLButtonElement;
  await waitFor(() => assert(!create.disabled));
  assert.equal(create.textContent, '');
  assert.ok(create.querySelector('svg'));
  assert.equal(create.parentElement?.parentElement, view.getByRole('tablist').parentElement);
  assert.equal(panel.queryByRole('button', {name: '新建任务'}), null);
  assert.ok(panel.getByText('研究模拟账户 · PAPER'));
  assert.ok(!view.container.textContent?.includes(account.accountId));
  assert.equal(taskReads, 1);
  assert.equal(historyReads, 1);
  fireEvent.click(create);
  const modal = within(view.getByRole('dialog', {name: '新建任务'}));
  assert.equal((modal.getByLabelText('交易标的') as HTMLInputElement).value, 'MNQ');
  assert.equal((modal.getByLabelText('K 线周期') as HTMLSelectElement).value, '5m');
  assert.equal((modal.getByRole('checkbox', {name: '自动订单启用 Trail Stop'}) as HTMLInputElement).checked, true);
  const zone = modal.getByRole('combobox', {name: /市场时区/}) as HTMLSelectElement;
  assert.equal(zone.value, 'America/New_York');
  fireEvent.change(modal.getByLabelText('开始时间'), {target: {value: '07:30'}});
  fireEvent.change(modal.getByLabelText('结束时间'), {target: {value: '05:00'}});
  assert.ok(modal.getByText('结束时间为次日。'));
  fireEvent.change(modal.getByLabelText('结束时间'), {target: {value: '17:00'}});
  assert.equal(modal.queryByText('结束时间为次日。'), null);
  fireEvent.change(modal.getByLabelText('定时复评间隔（分钟）'), {target: {value: '7'}});
  assert.ok(modal.getByText('按五分钟刻度对齐后，定时分析每 10 分钟执行一次。'));
  fireEvent.change(modal.getByLabelText('定时复评间隔（分钟）'), {target: {value: '10'}});
  fireEvent.click(modal.getByRole('checkbox', {name: '启用定时任务'}));
  fireEvent.submit(modal.getByRole('button', {name: '保存'}).closest('form')!);
  await waitFor(() => assert.ok(!view.queryByRole('dialog')));
  assert.equal(task?.config.timezone, 'America/New_York');
  assert.equal(task?.config.start, '07:30');
  assert.equal(task?.config.end, '17:00');
  assert.equal(task?.config.interval, 10);
  assert.equal(task?.config.trailStop, true);
  assert.equal(task?.config.maxInitialStopPoints, 100);
  assert.equal(task?.enabled, true);
  await waitFor(() => assert(panel.getByRole('button', {name: '编辑'})));

  const afterWrite = taskReads;
  await act(async () => {
    for (let i = 0; i < 10; i++) {
      Socket.instance.push({automation: true, operationId: run.taskId, revision: 1,
        runtime: {status: 'analyzing', nextAt: null, planState: null, decision: 'HOLD'}});
    }
    Socket.instance.push({automation: true, operationId: run.taskId});
    Socket.instance.push({automation: true, runId: run.id});
    await new Promise(resolve => setTimeout(resolve, 280));
  });
  assert.equal(taskReads, afterWrite, 'Runtime pushes must never refetch the task list');
  assert.equal(historyReads, 1, 'Run pushes only read the changed record');
  assert.equal(pushedReads, 1);
  assert.ok(panel.getByText('分析中'));
  assert.ok(panel.getByText('观望', {selector: 'strong'}));
  await act(async () => {
    Socket.instance.push({automation: true, operationId: run.taskId, revision: 1,
      runtime: {status: 'cooling_down', nextAt: null, planState: null, decision: 'HOLD', cooldownUntil: 1796934605}});
  });
  assert.ok(panel.getByText('平仓后冷却中'));
  assert.ok(panel.getByText(/^冷却至/));
  assert.equal(taskReads, afterWrite);
  for (const name of ['编辑', '暂停', '删除']) {
    const action = panel.getByRole('button', {name});
    assert.equal(action.textContent, '');
    assert.ok(action.querySelector('svg'));
  }
  const history = within(panel.getByRole('region', {name: '执行记录'}));
  const observationTitle = history.getByText('行情观察', {selector: 'summary strong'});
  assert.equal(observationTitle.getAttribute('title'), '行情分析示例');
  const observationRow = observationTitle.closest('summary')!;
  assert.equal(observationRow.querySelector('[data-state]'), null);
  assert.match(observationRow.querySelector('time')?.textContent ?? '', /:05/);
  assert.equal(history.getAllByText('错误', {selector: '[data-state="error"]'}).length, failures.length);
  fireEvent.click(observationTitle);
  assert.ok(history.getByText('最新成交为 100。'));
  assert.ok(history.getByText(/^建议价位 · 仅供分析/));
  assert.ok(history.getByText('建议价位未能对应本次快照中可用于执行的价格，未启动监控。'));
  assert.ok(history.getByText('价格已触及计划止损，未启动监控。'));
  assert.ok(history.getByText('这条分析提示的详情暂不可用。'));
  assert.ok(!history.queryByText(/COPILOT_TEST_NOTE|COPILOT_TEST_FAILURE/));
  for (const message of [
    'AI 推理未在本轮分析时限内完成。',
    '本次执行失败，原记录未保存具体原因。',
    '本次执行失败，具体原因暂不可用。',
  ]) {
    const explanation = history.getByText(message);
    assert.ok(explanation.closest('summary'));
    assert.equal(explanation.closest('details')?.open, false);
  }
  const initialMonitor = history.getByText(/^等待突破收盘/);
  assert.equal(initialMonitor.closest('details')?.open, false);
  run.planMonitor = {status: 'waiting_retest', expiresAt: 1795793400, revision: 2};
  await act(async () => {
    Socket.instance.push({automation: true, runId: run.id});
    Socket.instance.push({automation: true, operationId: run.taskId, revision: 1,
      runtime: {status: 'monitoring_plan', nextAt: null, planState: 'waiting_retest',
        decision: 'CONDITIONAL', planExpiresAt: 1795793400}});
  });
  await waitFor(() => assert.ok(history.getByText(/^等待.*回踩/)));
  assert.ok(panel.getByText('计划监控中 · AI 复评已暂停'));
  assert.equal(historyReads, 1);
  assert.equal(taskReads, afterWrite);
  assert.equal(pushedReads, 2);
  const pendingConclusion = history.getByText(/^等待.*回踩/).closest('summary')!;
  assert.equal(pendingConclusion.querySelector('strong')?.textContent?.trim(), '暂无结论');
  assert.match(pendingConclusion.textContent ?? '', /MNQ · 5m · PAPER/);
  fireEvent.click(pendingConclusion);
  assert.ok(history.getByText('模拟任务的分析结果。'));

  run.planMonitor = {status: 'waiting_review', touchAt: '2026-12-10T20:24:59Z',
    reviewAt: 1796934605, expiresAt: 1796934608, revision: 3};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/^已触及入场价.*下次复核/)));
  assert.ok(history.getByText(/^首次触及入场价/));
  run.planMonitor = {status: 'invalidated', reason: 'COPILOT_CONDITIONAL_TOUCH_REVIEW_NO_REBOUND', revision: 4};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/下一次复核时，成交价仍在入场价或其下方/)));

  run.planMonitor = {status: 'waiting_data_review', reason: 'COPILOT_CONDITIONAL_TRADE_GAP_UNVERIFIED',
    reviewAt: 1796934605, revision: 5};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/等待本轮计划复核.*部分逐笔成交无法核验/)));

  await act(async () => {setLanguage('en');});
  await waitFor(() => assert.ok(history.getByText(/Waiting for the scheduled review.*Some trades could not be verified/)));
  run.planMonitor = {status: 'expired', reason: 'COPILOT_CONDITIONAL_TRADE_GAP_UNVERIFIED', revision: 6};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/Monitoring expired.*no entry order was sent/)));
  run.planMonitor = {status: 'waiting_price', expiresAt: 1796934700, revision: 7};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/Waiting for the latest price/)));
  run.planMonitor = {status: 'cancelled', reason: 'COPILOT_AUTOMATION_LIMIT_EXPIRED', revision: 8};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/the unfilled quantity was cancelled/)));
  run.planMonitor = {status: 'unknown_future_state', reason: 'COPILOT_UNKNOWN_FUTURE_REASON', revision: 9};
  await act(async () => {Socket.instance.push({automation: true, runId: run.id});});
  await waitFor(() => assert.ok(history.getByText(/Monitoring status unavailable.*Details about this monitoring status are unavailable/)));
  assert.ok(!history.queryByText(/waiting_data_review|COPILOT_CONDITIONAL_TRADE_GAP_UNVERIFIED|unknown_future_state|COPILOT_UNKNOWN_FUTURE_REASON/));
  await act(async () => {setLanguage('zh');});

  fireEvent.click(panel.getByRole('button', {name: '编辑'}));
  const edit = within(view.getByRole('dialog', {name: '编辑交易任务'}));
  fireEvent.change(edit.getByLabelText('任务名称'), {target: {value: '改名后'}});
  const cooldown = edit.getByRole('spinbutton', {name: '平仓后冷却（分钟）'}) as HTMLInputElement;
  assert.equal(cooldown.value, '5');
  fireEvent.change(cooldown, {target: {value: '10'}});
  const maxStop = edit.getByRole('spinbutton', {name: '最大初始止损（点）'}) as HTMLInputElement;
  assert.equal(maxStop.value, '100');
  fireEvent.change(maxStop, {target: {value: '0'}});
  assert.equal((edit.getByRole('button', {name: '保存'}) as HTMLButtonElement).disabled, true);
  fireEvent.change(maxStop, {target: {value: '65.25'}});
  fireEvent.click(edit.getByRole('checkbox', {name: '自动订单启用 Trail Stop'}));
  fireEvent.submit(edit.getByRole('button', {name: '保存'}).closest('form')!);
  await waitFor(() => assert.ok(!view.queryByRole('dialog')));
  assert.equal(task?.config.name, '改名后');
  assert.equal(task?.config.cooldownMinutes, 10);
  assert.equal(task?.config.trailStop, false);
  assert.equal(task?.config.maxInitialStopPoints, 65.25);
  assert.equal(task?.enabled, true, 'Editing an enabled schedule keeps it enabled');
  fireEvent.click(panel.getByRole('button', {name: '编辑'}));
  const reopened = within(view.getByRole('dialog', {name: '编辑交易任务'}));
  assert.equal((reopened.getByRole('checkbox', {name: '自动订单启用 Trail Stop'}) as HTMLInputElement).checked, false);
  assert.equal((reopened.getByRole('spinbutton', {name: '最大初始止损（点）'}) as HTMLInputElement).value, '65.25');
  fireEvent.click(reopened.getByRole('button', {name: '取消'}));
  fireEvent.click(panel.getByRole('button', {name: '删除'}));
  fireEvent.click(within(view.getByRole('dialog', {name: '删除交易任务'})).getByRole('button', {name: '删除'}));
  await waitFor(() => assert.ok(!view.queryByRole('dialog')));
  assert.ok(history.getByText('模拟任务的分析结果。'), 'Deleting a task retains its historical output');
  await act(async () => {Socket.instance.push({automation: true, resync: true});});
  await waitFor(() => assert.equal(historyReads, 2, 'Recovery pushes trigger one history read'));
  fireEvent.click(view.getByRole('tab', {name: '普通对话'}));
  assert.ok(view.getByRole('tabpanel', {name: '普通对话'}));
} finally {
  cleanup();
  clearSessionCaches();
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalSocket;
  setLanguage('en');
}
