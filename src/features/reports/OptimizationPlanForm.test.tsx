import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@i18n';
import OptimizationReports from './OptimizationReports';
import type { OptimizationTask } from './reportsApi';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const originalFetch = globalThis.fetch;
const id = 'plan-test-task';
const task: OptimizationTask = {
  id, kind: 'TASK', name: 'Momentum', packageId: 1, revision: 4, state: 'ASSESSMENT_READY', evidenceHash: 'hash', previewHash: 'preview', createdAt: '2026-10-20T00:00:00Z',
  evidence: { scope: { from: '2026-10-01T00:00:00Z', toExclusive: '2026-11-01T00:00:00Z' }, ledger: { metrics: { netRealizedPnl: '7.50', grossRealizedPnl: '8.50', fees: '1.00', tradeCount: 1, winRate: 1, currency: 'USD', profitFactor: null }, quality: { status: 'COMPLETE', issues: [] }, ledgerRevision: 'revision' }, specHash: 'spec', latestVersionId: 1, configurations: [] }
};
const calls: Array<{ url: string; method: string; body: unknown }> = [];
let resolveCommand: ((response: Response) => void) | undefined;
const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const parsed = new URL(String(input), 'http://localhost');
  const url = parsed.pathname + parsed.search;
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
  calls.push({ url, method, body });
  if (method === 'GET' && url === '/spec/reports/v2/optimization') return json({ items: [task] });
  if (method === 'GET' && url === '/spec/reports/v2/optimization/strategies') return json({ items: [{ packageId: 1, name: 'Momentum' }] });
  if (method === 'GET' && url === `/spec/reports/v2/optimization/${encodeURIComponent(id)}`) return json(task);
  if (method === 'POST' && url === `/spec/reports/v2/optimization/${encodeURIComponent(id)}/commands/commit_plan`) return new Promise<Response>(resolve => { resolveCommand = resolve; });
  throw new Error(`Unexpected mock request: ${method} ${url}`);
};
const switchLanguage = async (language: string): Promise<void> => { await act(async () => { await i18n.changeLanguage(language); }); };
const noRequests = async (count: number): Promise<void> => {
  await act(async () => { await Promise.resolve(); });
  assert(calls.length === count, 'Local interaction must not issue a request');
};
const postCalls = () => calls.filter(call => call.method === 'POST');
async function openDetail(): Promise<HTMLElement> {
  const before = calls.filter(call => call.method === 'GET' && call.url.endsWith(encodeURIComponent(id))).length;
  fireEvent.click(screen.getByRole('button', { name: '查看任务' }));
  const dialog = await screen.findByRole('region', { name: 'Momentum' });
  await waitFor(() => assert(calls.filter(call => call.method === 'GET' && call.url.endsWith(encodeURIComponent(id))).length === before + 2, 'Detail reads completed'));
  fireEvent.click(within(dialog).getByRole('button', { name: /^2\s*研究计划$/ }));
  fireEvent.click(within(dialog).getByRole('button', {name:'编辑研究计划'}));
  return document.body;
}
const zhFields = (dialog: HTMLElement) => ({
  objective: within(dialog).getByLabelText('优化目标') as HTMLTextAreaElement,
  stop: within(dialog).getByLabelText('停止条件') as HTMLTextAreaElement,
  axis: within(dialog).getByRole('radiogroup', {name:'研究方向'}) as HTMLFieldSetElement,
  tolerance: within(dialog).getByLabelText('净经济性容忍值') as HTMLInputElement,
  months: within(dialog).getByLabelText('复评间隔（月）') as HTMLInputElement,
  limit: within(dialog).getByLabelText('候选上限（留空不限）') as HTMLInputElement
});
const change = (element: HTMLElement, value: string) => element.getAttribute('role') === 'radiogroup' ? fireEvent.click(element.querySelector(`button[value="${value}"]`)!) : fireEvent.change(element, { target: { value } });
const axisValue = (group:HTMLElement) => group.querySelector('[aria-checked=true]')?.getAttribute('value');
const expectRequired = (field: HTMLTextAreaElement) => {
  assert(field.getAttribute('aria-required') === 'true', 'Required field exposes aria-required');
  const label = field.closest('label');
  const star = label?.querySelector('.requiredMark');
  assert(star?.textContent === '*' && star.getAttribute('aria-hidden') === 'true', 'Required field shows the red asterisk without repeating it to screen readers');
};
let validationCount = 0;
const expectValidation = async (dialog: HTMLElement, firstInvalid: HTMLElement, kind: 'text' | 'number' = 'text') => {
  const before = calls.length;
  fireEvent.click(within(dialog).getByRole('button', { name: '保存研究计划' }));
  const prompt = await screen.findByRole('dialog', { name: '检查研究计划' });
  assert(screen.getAllByRole('dialog').length === 2, 'The workspace opens only one validation dialog');
  assert(prompt.contains(document.activeElement), 'Validation dialog owns focus while open');
  const expected = kind === 'text' ? '请填写目标和停止条件，各不超过 4000 字。' : '请检查数值：容忍值不得小于 0，复评间隔为 1–120 个月，候选上限为空或正整数。';
  assert((prompt.textContent ?? '').includes(expected), 'Validation dialog explains the specific problem');
  assert(postCalls().length === 0, 'Invalid submission sends no command');
  if (validationCount++ % 2 === 0) fireEvent.keyDown(window, { key: 'Escape' });
  else fireEvent.click(within(prompt).getByRole('button', { name: '返回修改' }));
  await waitFor(() => assert(!screen.queryByRole('dialog', { name: '检查研究计划' }), 'Validation dialog closes'));
  assert(dialog.isConnected && screen.queryByRole('region', { name: 'Momentum' }), 'Closing validation leaves the workspace open');
  await waitFor(() => assert(document.activeElement === firstInvalid, 'Closing validation focuses the first invalid field'));
  await noRequests(before);
};
try {
  await switchLanguage('zh');
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  fireEvent.click(screen.getByRole('button', { name: /Cloud Studio 研究/ }));
  await screen.findByText('Momentum');
  let dialog = await openDetail();
  let fields = zhFields(dialog);
  assert(fields.objective.value.trim() && fields.stop.value.trim(), 'A useful default plan has editable objective and stop condition');
  const defaultObjective = fields.objective.value, defaultStop = fields.stop.value;
  assert(axisValue(fields.axis) === 'EE', 'Default direction is exit and risk');
  assert(fields.tolerance.value === '0' && fields.months.value === '1' && fields.limit.value === '', 'Numeric defaults remain zero, one month and unlimited');
  assert(within(dialog).getByText(/不会自动监控或执行.*保存后计划不可修改/), 'The form explains that these notes are not automated and a saved plan cannot be edited');
  expectRequired(fields.objective);
  expectRequired(fields.stop);
  assert(within(dialog).getByRole('group', { name: '计划预设' }), 'Preset choices have a clear group label');
  const save = within(dialog).getByRole('button', { name: '保存研究计划' }) as HTMLButtonElement;
  assert(!save.disabled, 'Save remains available to explain invalid input');

  const beforeLocal = calls.length;
  change(fields.axis, 'PARAMETERS'); change(fields.tolerance, '1.5'); change(fields.months, '6'); change(fields.limit, '4');
  // System-owned default examples translate, without changing the selected direction or numbers.
  const zhDefault = [fields.objective.value, fields.stop.value];
  await switchLanguage('en');
  let translatedObjective = (within(dialog).getByLabelText('Research objective') as HTMLTextAreaElement).value;
  let translatedStop = (within(dialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value;
  assert(translatedObjective.trim() && translatedStop.trim() && translatedObjective !== zhDefault[0] && translatedStop !== zhDefault[1], 'Both default examples follow the language');
  assert(axisValue(within(dialog).getByRole('radiogroup',{name:'Research direction'})) === 'PARAMETERS', 'Changing language preserves selected direction');
  assert((within(dialog).getByLabelText('Economic tolerance') as HTMLInputElement).value === '1.5' && (within(dialog).getByLabelText('Review interval (months)') as HTMLInputElement).value === '6' && (within(dialog).getByLabelText('Candidate limit (leave blank for no limit)') as HTMLInputElement).value === '4', 'Changing language preserves numbers');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fields = zhFields(dialog);
  assert(fields.objective.value === zhDefault[0] && fields.stop.value === zhDefault[1], 'Default examples translate back');
  let previous = `${fields.objective.value}|${fields.stop.value}`;
  for (const pattern of [/控制回撤.*预设/, /检查稳健性.*预设/, /平衡改进.*预设/]) {
    fireEvent.click(within(dialog).getByRole('button', { name: pattern }));
    fields = zhFields(dialog);
    assert(fields.objective.value.trim() && fields.stop.value.trim(), 'Each preset fills both editable text fields');
    assert(`${fields.objective.value}|${fields.stop.value}` !== previous, 'Each preset changes the example plan');
    assert(axisValue(fields.axis) === 'PARAMETERS', 'Preset preserves the selected research direction');
    assert(fields.tolerance.value === '1.5' && fields.months.value === '6' && fields.limit.value === '4', 'Preset does not change numeric fields');
    previous = `${fields.objective.value}|${fields.stop.value}`;
    await noRequests(beforeLocal);
  }
  // Each field independently stops following translations once the user edits it.
  fireEvent.click(within(dialog).getByRole('button', { name: /控制回撤.*预设/ }));
  fields = zhFields(dialog);
  const presetObjective = fields.objective.value, presetStop = fields.stop.value;
  change(fields.objective, 'Only objective edited');
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Research objective') as HTMLTextAreaElement).value === 'Only objective edited', 'Edited objective is preserved');
  translatedStop = (within(dialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value;
  assert(translatedStop.trim() && translatedStop !== presetStop, 'Untouched preset stop condition translates independently');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fields = zhFields(dialog);
  change(fields.objective, '');
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Research objective') as HTMLTextAreaElement).value === '', 'Cleared objective is not restored by language switch');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fireEvent.click(within(dialog).getByRole('button', { name: /控制回撤.*预设/ }));
  fields = zhFields(dialog);
  change(fields.stop, 'Only stop edited');
  await switchLanguage('en');
  translatedObjective = (within(dialog).getByLabelText('Research objective') as HTMLTextAreaElement).value;
  assert(translatedObjective.trim() && translatedObjective !== presetObjective, 'Untouched preset objective translates independently');
  assert((within(dialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value === 'Only stop edited', 'Edited stop condition is preserved');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fields = zhFields(dialog);
  change(fields.stop, '');
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value === '', 'Cleared stop condition is not restored by language switch');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fireEvent.click(within(dialog).getByRole('button', { name: /控制回撤.*预设/ }));
  fields = zhFields(dialog);
  change(fields.objective, `${presetObjective}!`); change(fields.objective, presetObjective);
  change(fields.stop, `${presetStop}!`); change(fields.stop, presetStop);
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Research objective') as HTMLTextAreaElement).value === presetObjective && (within(dialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value === presetStop, 'User edits identical to preset text remain user-owned');
  assert(axisValue(within(dialog).getByRole('radiogroup',{name:'Research direction'})) === 'PARAMETERS' && (within(dialog).getByLabelText('Economic tolerance') as HTMLInputElement).value === '1.5' && (within(dialog).getByLabelText('Review interval (months)') as HTMLInputElement).value === '6' && (within(dialog).getByLabelText('Candidate limit (leave blank for no limit)') as HTMLInputElement).value === '4', 'Direction and numeric values survive all language changes');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fields = zhFields(dialog);
  change(fields.objective, 'My own research objective');
  change(fields.stop, 'My own stop condition');
  change(fields.axis, 'PARAMETERS');
  await switchLanguage('en');
  assert((within(dialog).getByLabelText('Research objective') as HTMLTextAreaElement).value === 'My own research objective', 'Language switch preserves user objective');
  assert((within(dialog).getByLabelText('Stop condition') as HTMLTextAreaElement).value === 'My own stop condition', 'Language switch preserves user stop condition');
  assert(axisValue(within(dialog).getByRole('radiogroup',{name:'Research direction'})) === 'PARAMETERS', 'Language switch preserves direction');
  assert(within(dialog).getByRole('group', { name: 'Plan presets' }), 'Preset group is localized');
  assert(within(dialog).getByText(/not automatically monitored or executed.*cannot be edited after saving/i), 'English explains the non-automatic and immutable nature of the plan');
  for (const name of [/Balanced improvement.*preset/i, /Reduce drawdown.*preset/i, /Check robustness.*preset/i]) assert(within(dialog).getByRole('button', { name }), 'Preset button is localized');
  await noRequests(beforeLocal);
  await switchLanguage('zh');
  fields = zhFields(dialog);
  assert(fields.objective.value === 'My own research objective' && fields.stop.value === 'My own stop condition', 'Switching back preserves user text');
  await noRequests(beforeLocal);

  change(fields.objective, '  ');
  await expectValidation(dialog, fields.objective);
  change(fields.objective, '  User goal  '); change(fields.stop, '  \n  ');
  await expectValidation(dialog, fields.stop);
  change(fields.stop, '  User stop  ');
  const unchangedValues = [axisValue(fields.axis), fields.tolerance.value, fields.months.value, fields.limit.value];
  const overlongObjective = `  ${'🦋'.repeat(4001)}  `;
  change(fields.objective, overlongObjective);
  await expectValidation(dialog, fields.objective);
  assert(fields.objective.value === overlongObjective && fields.stop.value === '  User stop  ', 'Objective validation does not replace the user text');
  assert(JSON.stringify([axisValue(fields.axis), fields.tolerance.value, fields.months.value, fields.limit.value]) === JSON.stringify(unchangedValues), 'Objective validation leaves direction and numeric fields unchanged');
  change(fields.objective, '  User goal  ');
  const overlongStop = `  ${'🚀'.repeat(4001)}  `;
  change(fields.stop, overlongStop);
  await expectValidation(dialog, fields.stop);
  assert(fields.objective.value === '  User goal  ' && fields.stop.value === overlongStop, 'Stop validation does not replace the user text');
  assert(JSON.stringify([axisValue(fields.axis), fields.tolerance.value, fields.months.value, fields.limit.value]) === JSON.stringify(unchangedValues), 'Stop validation leaves direction and numeric fields unchanged');
  change(fields.stop, '  User stop  ');
  for (const [field, value] of [[fields.tolerance, '-1'], [fields.months, '0'], [fields.months, '121'], [fields.limit, '0']] as const) {
    const old = field.value;
    change(field, value);
    await expectValidation(dialog, field, 'number');
    change(field, old);
  }

  // Dismissing an unsaved form never creates a plan. Reopening starts a fresh form.
  const beforeClose = calls.length;
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(screen.queryByRole('region', { name: 'Momentum' }), 'Escape does not dismiss the page workspace');
  fireEvent.click(within(dialog).getByRole('button', { name: '← 返回优化任务' }));
  await waitFor(() => assert(!screen.queryByRole('region', { name: 'Momentum' }), 'Back returns to the task list'));
  await noRequests(beforeClose);
  assert(postCalls().length === 0, 'Closing a draft does not submit it');
  dialog = await openDetail();
  fields = zhFields(dialog);
  assert(fields.objective.value === defaultObjective && fields.stop.value === defaultStop && axisValue(fields.axis) === 'EE', 'Reopening restores the default plan');
  assert(fields.tolerance.value === '0' && fields.months.value === '1' && fields.limit.value === '', 'Reopening restores numeric defaults');
  const beforeCloseButton = calls.length;
  fireEvent.keyDown(window, { key:'Escape' });
  fireEvent.click(within(dialog).getByRole('button', { name: '← 返回优化任务' }));
  await waitFor(() => assert(!screen.queryByRole('region', { name: 'Momentum' }), 'Back button closes idle workspace'));
  await noRequests(beforeCloseButton);
  assert(postCalls().length === 0, 'Back button does not submit');
  dialog = await openDetail();
  fields = zhFields(dialog);

  const validObjective = '🦋'.repeat(4000), validStop = '🚀'.repeat(4000);
  change(fields.objective, `  ${validObjective}  `); change(fields.stop, `  ${validStop}  `);
  change(fields.axis, 'PARAMETERS'); change(fields.tolerance, '2.5'); change(fields.months, '3'); change(fields.limit, '7');
  const user = userEvent.setup({ document: window.document });
  await user.click(fields.months);
  await user.keyboard('{Enter}');
  await waitFor(() => assert(postCalls().length === 1, 'Enter submits a valid plan exactly once'));
  const pendingSave = within(dialog).getByRole('button', { name: /保存研究计划|保存中/ }) as HTMLButtonElement;
  assert(pendingSave.disabled, 'Save is disabled while command is pending');
  for (const control of Object.values(fields)) assert(control.disabled, 'Every plan field is disabled while saving');
  const presetButtons = [/控制回撤.*预设/, /检查稳健性.*预设/, /平衡改进.*预设/].map(name => within(dialog).getByRole('button', { name }) as HTMLButtonElement);
  assert(presetButtons.every(button => button.disabled), 'All preset buttons are disabled while saving');
  const busyValues = Object.values(fields).map(control => 'value' in control ? control.value : axisValue(control));
  await user.click(fields.objective); await user.keyboard('unexpected');
  await user.click(presetButtons[0]);
  assert(JSON.stringify(Object.values(fields).map(control => 'value' in control ? control.value : axisValue(control))) === JSON.stringify(busyValues), 'Disabled fields and presets do not respond while saving');
  fireEvent.click(pendingSave); fireEvent.click(pendingSave);
  assert(postCalls().length === 1, 'Double click while busy does not duplicate the command');
  const body = postCalls()[0].body as Record<string, unknown>;
  assert(body.expectedRevision === 4, 'Command uses the selected revision');
  assert(typeof body.requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId), 'Command includes a UUID requestId');
  assert(JSON.stringify({ ...body, requestId: '<uuid>' }) === JSON.stringify({ objective: validObjective, axis: 'PARAMETERS', economicTolerance: 2.5, reviewMonths: 3, maxCandidates: 7, stopCondition: validStop, requestId: '<uuid>', expectedRevision: 4 }), 'Command sends the exact trimmed plan and concurrency receipt');
  const pendingCount = calls.length;
  const back = within(dialog).getByRole('button', { name: '← 返回优化任务' }) as HTMLButtonElement;
  assert(back.disabled, 'Back is disabled while saving');
  fireEvent.click(back);
  fireEvent.keyDown(window, { key: 'Escape' });
  assert(screen.queryByRole('region', { name: 'Momentum' }), 'Busy workspace cannot be dismissed while saving');
  await noRequests(pendingCount);
  assert(resolveCommand, 'Pending command is held by the mock');
  await act(async () => { resolveCommand!(json({ ...task, state: 'WAITING_AGENT', revision: 5, plan: { objective: validObjective, axis: 'PARAMETERS', economicTolerance: 2.5, reviewMonths: 3, maxCandidates: 7, stopCondition: validStop } })); });
  await waitFor(() => assert(within(dialog).getByRole('button', { name: /^3\s*研究进度$/ }).getAttribute('aria-current') === 'step', 'Saving a plan opens the waiting research stage'));
  fireEvent.click(within(dialog).getByRole('button', { name: /^2\s*研究计划$/ }));
  assert(within(dialog).getByRole('heading', { name: validObjective }), 'Saved plan is shown in its stage');
  assert(!within(dialog).queryByLabelText('优化目标') && !within(dialog).queryByLabelText('停止条件'), 'Saved plan is no longer editable');
  assert(postCalls().length === 1, 'Successful response does not duplicate submission');
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
console.log('Optimization plan form: page workspace and validation Modal, local presets, validation and single mock submission passed');
