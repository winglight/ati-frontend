import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from '@i18n';
import OptimizationReports from './OptimizationReports';
import type { OptimizationTask } from './reportsApi';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const originalFetch = globalThis.fetch;
const evidence: OptimizationTask['evidence'] = {
  scope: { from: '2026-10-01T00:00:00Z', toExclusive: '2026-11-01T00:00:00Z' },
  ledger: { metrics: { netRealizedPnl: '7.50', grossRealizedPnl: '8.50', fees: '1.00', tradeCount: 2, winRate: 0.5, currency: 'USD', profitFactor: 2 }, quality: { status: 'COMPLETE', issues: [] }, ledgerRevision: 'ledger' },
  specHash: 'spec', latestVersionId: 1, configurations: []
};
const base: OptimizationTask = { id: 'workspace-momentum', kind: 'TASK', name: 'Momentum', packageId: 1, revision: 4, state: 'ASSESSMENT_READY', evidenceHash: 'evidence', previewHash: 'preview', createdAt: '2026-10-20T00:00:00Z', evidence, allowedActions: ['decision'] };
const plan: NonNullable<OptimizationTask['plan']> = { objective: 'Reduce overnight exposure', axis: 'EE', economicTolerance: 0, reviewMonths: 1, maxCandidates: null, stopCondition: 'Stop when evidence is insufficient' };
const planned: OptimizationTask = { ...base, id: 'workspace-range', name: 'Range finder', state: 'WAITING_AGENT', plan };
const candidate: OptimizationTask = { ...base, id: 'workspace-candidate', name: 'Candidate strategy', state: 'CANDIDATE_FROZEN', plan, studyId: 'study', candidate: { candidateHash: 'c'.repeat(64), deploymentId: 2 } };
const terminal: OptimizationTask = { ...base, id: 'workspace-archived', name: 'Archived strategy', state: 'KEEP', allowedActions: [] };
let tasks = [base, planned, candidate, terminal];
const calls: Array<{ url: string; method: string }> = [];
const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const parsed = new URL(String(input), 'http://localhost');
  const url = parsed.pathname + parsed.search, method = init?.method ?? 'GET';
  calls.push({ url, method });
  if(method==='GET' && url==='/spec/reports/v2/optimization/workspace-range/audit'){
    return json({status:'ACTIVE',title:'Range study',activeReplay:{title:'Calendar replay',samePlan:true,
      branchId:'branch_child',run:{runId:'run_child'},progress:{stageKey:'R05',status:'WAITING_REVIEW',gate:'PASS'}}});
  }
  if (method === 'GET' && url === '/spec/reports/v2/optimization') return json({ items: tasks });
  if (method === 'GET' && url === '/spec/reports/v2/optimization/strategies') return json({ items: [{ packageId: 1, name: 'Momentum' }] });
  const task = tasks.find(item => url === `/spec/reports/v2/optimization/${item.id}`);
  if (method === 'GET' && task) return json(task);
  throw new Error(`Unexpected workspace request: ${method} ${url}`);
};
const change = (element: HTMLElement, value: string): void => { fireEvent.change(element, { target: { value } }); };
const switchLanguage = async (language: string): Promise<void> => { await act(async () => { await i18n.changeLanguage(language); }); };
const noRequests = async (count: number, message: string): Promise<void> => {
  await act(async () => { await Promise.resolve(); });
  assert(calls.length === count && calls.every(call => call.method === 'GET'), message);
};
const stageNames = ['Trade assessment', 'Research plan', 'Research progress', 'Independent validation', 'Forward validation', 'Decision and effects'];
const selectStage = (detail: HTMLElement, index: number): HTMLButtonElement => {
  const nav = within(detail).getByRole('navigation', { name: 'Research stages' });
  const button = within(nav).getByRole('button', { name: new RegExp(`^${index + 1}\\s*${stageNames[index]}$`) }) as HTMLButtonElement;
  fireEvent.click(button);
  assert(button.getAttribute('aria-current') === 'step', `Stage ${index + 1} is selected`);
  assert(nav.querySelectorAll('[aria-current="step"]').length === 1, 'Exactly one research stage is current');
  return button;
};
const openTask = async (task: OptimizationTask): Promise<HTMLElement> => {
  const row = within(screen.getByRole('table')).getByText(task.name).closest('tr');
  assert(row, 'Task row is visible');
  const before = calls.length;
  fireEvent.click(within(row!).getByRole('button', { name: 'View task' }));
  const detail = await screen.findByRole('region', { name: task.name });
  await waitFor(() => assert(calls.length === before + 2, 'Opening a task performs the two existing detail reads'));
  assert(!screen.queryByRole('dialog'), 'The workspace is a page region, not a modal');
  assert(!screen.queryByRole('searchbox', { name: 'Search tasks' }), 'The task list is replaced by the detail workspace');
  return detail;
};

