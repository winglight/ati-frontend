import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from '@i18n';
import OptimizationReports from './OptimizationReports';
import type { OptimizationTask } from './reportsApi';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const originalFetch = globalThis.fetch;
const taskId = 'SECRET_TASK_ID_4285';
const unknownState = 'SECRET_UNKNOWN_STATE_937';
const secret = 'SECRET_ERROR_JSON_234';
const evidence: OptimizationTask['evidence'] = {
  scope: { from: '2026-10-01T00:00:00Z', toExclusive: '2026-11-01T00:00:00Z' },
  ledger: { metrics: { netRealizedPnl: '7.50', grossRealizedPnl: '8.50', fees: '1.00', tradeCount: 1, winRate: 1, currency: 'USD', profitFactor: null }, quality: { status: 'COMPLETE', issues: [] }, ledgerRevision: 'SECRET_LEDGER_ID_42' },
  specHash: 'SECRET_SPEC_HASH_29', latestVersionId: 81423, configurations: []
};
const base: OptimizationTask = { id: taskId, kind: 'TASK', name: 'Momentum', packageId: 1, revision: 1, state: 'ASSESSMENT_READY', evidenceHash: 'SECRET_EVIDENCE_HASH_52', previewHash: 'SECRET_PREVIEW_HASH_53', createdAt: '2026-10-20T00:00:00Z', evidence };
const states: Array<[string, string, string]> = [
  ['ASSESSMENT_READY', '评估已就绪', 'Assessment ready'],
  ['WAITING_AGENT', '等待后续研究', 'Awaiting further research'],
  ['NATIVE_PENDING', '原生命令待对账', 'Native action awaiting reconciliation'],
  ['STUDY_BOUND', '已关联 Study', 'Study linked'],
  ['KEEP', '保持配置', 'Keep configuration'],
  ['REJECT', '不采纳', 'Reject'],
  ['CANCELLED', '已停止跟进', 'Follow-up stopped'],
  ['CANDIDATE_FROZEN', '候选已冻结', 'Candidate frozen'],
  ['COMPARISON_PENDING', '对照待处理', 'Comparison pending'],
  ['COMPARISON_READY', '对照已就绪', 'Comparison ready'],
  ['FORWARD_RUNNING', '前向验证已启动', 'Forward validation started'],
  ['FORWARD_WAITING_SESSION', '等待下个交易时段', 'Waiting for the next trading session'],
  ['FORWARD_COMPLETED', '前向验证通过', 'Forward validation passed'],
  ['FORWARD_FAILED', '前向验证已终止，原因待核对', 'Forward validation ended; reason unavailable'],
  ['FORWARD_STOPPED', '前向已停止', 'Forward validation stopped'],
  ['APPLICATION_PENDING', '配置等待应用', 'Configuration awaiting application'],
  ['APPLIED_WAITING_ACTIVATION', '等待新交易生效', 'Awaiting activation on new trades'],
  ['EFFECT_TRACKING', '效果跟踪中', 'Tracking effects'],
  ['EFFECT_CONFIGURATION_CHANGED', '配置已变更，效果待核对', 'Configuration changed; effects need review'],
  ['REVIEW_PENDING', '复评待处理', 'Review pending'],
  ['REVIEW_DUE', '待复评', 'Review due'],
  ['REVIEWED', '已复评', 'Reviewed']
];
const stateTasks = states.slice(1).map(([state], index): OptimizationTask => ({ ...base, id: `hidden-state-task-${index}`, name: `State fixture ${index}`, state }));
const forwardSummary = stateTasks.find(task => task.state === 'FORWARD_RUNNING')!;
const forwardDetail: OptimizationTask = { ...forwardSummary, forward: { state: 'WAITING_SESSION', protocol: {}, sessions: [], verdict: { status: 'INSUFFICIENT' } } };
const failedVerdicts: Array<{ task: OptimizationTask; zh: string; en: string }> = [
  { task: { ...base, id: 'failed-detail-1', name: 'Failed acceptance', state: 'FORWARD_FAILED', forward: { state: 'FAILED', protocol: {}, sessions: [], verdict: { status: 'FAILED' } } }, zh: '前向验收未通过', en: 'Forward validation did not meet acceptance criteria' },
  { task: { ...base, id: 'failed-detail-2', name: 'Insufficient evidence', state: 'FORWARD_FAILED', forward: { state: 'FAILED', protocol: {}, sessions: [], verdict: { status: 'INSUFFICIENT' } } }, zh: '前向验证已终止，证据不足', en: 'Forward validation ended; insufficient evidence' },
  { task: { ...base, id: 'failed-detail-3', name: 'Unknown verdict', state: 'FORWARD_FAILED', forward: { state: 'FAILED', protocol: {}, sessions: [], verdict: { status: 'SECRET_UNKNOWN_VERDICT_777' } } }, zh: '前向验证已终止，原因待核对', en: 'Forward validation ended; reason unavailable' }
];
const unknown: OptimizationTask = { ...base, id: 'SECRET_OTHER_TASK_ID_56', name: 'Unknown strategy', packageId: 2, state: unknownState, plan: { objective: 'Unknown plan', axis: 'SECRET_UNKNOWN_AXIS_21', economicTolerance: 0, reviewMonths: 1, maxCandidates: null, stopCondition: 'Stop' } };
const planned: OptimizationTask = { ...base, plan: { objective: 'Improve exits', axis: 'EE', economicTolerance: 3, reviewMonths: 2, maxCandidates: null, stopCondition: 'Drawdown limit' } };
const calls: Array<{ url: string; method: string; body: unknown }> = [];
let mode: 'normal' | 'planned' | 'error' | 'conflict' | 'contract' = 'normal';
let previewError: { status: number; detail: unknown; topLevelCode?: string } | null = null;
const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const parsed = new URL(String(input), 'http://localhost');
  const url = parsed.pathname + parsed.search;
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
  calls.push({ url, method, body });
  if (method === 'GET' && url === '/spec/reports/v2/optimization') return json({ items: [mode === 'planned' ? planned : base, ...stateTasks, ...failedVerdicts.map(({ task }) => task), unknown] });
  if (method === 'GET' && url === '/spec/reports/v2/optimization/strategies') return json({ items: [{ packageId: 1, name: 'Momentum' }] });
  if (method === 'GET' && url === `/spec/reports/v2/optimization/${encodeURIComponent(taskId)}`) return json(mode === 'planned' ? planned : base);
  if (method === 'GET' && url === `/spec/reports/v2/optimization/${encodeURIComponent(unknown.id)}`) return json(unknown);
  if (method === 'GET' && url === `/spec/reports/v2/optimization/${encodeURIComponent(forwardSummary.id)}`) return json(forwardDetail);
  const failedTask = failedVerdicts.find(({ task }) => url === `/spec/reports/v2/optimization/${encodeURIComponent(task.id)}`)?.task;
  if (method === 'GET' && failedTask) return json(failedTask);
  if (method === 'POST' && url === '/spec/reports/v2/optimization/assessment/preview') {
    if (mode === 'error') return json({ detail: `request ${taskId}: ${secret} {"private":"${secret}"}` }, 500);
    if (mode === 'contract' && previewError) return json({ detail: previewError.detail, ...(previewError.topLevelCode ? { code: previewError.topLevelCode } : {}) }, previewError.status);
    if (mode === 'normal') return json({ ...base, kind: 'PREVIEW' });
    throw new Error('Unexpected preview request for current mock scenario');
  }
  if (mode === 'conflict' && method === 'POST' && url === `/spec/reports/v2/optimization/${encodeURIComponent(taskId)}/commands/commit_plan`) return json({ detail: `conflict ${taskId}: ${secret} {"private":"${secret}"}` }, 409);
  throw new Error(`Unexpected mocked request: ${method} ${url}`);
};
const noSecrets = (text: string): void => {
  for (const value of [taskId, unknown.id, unknownState, 'SECRET_UNKNOWN_AXIS_21', 'SECRET_UNKNOWN_VERDICT_777', secret, 'SECRET_LEDGER_ID_42', 'SECRET_SPEC_HASH_29', 'SECRET_EVIDENCE_HASH_52', 'SECRET_PREVIEW_HASH_53', '81423']) {
    assert(!text.includes(value), `Technical data leaked into UI: ${value}`);
  }
};
const switchLanguage = async (language: string): Promise<void> => { await act(async () => { await i18n.changeLanguage(language); }); };
const bodyText = (): string => document.body.textContent ?? '';
const expectText = (scope: HTMLElement, text: string): void => { assert(within(scope).queryByText(text), `Missing visible text: ${text}`); };
const expectNoExtraRequests = async (count: number): Promise<void> => {
  await act(async () => { await Promise.resolve(); });
  assert(calls.length === count, 'Changing language must not issue a request');
};
try {
  await switchLanguage('zh');
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
  await screen.findByText('Momentum');
  let table = screen.getByRole('table');
  for (const label of ['策略', '评估范围', '实际净 PnL', '研究目标', '状态']) expectText(table, label);
  for (const [index, [, zh]] of states.entries()) {
    const name = index === 0 ? 'Momentum' : `State fixture ${index - 1}`;
    const row = within(table).getByText(name).closest('tr');
    assert(row, `Row missing: ${name}`);
    expectText(row!, zh);
  }
  for (const scenario of failedVerdicts) {
    const row = within(table).getByText(scenario.task.name).closest('tr');
    assert(row, 'Failed verdict summary exists');
    expectText(row!, scenario.zh);
  }
  expectText(table, '状态待核对');
  expectText(table, '方向待核对');
  noSecrets(bodyText());
  const initialRequests = calls.length;
  await switchLanguage('en');
  for (const label of ['Strategy', 'Assessment period', 'Actual net PnL', 'Research objective', 'Status']) expectText(table, label);
  for (const [index, [, , en]] of states.entries()) {
    const name = index === 0 ? 'Momentum' : `State fixture ${index - 1}`;
    const row = within(table).getByText(name).closest('tr');
    assert(row, `Row missing: ${name}`);
    expectText(row!, en);
  }
  for (const scenario of failedVerdicts) {
    const row = within(table).getByText(scenario.task.name).closest('tr');
    assert(row, 'Failed verdict summary exists');
    expectText(row!, scenario.en);
  }
  expectText(table, 'Status unavailable');
  expectText(table, 'Direction unavailable');
  noSecrets(bodyText());
  await expectNoExtraRequests(initialRequests);

  fireEvent.click(screen.getAllByRole('button', { name: 'View task' })[0]);
  const detail = await screen.findByRole('region', { name: 'Momentum' });
  await waitFor(() => assert(calls.filter(call => call.url.endsWith(encodeURIComponent(taskId))).length === 2, 'Detail synchronization completed'));
  fireEvent.click(within(detail).getByRole('button', { name: /^2\s*Research plan$/ }));
  fireEvent.click(within(detail).getByRole('button',{name:'Edit research plan'}));
  const draftDialog=screen.getByRole('dialog',{name:'Edit research plan'});
  const objective = within(draftDialog).getByLabelText('Research objective') as HTMLTextAreaElement;
  const stop = within(draftDialog).getByLabelText('Stop condition') as HTMLTextAreaElement;
  fireEvent.change(objective, { target: { value: 'Protect the downside' } });
  fireEvent.change(stop, { target: { value: 'Stop at limit' } });
  const countBeforePlanSwitch = calls.length;
  await switchLanguage('zh');
  assert((within(draftDialog).getByLabelText('优化目标') as HTMLTextAreaElement).value === 'Protect the downside', 'Objective must survive language changes');
  assert((within(draftDialog).getByLabelText('停止条件') as HTMLTextAreaElement).value === 'Stop at limit', 'Stop condition must survive language changes');
  await expectNoExtraRequests(countBeforePlanSwitch);
  await switchLanguage('en');
  assert((within(draftDialog).getByLabelText('Research objective') as HTMLTextAreaElement).value === 'Protect the downside', 'Objective must survive switching back');
  assert((within(draftDialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value === 'Stop at limit', 'Stop condition must survive switching back');
  await expectNoExtraRequests(countBeforePlanSwitch);
  noSecrets(detail.textContent ?? '');
  fireEvent.keyDown(document,{key:'Escape'});
  fireEvent.click(within(detail).getByRole('button', { name: '← Back to optimization tasks' }));
  await waitFor(() => assert(!detail.isConnected, 'Back returns to the task list'));
  table = screen.getByRole('table');

  const unknownRow = within(table).getByText('Unknown strategy').closest('tr');
  assert(unknownRow, 'Unknown-state row exists');
  fireEvent.click(within(unknownRow!).getByRole('button', { name: 'View task' }));
  const unknownDetail = await screen.findByRole('region', { name: 'Unknown strategy' });
  await waitFor(() => assert(calls.filter(call => call.url.endsWith(encodeURIComponent(unknown.id))).length === 2, 'Unknown detail synchronization completed'));
  fireEvent.click(within(unknownDetail).getByRole('button', { name: /^2\s*Research plan$/ }));
  expectText(unknownDetail, 'Status unavailable');
  expectText(unknownDetail, 'Direction unavailable');
  const unknownRequests = calls.length;
  await switchLanguage('zh');
  expectText(unknownDetail, '状态待核对');
  expectText(unknownDetail, '方向待核对');
  await expectNoExtraRequests(unknownRequests);
  noSecrets(unknownDetail.textContent ?? '');
  await switchLanguage('en');
  await expectNoExtraRequests(unknownRequests);
  fireEvent.click(within(unknownDetail).getByRole('button', { name: '← Back to optimization tasks' }));
  await waitFor(() => assert(!unknownDetail.isConnected, 'Back returns to the task list'));
  table = screen.getByRole('table');

  // The summary does not carry forward.state; the detail refines RUNNING to WAITING_SESSION.
  const forwardRow = within(table).getByText(forwardSummary.name).closest('tr');
  assert(forwardRow, 'Forward summary row exists');
  expectText(forwardRow!, 'Forward validation started');
  fireEvent.click(within(forwardRow!).getByRole('button', { name: 'View task' }));
  const forwardDialog = await screen.findByRole('region', { name: forwardSummary.name });
  await waitFor(() => assert(calls.filter(call => call.method === 'GET' && call.url.endsWith(encodeURIComponent(forwardSummary.id))).length === 2, 'Forward detail synchronization completed'));
  expectText(forwardDialog, 'Waiting for the next trading session');
  const forwardRequests = calls.length;
  await switchLanguage('zh');
  expectText(forwardDialog, '等待下个交易时段');
  await expectNoExtraRequests(forwardRequests);
  await switchLanguage('en');
  await expectNoExtraRequests(forwardRequests);
  fireEvent.click(within(forwardDialog).getByRole('button', { name: '← Back to optimization tasks' }));
  await waitFor(() => assert(!forwardDialog.isConnected, 'Back returns to the task list'));
  table = screen.getByRole('table');

  for (const scenario of failedVerdicts) {
    const failedRow = within(table).getByText(scenario.task.name).closest('tr');
    assert(failedRow, 'Failed verdict row exists');
    fireEvent.click(within(failedRow!).getByRole('button', { name: 'View task' }));
    const failedDialog = await screen.findByRole('region', { name: scenario.task.name });
    await waitFor(() => assert(calls.filter(call => call.method === 'GET' && call.url.endsWith(encodeURIComponent(scenario.task.id))).length === 2, 'Failed verdict detail synchronization completed'));
    expectText(failedDialog, scenario.en);
    const failedRequests = calls.length;
    await switchLanguage('zh');
    expectText(failedDialog, scenario.zh);
    await expectNoExtraRequests(failedRequests);
    noSecrets(failedDialog.textContent ?? '');
    await switchLanguage('en');
    await expectNoExtraRequests(failedRequests);
    fireEvent.click(within(failedDialog).getByRole('button', { name: '← Back to optimization tasks' }));
    await waitFor(() => assert(!failedDialog.isConnected, 'Back returns to the task list'));
    table = screen.getByRole('table');
  }

  fireEvent.click(screen.getByRole('button', { name: 'Assess strategies' }));
  const assessment = await screen.findByRole('dialog', { name: 'Assess strategies' });
  fireEvent.click(within(assessment).getByLabelText('Momentum'));
  fireEvent.click(within(assessment).getByRole('button', { name: 'Preview assessment' }));
  await within(assessment).findByRole('button', { name: 'Create assessment task' });
  const previews = calls.filter(call => call.method === 'POST');
  assert(previews.length === 1, 'One preview request only');
  assert(JSON.stringify(previews[0].body) === JSON.stringify({ packageId: 1, grain: 'month', anchorDate: '2026-10-16' }), 'Preview request body remains unchanged');
  const previewRequests = calls.length;
  await switchLanguage('zh');
  await expectNoExtraRequests(previewRequests);
  noSecrets(assessment.textContent ?? '');
  fireEvent.keyDown(window, { key: 'Escape' });
  cleanup();

  mode = 'planned';
  calls.length = 0;
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
  await screen.findByText('Momentum');
  fireEvent.click(screen.getAllByRole('button', { name: '查看任务' })[0]);
  const planDetail = await screen.findByRole('region', { name: 'Momentum' });
  await waitFor(() => assert(calls.filter(call => call.url.endsWith(encodeURIComponent(taskId))).length === 2, 'Planned detail synchronization completed'));
  fireEvent.click(within(planDetail).getByRole('button', { name: /^2\s*研究计划$/ }));
  for (const label of ['方向', '净经济性容忍值', '候选上限', '复评间隔', '停止条件']) expectText(planDetail, label);
  const plannedRequests = calls.length;
  await switchLanguage('en');
  for (const label of ['Direction', 'Economic tolerance', 'Candidate limit', 'Review interval', 'Stop condition']) expectText(planDetail, label);
  expectText(planDetail, 'Improve exits');
  expectText(planDetail, 'Drawdown limit');
  await expectNoExtraRequests(plannedRequests);
  noSecrets(planDetail.textContent ?? '');
  cleanup();

  mode = 'error';
  calls.length = 0;
  await switchLanguage('zh');
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
  await screen.findByText('Momentum');
  fireEvent.click(screen.getByRole('button', { name: '评估策略' }));
  const errorDialog = await screen.findByRole('dialog', { name: '评估策略' });
  fireEvent.click(within(errorDialog).getByLabelText('Momentum'));
  fireEvent.click(within(errorDialog).getByRole('button', { name: '预览评估' }));
  const originalAlert = await within(errorDialog).findByRole('alert');
  assert((originalAlert.textContent ?? '').trim() === '请求失败（HTTP 500），详情暂不可用。', 'Chinese error uses a safe, localized message');
  noSecrets(bodyText());
  const errorRequests = calls.length;
  await switchLanguage('en');
  const translatedAlert = within(errorDialog).getByRole('alert');
  assert((translatedAlert.textContent ?? '').trim() === 'Request failed (HTTP 500). Details unavailable.', 'Error stays visible and is translated safely');
  noSecrets(bodyText());
  await expectNoExtraRequests(errorRequests);
  cleanup();

  // A revision conflict performs the existing reload but must never retry the command.
  mode = 'conflict';
  calls.length = 0;
  await switchLanguage('zh');
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
  await screen.findByText('Momentum');
  fireEvent.click(screen.getAllByRole('button', { name: '查看任务' })[0]);
  const conflictDetail = await screen.findByRole('region', { name: 'Momentum' });
  await waitFor(() => assert(calls.filter(call => call.method === 'GET' && call.url.endsWith(encodeURIComponent(taskId))).length === 2, 'Initial detail reads completed'));
  fireEvent.click(within(conflictDetail).getByRole('button', { name: /^2\s*研究计划$/ }));
  fireEvent.click(within(conflictDetail).getByRole('button',{name:'编辑研究计划'}));
  const planDialog=screen.getByRole('dialog',{name:'编辑研究计划'});
  fireEvent.change(within(planDialog).getByLabelText('优化目标'), { target: { value: '  Improve outcomes  ' } });
  fireEvent.change(within(planDialog).getByLabelText('停止条件'), { target: { value: '  Stop on drawdown  ' } });
  const save = within(planDialog).getByRole('button', { name: '保存研究计划' }) as HTMLButtonElement;
  assert(!save.disabled, 'A valid plan enables save');
  const observedConflictText: string[] = [];
  const conflictObserver = new MutationObserver(() => observedConflictText.push(bodyText()));
  conflictObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
  fireEvent.click(save);
  const detailUrl = `/spec/reports/v2/optimization/${encodeURIComponent(taskId)}`;
  const commandUrl = `${detailUrl}/commands/commit_plan`;
  await waitFor(() => {
    assert(calls.filter(call => call.method === 'POST' && call.url === commandUrl).length === 1, 'One plan command sent');
    assert(calls.filter(call => call.method === 'GET' && call.url === '/spec/reports/v2/optimization').length === 2, '409 refreshes the task list');
    assert(calls.filter(call => call.method === 'GET' && call.url === '/spec/reports/v2/optimization/strategies').length === 2, '409 refreshes strategy choices');
    assert(calls.filter(call => call.method === 'GET' && call.url === detailUrl).length === 3, '409 refreshes task detail');
  });
  assert(calls.length === 8, 'Conflict issues only the expected initial and refresh requests');
  const posts409 = calls.filter(call => call.method === 'POST');
  assert(posts409.length === 1 && posts409[0].url === commandUrl, 'A conflict must not retry or send another command');
  const commandBody = posts409[0].body as Record<string, unknown>;
  assert(commandBody.expectedRevision === 1, 'Plan command sends the selected task revision');
  assert(typeof commandBody.requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(commandBody.requestId), 'Plan command carries a fresh UUID requestId');
  assert(JSON.stringify({ ...commandBody, requestId: '<uuid>' }) === JSON.stringify({ objective: 'Improve outcomes', axis: 'EE', economicTolerance: 0, reviewMonths: 1, maxCandidates: null, stopCondition: 'Stop on drawdown', requestId: '<uuid>', expectedRevision: 1 }), 'Plan command preserves its existing payload');
  noSecrets(bodyText());
  const conflictRequests = calls.length;
  await switchLanguage('en');
  await expectNoExtraRequests(conflictRequests);
  assert(calls.filter(call => call.method === 'POST').length === 1, 'Changing language does not retry the command');
  conflictObserver.disconnect();
  for (const text of observedConflictText) noSecrets(text);
  noSecrets(bodyText());
  cleanup();

  // Exercise the real response parser through preview, where a 409 does not cause
  // the command-specific reload that can clear an error before it is observed.
  const contractCases: Array<{ status: number; detail: unknown; zh: string; en: string; forbidden?: string; topLevelCode?: string }> = [
    { status: 409, detail: 'ASSESSMENT_PREVIEW_EXPIRED', zh: '评估预览已过期，请重新预览。', en: 'The assessment preview expired. Preview again.' },
    { status: 409, detail: 'ASSESSMENT_PREVIEW_MISMATCH', zh: '评估预览不一致，请重新核对。', en: 'The assessment preview does not match. Check it again.' },
    { status: 409, detail: 'SAME_CONDITION_COMPARISON_REQUIRED', zh: '需要先完成同条件对照。', en: 'A like-for-like comparison must be completed first.' },
    { status: 409, detail: 'NEW_MARKET_FORWARD_GATE_REQUIRED', zh: '需要先通过新行情前向验证。', en: 'Forward validation on new market data must pass first.' },
    { status: 409, detail: 'APPLY_PREVIEW_EXPIRED_OR_CHANGED', zh: '应用预览已过期或发生变化，请重新预览。', en: 'The application preview expired or changed. Preview again.' },
    { status: 409, detail: 'IDEMPOTENCY_KEY_CONFLICT', zh: '请求标识冲突，请核对原有操作状态。', en: 'The request identifier conflicts. Check the original action status.' },
    { status: 409, detail: 'STRATEGY_NOT_FOUND', zh: '策略不存在或已不可用。', en: 'The strategy was not found or is unavailable.' },
    { status: 409, detail: 'DEPLOYMENT_NOT_FOUND', zh: '目标部署不存在或已不可用。', en: 'The target deployment was not found or is unavailable.' },
    { status: 409, detail: 'BROKER_METADATA_UNAVAILABLE', zh: '经纪商配置资料暂不可用。', en: 'Broker configuration data is unavailable.' },
    { status: 409, detail: 'FORWARD_WARMUP_UNAVAILABLE', zh: '前向验证所需的预热数据暂不可用。', en: 'Warm-up data for forward validation is unavailable.' },
    { status: 409, detail: 'FORWARD_FEED_UNAVAILABLE', zh: '前向验证的行情数据源暂不可用。', en: 'The market data feed for forward validation is unavailable.' },
    { status: 409, detail: 'MARKET_DATA_UNAVAILABLE', zh: '行情数据暂不可用。', en: 'Market data is unavailable.' },
    { status: 409, detail: 'NATIVE_STUDY_REQUIRED', zh: '需要先关联研究记录。', en: 'A linked research record is required.' },
    { status: 409, detail: 'STUDY_BASELINE_DOES_NOT_MATCH_EFFECTIVE_DEPLOYMENT', zh: '研究原版与当前部署配置不一致。', en: 'The research baseline does not match the current deployment.' },
    { status: 409, detail: 'OPERATION_CONFLICT', zh: '记录版本已变更，请核对最新状态。', en: 'The record revision changed. Check the latest state.' },
    { status: 404, detail: 'OPTIMIZATION_NOT_FOUND', zh: '优化任务不存在或已不可用。', en: 'The optimization task was not found or is unavailable.' },
    { status: 503, detail: 'REPORT_OPTIMIZATION_UNAVAILABLE', zh: '策略优化服务暂不可用。', en: 'The optimization service is unavailable.' },
    { status: 409, detail: { code: 'OPERATION_CONFLICT', message: secret }, zh: '记录版本已变更，请核对最新状态。', en: 'The record revision changed. Check the latest state.' },
    { status: 403, detail: { code: 'cloud_binding_required', message: secret, onboardingReason: `onboarding-${secret}` }, topLevelCode: 'cloud_binding_required', zh: '需要绑定 Cloud 账号以核验会员。', en: 'Bind a Cloud account to verify membership.' },
    { status: 403, detail: { code: 'cloud_membership_expired', message: secret, feature: `feature-${secret}`, requiredPlan: `plan-${secret}`, entitlement: `entitlement-${secret}` }, topLevelCode: 'cloud_membership_expired', zh: 'Cloud 会员已过期或无效。', en: 'Cloud membership has expired or is invalid.' },
    { status: 403, detail: { code: 'cloud_subscription_upgrade_required', message: secret, feature: `feature-${secret}`, requiredPlan: `plan-${secret}`, entitlement: `entitlement-${secret}` }, topLevelCode: 'cloud_subscription_upgrade_required', zh: '当前会员套餐不包含此功能。', en: 'This feature is not included in the current membership plan.' },
    { status: 403, detail: { code: 'cloud_unknown_secret_code', message: secret }, topLevelCode: 'cloud_unknown_secret_code', zh: '访问被拒绝，详情暂不可用。', en: 'Access denied. Details unavailable.', forbidden: 'cloud_unknown_secret_code' },
    { status: 401, detail: `authentication failed ${taskId} {"private":"${secret}"}`, zh: '需要登录，详情暂不可用。', en: 'Sign-in required. Details unavailable.' },
    { status: 403, detail: { code: 'UNKNOWN_DENIAL_445', message: secret }, zh: '访问被拒绝，详情暂不可用。', en: 'Access denied. Details unavailable.', forbidden: 'UNKNOWN_DENIAL_445' },
    { status: 500, detail: 'UNKNOWN_INTERNAL_SECRET_445', zh: '请求失败（HTTP 500），详情暂不可用。', en: 'Request failed (HTTP 500). Details unavailable.', forbidden: 'UNKNOWN_INTERNAL_SECRET_445' },
    { status: 500, detail: { code: 'UNKNOWN_INTERNAL_SECRET_445' }, zh: '请求失败（HTTP 500），详情暂不可用。', en: 'Request failed (HTTP 500). Details unavailable.', forbidden: 'UNKNOWN_INTERNAL_SECRET_445' },
    { status: 500, detail: `OPERATION_CONFLICT ${taskId} {"secret":"${secret}"}`, zh: '请求失败（HTTP 500），详情暂不可用。', en: 'Request failed (HTTP 500). Details unavailable.' },
    { status: 500, detail: { code: 'OPERATION_CONFLICT_extra', message: secret }, zh: '请求失败（HTTP 500），详情暂不可用。', en: 'Request failed (HTTP 500). Details unavailable.', forbidden: 'OPERATION_CONFLICT_extra' },
    { status: 500, detail: { message: 'OPERATION_CONFLICT' }, zh: '请求失败（HTTP 500），详情暂不可用。', en: 'Request failed (HTTP 500). Details unavailable.' }
  ];
  for (const scenario of contractCases) {
    mode = 'contract';
    previewError = { status: scenario.status, detail: scenario.detail, topLevelCode: scenario.topLevelCode };
    calls.length = 0;
    await switchLanguage('zh');
    render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
    fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
    await screen.findByText('Momentum');
    fireEvent.click(screen.getByRole('button', { name: '评估策略' }));
    const contractDialog = await screen.findByRole('dialog', { name: '评估策略' });
    fireEvent.click(within(contractDialog).getByLabelText('Momentum'));
    fireEvent.click(within(contractDialog).getByRole('button', { name: '预览评估' }));
    const alert = await within(contractDialog).findByRole('alert');
    assert((alert.textContent ?? '').trim() === scenario.zh, `Unexpected Chinese diagnostic for HTTP ${scenario.status}`);
    assert(calls.length === 3, 'Preview scenario makes only the two initial GETs and one POST');
    assert(calls.filter(call => call.method === 'POST' && call.url === '/spec/reports/v2/optimization/assessment/preview').length === 1, 'Preview scenario sends one preview');
    noSecrets(bodyText());
    if (scenario.forbidden) assert(!bodyText().includes(scenario.forbidden), 'Unknown code is not displayed');
    const requestCount = calls.length;
    await switchLanguage('en');
    assert((within(contractDialog).getByRole('alert').textContent ?? '').trim() === scenario.en, `Unexpected English diagnostic for HTTP ${scenario.status}`);
    await expectNoExtraRequests(requestCount);
    noSecrets(bodyText());
    if (scenario.forbidden) assert(!bodyText().includes(scenario.forbidden), 'Unknown code is not displayed after switching languages');
    cleanup();
  }
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
console.log('Optimization i18n: page workspace and assessment Modal, mocked requests, state and safe bilingual errors passed');
