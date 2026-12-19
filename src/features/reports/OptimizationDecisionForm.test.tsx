import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@i18n';
import OptimizationReports from './OptimizationReports';
import type { OptimizationTask } from './reportsApi';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const originalFetch = globalThis.fetch;
const id = 'decision-test-task';
const base: OptimizationTask = {
  id, kind: 'TASK', name: 'Momentum', packageId: 1, revision: 8, state: 'STUDY_BOUND', evidenceHash: 'hash', previewHash: 'preview', createdAt: '2026-10-20T00:00:00Z',
  evidence: { scope: { from: '2026-10-01T00:00:00Z', toExclusive: '2026-11-01T00:00:00Z' }, ledger: { metrics: { netRealizedPnl: '7.50', grossRealizedPnl: '8.50', fees: '1.00', tradeCount: 1, winRate: 1, currency: 'USD', profitFactor: null }, quality: { status: 'COMPLETE', issues: [] }, ledgerRevision: 'revision' }, specHash: 'spec', latestVersionId: 1, configurations: [] }
};
let currentTask: OptimizationTask = base;
let resolveCommand: ((response: Response) => void) | undefined;
const calls: Array<{ url: string; method: string; body: unknown }> = [];
const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const parsed = new URL(String(input), 'http://localhost');
  const url = parsed.pathname + parsed.search;
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
  calls.push({ url, method, body });
  if (method === 'GET' && url === '/spec/reports/v2/optimization') return json({ items: [currentTask] });
  if (method === 'GET' && url === '/spec/reports/v2/optimization/strategies') return json({ items: [{ packageId: 1, name: 'Momentum' }] });
  if (method === 'GET' && url === `/spec/reports/v2/optimization/${encodeURIComponent(id)}`) return json(currentTask);
  if (method === 'POST' && url === `/spec/reports/v2/optimization/${encodeURIComponent(id)}/commands/decision`) return new Promise<Response>(resolve => { resolveCommand = resolve; });
  throw new Error(`Unexpected mock request: ${method} ${url}`);
};
const postCalls = () => calls.filter(call => call.method === 'POST');
const switchLanguage = async (language: string): Promise<void> => { await act(async () => { await i18n.changeLanguage(language); }); };
const noRequests = async (count: number): Promise<void> => {
  await act(async () => { await Promise.resolve(); });
  assert(calls.length === count, 'Local interaction must not issue a request');
};
async function openTask(task: OptimizationTask): Promise<HTMLElement> {
  cleanup(); currentTask = task; resolveCommand = undefined; calls.length = 0;
  await switchLanguage('zh');
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
  await screen.findByText('Momentum');
  fireEvent.click(screen.getByRole('button', { name: '查看任务' }));
  const dialog = await screen.findByRole('region', { name: 'Momentum' });
  await waitFor(() => assert(calls.filter(call => call.method === 'GET' && call.url.endsWith(encodeURIComponent(id))).length === 2, 'Detail reads completed'));
  assert(calls.length === 4, 'Only initial list, strategies and two detail reads occur');
  fireEvent.click(within(dialog).getByRole('button', { name: /^6\s*决策与效果$/ }));
  const trigger=within(dialog).queryByRole('button',{name:'记录决策'});
  if(trigger){fireEvent.click(trigger);return screen.findByRole('dialog',{name:'记录决策'});}
  return dialog;
}
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const rationaleField = (dialog: HTMLElement): HTMLTextAreaElement => within(dialog).getByLabelText('决策说明') as HTMLTextAreaElement;
const decisionRadios = (dialog: HTMLElement): HTMLInputElement[] => [
  within(dialog).getByRole('radio', { name: '保持配置' }) as HTMLInputElement,
  within(dialog).getByRole('radio', { name: '不采纳' }) as HTMLInputElement,
  within(dialog).getByRole('radio', { name: '补充证据' }) as HTMLInputElement
];
const assertNoDecision = (dialog: HTMLElement): void => assert(decisionRadios(dialog).every(radio => !radio.checked), 'No decision is selected without the user');
const assertRequired = (field: HTMLTextAreaElement): void => {
  assert(field.getAttribute('aria-required') === 'true', 'Decision rationale exposes aria-required');
  const star = field.closest('label')?.querySelector('.requiredMark');
  assert(star?.textContent === '*' && star.getAttribute('aria-hidden') === 'true', 'Required rationale displays an accessible red asterisk');
};
try {
  // Presence of allowedActions is authoritative; absent keeps the established behavior.
  const cases: Array<{ task: OptimizationTask; shown: boolean; description: string }> = [
    { task: { ...base, allowedActions: undefined }, shown: true, description: 'legacy missing allowedActions' },
    { task: { ...base, allowedActions: ['decision'] }, shown: true, description: 'decision allowed' },
    { task: { ...base, allowedActions: [] }, shown: false, description: 'empty allowedActions' },
    { task: { ...base, allowedActions: ['compare'] }, shown: false, description: 'another action only' },
    { task: { ...base, state: 'FORWARD_FAILED', allowedActions: ['decision'], forward: { state: 'FAILED', protocol: {}, sessions: [], verdict: { status: 'FAILED' } } }, shown: true, description: 'failed forward evidence' },
    { task: { ...base, state: 'FORWARD_FAILED', allowedActions: ['decision'], forward: { state: 'FAILED', protocol: {}, sessions: [], verdict: { status: 'INSUFFICIENT' } } }, shown: true, description: 'insufficient forward evidence' },
    { task: { ...base, state: 'KEEP', allowedActions: ['decision'] }, shown: false, description: 'terminal keep' },
    { task: { ...base, state: 'REJECT', allowedActions: ['decision'] }, shown: false, description: 'terminal reject' },
    { task: { ...base, state: 'CANCELLED', allowedActions: ['decision'] }, shown: false, description: 'cancelled' },
    { task: { ...base, allowedActions: ['decision'], pendingNative: { requestId: 'pending', tool: 'tool' } }, shown: false, description: 'pending native operation' },
    { task: { ...base, allowedActions: ['decision'], loopIntent: { name: 'compare' } }, shown: false, description: 'accepted background operation' },
    { task: { ...base, allowedActions: ['decision'], application: { id: 'application', savedAt: '2026-10-20', runtimeAcknowledgedAt: '2026-10-20', activationAt: null } }, shown: false, description: 'already applied' }
  ];
  for (const scenario of cases) {
    const dialog = await openTask(scenario.task);
    assert(Boolean(within(dialog).queryByLabelText('决策说明')) === scenario.shown, `Unexpected decision availability: ${scenario.description}`);
    if (scenario.shown) { assertNoDecision(dialog); assertRequired(rationaleField(dialog)); }
    assert(postCalls().length === 0, 'Opening a task never records a decision');
  }
  const dialog = await openTask({ ...base, allowedActions: ['decision'] });
  const reason = rationaleField(dialog);
  const radios = decisionRadios(dialog);
  const form = reason.closest('form');
  assert(form && dialog.querySelectorAll('form').length === 1, 'Decision uses one form');
  const choiceGroup = within(form!).getByRole('radiogroup', { name: '选择决策' });
  assert(choiceGroup.getAttribute('aria-required') === 'true' && choiceGroup.querySelector('.requiredMark')?.textContent === '*', 'Choice group has accessible required semantics and a visible asterisk');
  assert(within(form!).getByRole('group', { name: '说明模板' }), 'Rationale templates have a clear group legend');
  assert(form!.querySelectorAll('button[type="submit"]').length === 1, 'There is exactly one submit button');
  assertRequired(reason); assertNoDecision(dialog);
  const defaultZh = '根据当前可用的信息和策略目标，作出所选决定。';
  const defaultEn = 'The selected decision is based on currently available information and the strategy goals.';
  assert(reason.value === defaultZh, 'Default rationale is neutral and editable');
  assert(!/已验证|已经证实|已确认通过|已完成研究/.test(reason.value), 'Default rationale does not assert an unverified result');
  const consequenceZh = '保持配置或不采纳会结束此任务跟进；若有前向验证，其记录会被标记为停止。已接纳的原生任务不保证停止。这些决定不会自动应用或回滚配置。补充证据只记录决策，不会自动启动研究。';
  const consequenceEn = 'Keep configuration or Reject ends follow-up for this task; any forward validation record is marked stopped. Previously accepted native tasks are not guaranteed to stop. These decisions do not automatically apply or roll back a configuration. Gather more evidence only records the decision; it does not start research automatically.';
  assert(within(form!).getByText(consequenceZh), 'Consequences accurately describe stopped forward records, accepted native tasks and no automatic application or research');
  const localCount = calls.length;
  for (const name of ['一般说明', '风险考量', '后续核对']) {
    fireEvent.click(within(form!).getByRole('button', { name }));
    assert(reason.value.trim(), 'Each rationale template provides editable text');
    assertNoDecision(dialog);
    await noRequests(localCount);
  }
  fireEvent.click(within(form!).getByRole('button', { name: '一般说明' }));
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Decision rationale') as HTMLTextAreaElement).value === defaultEn, 'Untouched system rationale follows language');
  assert(within(dialog).getByText(consequenceEn), 'Consequences are accurately translated');
  assert((within(dialog).getByRole('radio', { name: 'Keep configuration' }) as HTMLInputElement).checked === false, 'Language change does not select an outcome');
  await noRequests(localCount);
  await switchLanguage('zh');
  assert(reason.value === defaultZh, 'System rationale translates back');
  change(reason, 'User rationale');
  fireEvent.click(radios[1]);
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Decision rationale') as HTMLTextAreaElement).value === 'User rationale', 'Edited rationale survives language change');
  assert((within(dialog).getByRole('radio', { name: 'Reject' }) as HTMLInputElement).checked, 'Selected outcome survives language change');
  await noRequests(localCount);
  await switchLanguage('zh');
  change(reason, '');
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Decision rationale') as HTMLTextAreaElement).value === '', 'User-cleared rationale is not restored by language change');
  await noRequests(localCount);
  await switchLanguage('zh');
  fireEvent.click(within(form!).getByRole('button', { name: '一般说明' }));
  change(reason, `${defaultZh}!`); change(reason, defaultZh);
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Decision rationale') as HTMLTextAreaElement).value === defaultZh, 'A user edit matching the template remains user-owned');
  await noRequests(localCount);
  await switchLanguage('zh');

  // Missing outcome and invalid rationale each open one real validation modal.
  const fresh = await openTask({ ...base, allowedActions: ['decision'] });
  const freshReason = rationaleField(fresh), freshRadios = decisionRadios(fresh);
  const expectValidation = async (message: string, focus: HTMLElement, confirm: boolean) => {
    const count = calls.length;
    fireEvent.click(within(fresh).getByRole('button', { name: '记录决策' }));
    const prompt = await screen.findByRole('dialog', { name: '检查决策' });
    assert(screen.getAllByRole('dialog',{name:'检查决策'}).length === 1 && prompt.contains(document.activeElement), 'One topmost validation modal owns focus');
    assert((prompt.textContent ?? '').includes(message), 'Validation identifies the missing or invalid field');
    if (confirm) fireEvent.click(within(prompt).getByRole('button', { name: '返回修改' }));
    else fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => assert(!screen.queryByRole('dialog', { name: '检查决策' }), 'Validation modal closes'));
    assert(fresh.isConnected && screen.queryByRole('region', { name: 'Momentum', hidden:true })||document.querySelector('[aria-label="Momentum"]'), 'Outer detail remains open');
    await waitFor(() => assert(document.activeElement === focus, 'Focus returns to the first invalid field'));
    assert(postCalls().length === 0, 'Invalid decision never sends a command');
    await noRequests(count);
  };
  await expectValidation('请选择一项决策。', freshRadios[0], false);
  fireEvent.click(freshRadios[0]);
  change(freshReason, '  \n  ');
  await expectValidation('请填写决策说明，不超过 4000 字。', freshReason, true);
  change(freshReason, `  ${'🦋'.repeat(4001)}  `);
  await expectValidation('请填写决策说明，不超过 4000 字。', freshReason, false);
  assert(freshReason.value.trim() === '🦋'.repeat(4001) && freshRadios[0].checked, 'Validation preserves user text and chosen outcome');

  // Each explicit outcome creates one CAS command. Holding the response proves busy locking.
  const variants = [
    { name: '保持配置', outcome: 'KEEP' },
    { name: '不采纳', outcome: 'REJECT' },
    { name: '补充证据', outcome: 'NEEDS_MORE_EVIDENCE' }
  ] as const;
  for (const variant of variants) {
    const selectedTask: OptimizationTask = { ...base, state: 'FORWARD_RUNNING', allowedActions: ['decision'], forward: { state: 'WAITING_SESSION', protocol: {}, sessions: [], verdict: { status: 'INSUFFICIENT' } } };
    const outcomeDialog = await openTask(selectedTask);
    const outcomeReason = rationaleField(outcomeDialog);
    const outcomeRadios = decisionRadios(outcomeDialog);
    assertNoDecision(outcomeDialog);
    fireEvent.click(within(outcomeDialog).getByRole('radio', { name: variant.name }));
    assert(within(outcomeDialog).getByText(consequenceZh), 'Actual decision consequences remain visible after choosing an outcome');
    const rationale = '🦋'.repeat(4000);
    change(outcomeReason, `  ${rationale}  `);
    const submit = within(outcomeDialog).getByRole('button', { name: '记录决策' }) as HTMLButtonElement;
    const user = userEvent.setup({ document: window.document });
    submit.focus(); await user.keyboard('{Enter}');
    await waitFor(() => assert(postCalls().length === 1, `${variant.outcome} sends exactly one decision`));
    assert(submit.disabled && outcomeReason.disabled && outcomeRadios.every(radio => radio.disabled), 'Busy state disables submission, rationale and all choices');
    const templates = ['一般说明', '风险考量', '后续核对'].map(name => within(outcomeDialog).getByRole('button', { name }) as HTMLButtonElement);
    assert(templates.every(button => button.disabled), 'Busy state disables all templates');
    const snapshot = outcomeReason.value;
    await user.click(outcomeReason); await user.keyboard('unexpected'); await user.click(templates[0]);
    fireEvent.click(submit); fireEvent.click(submit);
    assert(outcomeReason.value === snapshot && postCalls().length === 1, 'Busy clicks and keyboard cannot edit or send a second decision');
    const body = postCalls()[0].body as Record<string, unknown>;
    assert(body.expectedRevision === 8, 'Decision command uses the selected revision');
    assert(typeof body.requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId), 'Decision command includes a UUID requestId');
    assert(JSON.stringify({ ...body, requestId: '<uuid>' }) === JSON.stringify({ outcome: variant.outcome, rationale, requestId: '<uuid>', expectedRevision: 8 }), 'Decision command preserves the exact outcome, trimmed 4000-code-point rationale and CAS receipt');
    const pendingCount = calls.length;
    const back = screen.getByRole('button', { name: '← 返回优化任务',hidden:true }) as HTMLButtonElement;
    assert(back.disabled, 'Back is disabled while recording a decision');
    fireEvent.click(back);
    fireEvent.keyDown(document, { key: 'Escape' });
    assert(screen.queryByRole('region', { name: 'Momentum', hidden:true })||document.querySelector('[aria-label="Momentum"]'), 'Busy workspace cannot be dismissed');
    await noRequests(pendingCount);
    assert(resolveCommand, 'Decision mock is holding the response');
    await act(async () => { resolveCommand!(json({ ...selectedTask, allowedActions: [], revision: 9, decision: { outcome: variant.outcome, rationale } })); });
    await waitFor(() => assert(screen.queryByText(rationale), 'Recorded decision appears after success'));
    assert(postCalls().length === 1, 'Successful decision is not resent');
  }
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
console.log('Optimization decision form: page workspace and validation Modal, guarded mock requests and CAS passed');