try {
  await switchLanguage('en');
  render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
  await noRequests(0, 'Hidden cloud route does not fetch task or strategy data');
  const localRoute = screen.getByRole('button', { name: /^Local manual selection/ });
  const cloudRoute = screen.getByRole('button', { name: /^Cloud Studio research/ });
  assert(localRoute.getAttribute('aria-pressed') === 'true' && cloudRoute.getAttribute('aria-pressed') === 'false', 'Local manual selection is the initial route');
  assert(!screen.queryByRole('table'), 'Local route is separate from the cloud task list');
  assert(!screen.queryByRole('button', { name: 'Assess strategies' }), 'Local route does not offer an assessment action that switches into cloud research');
  const local = screen.getByRole('region', { name: 'Local manual selection' });
  const localNav = within(local).getByRole('navigation', { name: 'Local steps' });
  const localNames = ['Select solution', 'Review effective changes', 'Application and effects'];
  const localHeadings = ['Select an existing local solution', 'Review the effective configuration', 'Application and effects'];
  assert(within(localNav).getAllByRole('button').length === 3, 'Local route has exactly three steps');
  for (const [index, name] of localNames.entries()) {
    const button = within(localNav).getByRole('button', { name: new RegExp(`^${index + 1}\\s*${name}$`) });
    fireEvent.click(button);
    assert(button.getAttribute('aria-current') === 'step' && localNav.querySelectorAll('[aria-current="step"]').length === 1, 'Exactly one local step is selected');
    assert(within(local).getByRole('heading', { name: localHeadings[index] }), 'Each local step displays its own explanation');
    assert(within(local).getByRole('button',{name:'Load saved selections'}),'Existing local selections can be loaded explicitly');
    assert(!within(local).queryByRole('textbox') && !within(local).queryByRole('combobox') && !within(local).queryByRole('button', { name: /Confirm|Apply|Rollback/ }), 'Unavailable local steps offer no fabricated solution or write control');
    await noRequests(0, 'Local navigation neither writes nor fetches cloud data');
  }

  fireEvent.click(cloudRoute);
  await screen.findByText('Momentum');
  assert(cloudRoute.getAttribute('aria-pressed') === 'true', 'Cloud route is explicitly selected');
  assert(screen.getByRole('button', { name: 'Assess strategies' }), 'Assessment creation is available after explicitly choosing cloud research');
  const search = screen.getByRole('searchbox', { name: 'Search tasks' }) as HTMLInputElement;
  const filter = screen.getByRole('combobox', { name: 'Filter status' }) as HTMLSelectElement;
  const rows = (): HTMLElement[] => within(screen.getByRole('table')).getAllByRole('row').slice(1);
  assert(rows().length === 4, 'Cloud list starts with all saved tasks');
  change(search, '  MOMENTUM ');
  assert(rows().length === 1 && rows()[0].textContent?.includes('Momentum'), 'Search trims whitespace and matches strategy names without case sensitivity');
  change(search, 'overnight');
  assert(rows().length === 2, 'Search includes saved research objectives');
  change(filter, 'WAITING_AGENT');
  assert(rows().length === 1 && rows()[0].textContent?.includes('Range finder'), 'State and text filters are applied together');
  await switchLanguage('zh');
  assert((screen.getByRole('searchbox', { name: '搜索任务' }) as HTMLInputElement).value === 'overnight', 'Search input survives a language switch');
  assert((screen.getByRole('combobox', { name: '筛选状态' }) as HTMLSelectElement).value === 'WAITING_AGENT', 'State filter survives a language switch');
  await switchLanguage('en');
  change(search, 'no such task');
  assert(rows().length === 0 && screen.getByText('No matching tasks. Adjust your search or filter.'), 'Unmatched filters display a useful empty state');
  change(search, ''); change(filter, 'all');
  assert(rows().length === 4, 'Clearing filters restores every task');
  await noRequests(2, 'Search, status filtering and language switches remain local');

  change(search, 'Momentum'); change(filter, 'ASSESSMENT_READY');
  const detail = await openTask(base);
  assert(!screen.queryByRole('button', { name: 'Assess strategies' }), 'An open task does not expose an unrelated assessment action');
  const nav = within(detail).getByRole('navigation', { name: 'Research stages' });
  assert(within(nav).getAllByRole('button').length === 6, 'Cloud workspace has exactly six stages');
  const count = calls.length;
  selectStage(detail, 1);
  fireEvent.click(within(detail).getByRole('button',{name:'Edit research plan'}));
  const planDialog=screen.getByRole('dialog',{name:'Edit research plan'});
  const objective = within(planDialog).getByRole('textbox', { name: 'Research objective' }) as HTMLTextAreaElement;
  const stop = within(planDialog).getByRole('textbox', { name: 'Stop condition' }) as HTMLTextAreaElement;
  const planForm = objective.closest('form');
  assert(planForm, 'Plan has an explicit submit form');
  change(objective, 'Keep my edited objective'); change(stop, 'Keep my edited stop condition');
  fireEvent.keyDown(document,{key:'Escape'});
  for (let index = 0; index < stageNames.length; index++) {
    selectStage(detail, index);
    if (index === 0) assert(within(detail).getByRole('heading', { name: 'Frozen trade facts' }), 'Assessment shows frozen evidence');
    if (index === 1) assert(within(detail).getByRole('button', { name: 'Edit research plan' }), 'Plan exposes its own save action');
    if (index === 2) assert(within(detail).getByRole('heading', { name: 'Research has not started' }), 'Research shows the actual missing-study state');
    if (index === 3) assert(within(detail).getByRole('heading', { name: 'No candidate is ready for verification' }), 'Independent validation explains the missing candidate catalog');
    if (index === 4) assert(within(detail).getByRole('heading', { name: 'Forward validation has not started' }), 'Forward validation shows unmet prerequisites');
    if (index === 5) assert(within(detail).getByRole('heading', { name: 'Application and rollback' }), 'Decision explains the application capability gap');
    assert(Boolean(within(detail).queryByRole('button', { name: 'Edit research plan' })) === (index === 1), 'Plan submission is visible only in the plan stage');
    assert(Boolean(within(detail).queryByRole('button', { name: 'Record decision' })) === (index === 5), 'Decision submission is visible only in the decision stage');
    assert(!within(detail).queryByRole('button', { name: /Confirm application|Preview rollback|Verify and freeze candidate/ }), 'Unavailable candidate and application actions are never exposed');
    await noRequests(count, 'Stage navigation does not trigger research, commands or reconciliation');
  }

  fireEvent.click(within(detail).getByRole('button',{name:'Record decision'}));
  const rationale = screen.getByRole('textbox', { name: 'Decision rationale' }) as HTMLTextAreaElement;
  const decisionForm = rationale.closest('form');
  assert(decisionForm, 'Decision has an explicit submit form');
  change(rationale, 'Keep my decision explanation');
  fireEvent.click(screen.getByRole('radio', { name: 'Gather more evidence' }));
  fireEvent.keyDown(document,{key:'Escape'});
  selectStage(detail, 2);
  assert(!within(detail).queryByRole('textbox', { name: 'Research objective' }) && !within(detail).queryByRole('textbox', { name: 'Decision rationale' }), 'Inactive forms are absent from the accessibility tree');
  fireEvent.submit(planForm!); fireEvent.submit(decisionForm!);
  assert(!screen.queryByRole('dialog'), 'Submitting retained hidden forms cannot open validation dialogs');
  await noRequests(count, 'Retained hidden forms cannot submit commands');
  await switchLanguage('zh');
  assert(within(detail).getByRole('button', { name: /^3\s*研究进度$/ }).getAttribute('aria-current') === 'step', 'Language changes preserve the active stage');
  await switchLanguage('en');
  selectStage(detail, 1);
  fireEvent.click(within(detail).getByRole('button',{name:'Edit research plan'}));
  const reopenedPlan=screen.getByRole('dialog',{name:'Edit research plan'});
  assert((within(reopenedPlan).getByRole('textbox', { name: 'Research objective' }) as HTMLTextAreaElement).value === 'Keep my edited objective', 'Draft objective survives stage and language changes');
  assert((within(reopenedPlan).getByRole('textbox', { name: 'Stop condition' }) as HTMLTextAreaElement).value === 'Keep my edited stop condition', 'Draft stop condition survives stage and language changes');
  fireEvent.keyDown(document,{key:'Escape'});
  selectStage(detail, 5);
  fireEvent.click(within(detail).getByRole('button',{name:'Record decision'}));
  assert((screen.getByRole('textbox', { name: 'Decision rationale' }) as HTMLTextAreaElement).value === 'Keep my decision explanation', 'Draft decision explanation survives navigation and language changes');
  assert((screen.getByRole('radio', { name: 'Gather more evidence' }) as HTMLInputElement).checked, 'Explicit decision choice survives navigation and language changes');
  fireEvent.keyDown(document, { key: 'Escape' });
  assert(detail.isConnected, 'Escape cannot accidentally close a page workspace');
  fireEvent.click(within(detail).getByRole('button', { name: '← Back to optimization tasks' }));
  assert(!detail.isConnected && screen.getByRole('table'), 'Back restores the task list');
  assert((screen.getByRole('searchbox', { name: 'Search tasks' }) as HTMLInputElement).value === 'Momentum' && (screen.getByRole('combobox', { name: 'Filter status' }) as HTMLSelectElement).value === 'ASSESSMENT_READY', 'Back preserves the list search and status filter');
  change(screen.getByRole('searchbox', { name: 'Search tasks' }), ''); change(screen.getByRole('combobox', { name: 'Filter status' }), 'all');
  await noRequests(count, 'Back does not save a draft or trigger a command');

  const candidateDetail = await openTask(candidate);
  const candidateCount = calls.length;
  selectStage(candidateDetail, 3);
  const compare = within(candidateDetail).getByRole('button', { name: 'Compare baseline and candidate' });
  selectStage(candidateDetail, 0);
  assert(!within(candidateDetail).queryByRole('button', { name: 'Compare baseline and candidate' }), 'Comparison command is hidden outside independent validation');
  fireEvent.click(compare);
  await noRequests(candidateCount, 'A retained hidden lifecycle action cannot issue a command');
  assert(calls.every(call => call.method === 'GET'), 'The entire navigation workflow is read-only');

  // Real backend-shaped snapshots, not a UI state selector, exercise the saved-record views.
  const comparison: NonNullable<OptimizationTask['comparison']> = { status: 'COMPLETE', economicGate: 'PASSED', actualNetPnl: '7.5', baselineNetPnl: '8.5', candidateNetPnl: '11.5', executionGap: '-1', candidateIncrement: '3', conditions: {} };
  const runningForward: NonNullable<OptimizationTask['forward']> = { state: 'RUNNING', protocol: { minimumSessions: 3, minimumTrades: 5, minimumNetPnl: 0, maximumDrawdown: 10 }, sessions: [{ date: '2026-10-21', state: 'RUNNING', observedBars: 18 }], verdict: { status: 'INSUFFICIENT', sessions: 1, trades: 2, netPnl: '4.5', maxDrawdown: '1.5' } };
  const snapshots: Array<{ task: OptimizationTask; phase: number; verify: (scope: HTMLElement) => void }> = [
    { task: { ...planned, id: 'view-research', name: 'Research in progress', state: 'STUDY_BOUND', studyId: 'study', nativeStudy: { study: { state: 'RUNNING' }, executionReady: true } }, phase: 2, verify: scope => {
      assert(within(scope).getByRole('button', { name: 'Refresh research status' }), 'Linked study exposes explicit synchronization');
      assert(within(scope).getByText('Running') && within(scope).getByText('Ready'), 'Research displays the returned native state and readiness');
      const refresh = within(scope).getByRole('button', { name: 'Refresh research status' }), stopFollowup = within(scope).getByRole('button', { name: 'Stop follow-up' });
      selectStage(scope, 0);
      assert(!within(scope).queryByRole('button', { name: 'Refresh research status' }) && !within(scope).queryByRole('button', { name: 'Stop follow-up' }), 'Research controls are hidden outside research progress');
      fireEvent.click(refresh); fireEvent.click(stopFollowup);
    } },
    { task: { ...candidate, id: 'view-comparison', name: 'Comparison evidence strategy', state: 'COMPARISON_READY', comparison }, phase: 3, verify: scope => {
      assert(within(scope).getByRole('columnheader', { name: 'Actual A' }) && within(scope).getByRole('columnheader', { name: 'Candidate increment C−B' }), 'Ready comparison retains the real evidence columns');
      assert(within(scope).getByRole('cell', { name: '11.5' }), 'Comparison displays the returned candidate net PnL');
    } },
    { task: { ...candidate, id: 'view-forward-running', name: 'Forward in progress', state: 'FORWARD_RUNNING', comparison, forward: runningForward }, phase: 4, verify: scope => {
      assert(within(scope).getByRole('heading', { name: /Forward validation.*Running/ }), 'Running forward state is displayed');
      assert(within(scope).getByRole('cell', { name: '2026-10-21' }) && within(scope).getByRole('cell', { name: '18' }), 'Forward view retains actual session date and observed bars');
      assert(within(scope).getByRole('button', { name: 'Stop validation' }), 'Running forward exposes its own stop action');
    } },
    { task: { ...candidate, id: 'view-forward-passed', name: 'Forward passed', state: 'FORWARD_COMPLETED', comparison, forward: { ...runningForward, state: 'COMPLETED', verdict: { ...runningForward.verdict, status: 'PASSED' } } }, phase: 4, verify: scope => {
      assert(within(scope).getByRole('heading', { name: /Forward validation.*Completed/ }) && within(scope).getByText('Passed'), 'Completed forward displays the returned passing verdict');
      assert(!within(scope).queryByRole('button', { name: 'Stop validation' }), 'Completed forward cannot be stopped again');
    } },
    { task: { ...candidate, id: 'view-effect', name: 'Applied effect', state: 'EFFECT_TRACKING', application: { id: 'saved-application', savedAt: '2026-10-22T00:00:00Z', runtimeAcknowledgedAt: '2026-10-22T00:01:00Z', activationAt: '2026-10-22T00:05:00Z' }, effect: { snapshot: { metrics: { ...evidence.ledger.metrics, netRealizedPnl: '12.75' } } } }, phase: 5, verify: scope => {
      assert(within(scope).getByRole('heading', { name: 'Application effect' }) && within(scope).getByText('12.75'), 'Effects display the actual saved application metric');
      assert(within(scope).getByText('2026-10-22T00:05:00Z'), 'Effects preserve the actual activation time');
      assert(!within(scope).queryByRole('button', { name: 'Record decision' }), 'An applied configuration cannot receive the pre-application decision form');
    } },
    { task: { ...planned, id: 'view-exception', name: 'Research exception', state: 'NATIVE_PENDING', studyId: 'study', pendingNative: { requestId: 'pending', tool: 'native' }, operationError: { code: 'BROKER_METADATA_UNAVAILABLE' }, nativeStudy: { study: { state: 'FAILED' }, executionReady: false, blockedReason: 'MARKET_DATA_UNAVAILABLE' } }, phase: 2, verify: scope => {
      assert(within(scope).getByRole('alert').textContent === 'Broker configuration data is unavailable.', 'Operation exception is displayed as a readable diagnostic');
      assert(within(scope).getByText('Market data is unavailable.'), 'The native blocking reason remains available');
      assert((within(scope).getByRole('button', { name: 'Stop follow-up' }) as HTMLButtonElement).disabled, 'Pending native work keeps follow-up action disabled');
    } }
  ];
  snapshots.push({
    task: { ...planned, state:'AUDIT_DRAFT', evidence:{ ...evidence, configurations:[{deploymentId:19,versionId:15,deploymentVersion:2}] },
      audit:{projectId:'project_private', branchId:'branch_private', title:'Range study · rp-'+'a'.repeat(32),
        deploymentId:19, createdHere:true, draftId:'plan_private'} },
    phase:2, verify:scope=>{
      const link=(name:string)=>within(scope).getByRole('link',{name}).getAttribute('href');
      assert(link('Range finder')==='/strategies?deploymentId=19','Strategy links to its deployment');
      assert(link('Range study')==='https://ati-studio.broyustudio.com/audits/project_private','Audit title opens Studio');
      assert(link('Baseline')?.includes('branchId=branch_private&stage=R02'),'Branch opens its strategy');
      assert(link('Strategy submitted')?.includes('stage=R03'),'Plan opens the execution contract');
      assert(!/project_private|branch_private|plan_private|rp-aaaa|workspace-range/.test(scope.textContent??''),'No internal keys are printed');
    }
  });
  for (const snapshot of snapshots) {
    cleanup(); tasks = [snapshot.task]; calls.length = 0;
    render(<OptimizationReports token="fake" period={{ grain: 'month', anchorDate: '2026-10-16' }} />);
    fireEvent.click(screen.getByRole('button', { name: /^Cloud Studio research/ }));
    await screen.findByText(snapshot.task.name);
    const scope = await openTask(snapshot.task);
    const snapshotCount = calls.length;
    selectStage(scope, snapshot.phase);
    snapshot.verify(scope);
    await noRequests(snapshotCount, 'Rendering saved research, comparison, forward, effect and exception states starts no operation');
    if(snapshot.task.audit){
      fireEvent.click(within(scope).getByRole('button',{name:'Refresh Audit'}));
      const child=await within(scope).findByRole('link',{name:'Calendar replay'});
      assert(child.getAttribute('href')?.includes('branchId=branch_child&runId=run_child&stage=R05'),'Replay opens the exact stage');
      assert(scope.textContent?.includes('Original plan replay') && !/branch_child|run_child/.test(scope.textContent),'Readable replay status');
      await noRequests(snapshotCount+1,'Refreshing the Audit only reads status once');
    }
  }
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
console.log('Optimization workspace: local routes, six stages, filters, retained drafts and phase-scoped commands passed');
