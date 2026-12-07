import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const source = (path: string) => readFileSync(path, 'utf8');
const featureRoot = 'src/features/screeners';

const files = (root: string): string[] => readdirSync(root).flatMap((name) => {
  const path = join(root, name);
  return statSync(path).isDirectory() ? files(path) : [path];
});

describe('Screeners frontend architecture contracts', () => {
  it('removes the desktop embedded feed while keeping licensed dedicated and mobile views', () => {
    const desktop = source('src/pages/DashboardPage.tsx');
    const mobile = source('src/pages/MobileMonitorPage.tsx');
    assert.doesNotMatch(desktop, /ScreenersPanel|useScreenersFeed|loadScreener/);
    const dedicated = source('src/features/workbench/ScreenersPage.tsx');
    assert.match(dedicated, /features\?\.screeners\?\.visible === true/);
    assert.match(dedicated, /<ScreenersPanel workspace/);
    assert.match(source('src/components/layout/TopBar.tsx'), /'\/screeners','Screener','Screener'/);
    assert.match(mobile, /features\?\.screeners\?\.visible === true/);
    assert.match(mobile, /strategyWorkspace === 'strategies' \|\| !screenersVisible/);
  });

  it('routes Screeners HTTP calls through the local Backend gateway', () => {
    const vite = source('vite.config.ts');
    const packageJson = source('package.json');
    const api = source('src/services/screenersApi.ts');
    assert.match(vite, /['"]\/screeners['"]:\s*\{/);
    assert.match(packageJson, /vite preview --config vite\.config\.ts/);
    assert.match(packageJson, /vite --config vite\.config\.ts/);
    assert.match(api, /request(?:<[^\n]+?>)?\('\/screeners\/summary'/);
  });

  it('uses realtime for preview progress with bounded status recovery for missed terminal events', () => {
    const combined = [
      ...files(featureRoot),
      'src/services/screenersApi.ts',
      'src/services/screenersRealtime.ts'
    ].filter((path) => /\.(ts|tsx)$/.test(path) && !path.endsWith('.test.ts') && !path.endsWith('.test.tsx')).map(source).join('\n');
    assert.doesNotMatch(combined, /setInterval/);
    assert.match(source('src/features/screeners/components/ScreenerWizard.tsx'), /fetchScreenerPreview/);
    assert.match(source('src/services/screenersApi.ts'), /wait_seconds/);
    assert.doesNotMatch(source('src/features/screeners/components/ScreenerWizard.tsx'), /setTimeout|setInterval/);
    assert.match(source('src/features/screeners/components/ScreenerWizard.tsx'), /previewEnvelope\?\.lastStagePayload/);
    assert.doesNotMatch(combined, /IBScreenerForm|AlpacaScreenerForm|reqScannerSubscription|watch_ohlcv/);
    assert.doesNotMatch(combined, /provider\s*===\s*['"](?:ib|alpaca)['"]/i);
  });

  it('keeps the order preview market stream push-only', () => {
    const previewHook = source('src/components/modals/hooks/useOrderPreviewMarketData.ts');
    assert.match(previewHook, /subscribeWebSocket/);
    assert.doesNotMatch(previewHook, /loadMarketSnapshot|fetchMarketSnapshot|setInterval/);
  });

  it('uses one summary request and lazy tab pagination', () => {
    const api = source('src/services/screenersApi.ts');
    const panel = source('src/features/screeners/components/ScreenersPanel.tsx');
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    assert.match(api, /request(?:<[^\n]+?>)?\('\/screeners\/summary'/);
    assert.match(panel, /lazy\(\(\) => import\('\.\/ScreenerDetailModal'\)\)/);
    assert.match(detail, /tab !== 'results' && tab !== 'logs'/);
    assert.doesNotMatch(detail, /tab !== 'overview' && tab !== 'results'/);
    assert.match(detail, /tab !== 'actions' && candidateAction === null/);
    assert.match(detail, /offset, 50/);
    assert.match(detail, /ScreenerResultsTable/);
    assert.match(detail, /lifecycle: 'CANDIDATE'/);
    assert.doesNotMatch(detail, /setTimeout|setInterval/);
  });

  it('opens runtime errors directly in the log dialog and renders successful traces', () => {
    const panel = source('src/features/screeners/components/ScreenersPanel.tsx');
    const row = source('src/features/screeners/components/ScreenerRow.tsx');
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const trace = source('src/features/screeners/components/TraceTable.tsx');
    assert.match(row, /onOpenLogs/);
    assert.match(row, /aria-haspopup="dialog"/);
    assert.match(panel, /setSelectedTab\('logs'\)/);
    assert.match(panel, /initialTab=\{selectedTab\}/);
    assert.match(detail, /initialTab \?\? 'overview'/);
    assert.match(trace, /screeners\.table\.status/);
    assert.match(trace, /input: item\.input/);
    assert.match(trace, /output: item\.output/);
  });

  it('navigates candidate history by Screener trading date', () => {
    const api = source('src/services/screenersApi.ts');
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const calendar = source('src/features/screeners/components/CandidateDateNavigator.tsx');
    assert.match(api, /params\.set\('session_date'/);
    assert.match(api, /params\.set\('cycle_id'/);
    assert.match(api, /runtime\/candidate-calendar/);
    assert.match(detail, /page\.sessionDate/);
    assert.match(detail, /CandidateDateNavigator/);
    assert.match(calendar, /datesWithCandidates/);
    assert.match(calendar, /tradingDates/);
    assert.match(calendar, /previousTradingDate/);
    assert.match(calendar, /nextTradingDate/);
  });

  it('keeps the compact candidate toolbar on one row and renders the calendar outside modal clipping', () => {
    const calendar = source('src/features/screeners/components/CandidateDateNavigator.tsx');
    const css = source('src/features/screeners/components/screeners.module.css');
    assert.match(calendar, /createPortal\(/);
    assert.match(calendar, /document\.body/);
    assert.match(calendar, /window\.innerWidth/);
    assert.match(calendar, /window\.innerHeight/);
    assert.match(css, /\.candidatesToolbar[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/);
    assert.match(css, /\.candidateDateNavigator[^}]*justify-content:\s*flex-start/);
    assert.match(css, /\.pagination[^}]*justify-content:\s*flex-end/);
    assert.match(css, /\.candidateCalendar[^}]*position:\s*fixed/);
  });

  it('keeps the create header compact and merges name with discovery', () => {
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const wizard = source('src/features/screeners/components/ScreenerWizard.tsx');
    assert.doesNotMatch(detail, /subtitle="统一 Logical Definition/);
    assert.match(wizard, /STEP_KEYS = \['basics', 'customFields', 'optionalActions'\]/);
    assert.doesNotMatch(wizard, /stepKey === 'review'/);
    assert.doesNotMatch(wizard, /STEP_KEYS = \[[^\]]*'discovery'/);
    assert.doesNotMatch(wizard, /label: 'Screener Key'/);
    assert.match(wizard, /stepKey === 'basics'/);
    assert.match(wizard, /screeners\.wizard\.primaryScanCode/);
    assert.match(wizard, /screeners\.wizard\.setScanCode/);
    assert.match(wizard, /onClick=\{openScannerPicker\}/);
    assert.match(wizard, /if \(key\) update\('discoveryKeys', \[key\]\)/);
    assert.doesNotMatch(wizard, /disabled=\{draft\.discoveryKeys\.length > 0\}/);
    assert.match(wizard, /screeners\.wizard\.catalog\.conditionTitle/);
    assert.match(wizard, /secondarySort: draft\.secondarySortEnabled/);
    assert.match(wizard, /detector: draft\.hodEnabled/);
    assert.match(wizard, /maxRows: draft\.candidateLimit/);
    assert.match(wizard, /notice\.severity !== 'INFO'/);
  });

  it('saves edit configuration from the modal header without wizard next controls', () => {
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const wizard = source('src/features/screeners/components/ScreenerWizard.tsx');
    assert.match(detail, /headerActions=\{!createMode && tab === 'configuration'/);
    assert.match(detail, /wizardRef\.current\?\.save\(\)/);
    assert.match(detail, /editing=\{!createMode\}/);
    assert.match(wizard, /!editing \? <footer className=\{styles\.wizardFooter\}>/);
    assert.match(wizard, /useImperativeHandle\(ref, \(\) => \(\{ save \}\)\)/);
  });

  it('uses the shared dashboard panel header and translated empty state', () => {
    const panel = source('src/features/screeners/components/ScreenersPanel.tsx');
    assert.match(panel, /title=\{t\('screeners_panel\.title'\)\}/);
    assert.match(panel, /label: t\('screeners_panel\.actions\.add'\)/);
    assert.match(panel, /t\('screeners_panel\.empty'\)/);
    assert.doesNotMatch(panel, /subtitle=|headerMeta=|\+ Screener|variant: 'primary'/);
  });

  it('does not cancel summary requests when their Redux status changes', () => {
    const hook = source('src/features/screeners/hooks/useScreenersFeed.ts');
    assert.match(hook, /task\.abort\(\);/);
    assert.match(hook, /}, \[dispatch, scopeKey, summaryOnly, definitionsOnly\]\);/);
    assert.match(hook, /useAuthenticatedScope\(\)/);
    assert.doesNotMatch(hook, /\[dispatch, token\]/);
    assert.match(hook, /dispatch\(screenersSnapshotRequested\(\)\);\n\s*const task = definitionsOnly && activeId\n\s*\? dispatch\(loadScreenerDashboard\(activeId\)\)/);
    assert.match(hook, /gapRequest\.current\?\.abort\(\)/);
    assert.doesNotMatch(hook, /const task = dispatch\(loadScreenerSummaries\(\)\);\n\s*return \(\) => task\.abort\(\);\n\s*}, \[dispatch, state\./);
  });

  it('shows classification in every stage preview and final results', () => {
    const preview = source('src/features/screeners/components/StagePreview.tsx');
    const results = source('src/features/screeners/components/ScreenerResultsTable.tsx');
    for (const field of ['sector', 'industry', 'subIndustry']) {
      assert.match(preview, new RegExp(field));
      assert.match(results, new RegExp(field));
    }
  });

  it('keeps Preview and Candidates on the same explicit market-data columns', () => {
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const results = source('src/features/screeners/components/ScreenerResultsTable.tsx');
    for (const field of ['price', 'bid', 'ask', 'volume', 'change_pct', 'high_of_day', 'sector', 'industry']) {
      assert.match(source('src/features/screeners/candidateFields.ts'), new RegExp(`'${field}'`));
    }
    assert.match(detail, /matchPreviewColumns/);
    assert.match(results, /columns\?\.map/);
  });

  it('renders all daily candidates as one reverse-chronological paged table', () => {
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const results = source('src/features/screeners/components/ScreenerResultsTable.tsx');
    assert.match(detail, /limit: 15/);
    assert.match(detail, /offset \+ 15/);
    assert.match(detail, /showCycleColumn/);
    assert.doesNotMatch(detail, /selectCandidateCycle|candidateCycles/);
    assert.match(results, /showCycleColumn \? <th>\{t\('screeners\.table\.time'\)\}/);
    assert.match(results, /\? \[\['all', items\]\]/);
    assert.match(results, /candidateGroupPrimary/);
    assert.match(results, /candidateGroupAlt/);
    assert.match(results, /duplicate_count/);
    assert.match(results, /` \* \$\{duplicateCount\}`/);
  });

  it('uses native catalog names for candidate columns', () => {
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    assert.match(detail, /fetchScreenerCatalogItems\('native_field'/);
    assert.match(detail, /buildCandidateColumns\(definition, t, nativeFieldNames\)/);
    assert.match(source('src/features/screeners/candidateFields.ts'), /nativeNames\.get\(key\)/);
  });

  it('shows actual asset values for native thresholds and exposes chart/watch actions', () => {
    const preview = source('src/features/screeners/components/StagePreview.tsx');
    const wizard = source('src/features/screeners/components/ScreenerWizard.tsx');
    const results = source('src/features/screeners/components/ScreenerResultsTable.tsx');
    const english = source('src/i18n/locales/en.json');
    const chinese = source('src/i18n/locales/zh.json');
    assert.match(preview, /field\.toFixed\(2\)/);
    assert.doesNotMatch(preview, /nativeFilterMatches/);
    assert.match(wizard, /floatSharesBelow: 'float_shares'/);
    assert.match(wizard, /key: 'numSharesBelow', name: 'Maximum shares outstanding'/);
    assert.match(chinese, /"maximumSharesOutstanding": "最大总股本"/);
    assert.match(source('src/features/screeners/candidateFields.ts'), /NATIVE_DISCOVERY_ONLY_FIELDS.has\(key\)/);
    assert.match(wizard, /nativeResultFields/);
    assert.match(preview, /AddToWatchlistButton/);
    assert.match(results, /AddToWatchlistButton/);
    assert.match(preview, /#market-monitor/);
    assert.match(results, /#market-monitor/);
    assert.doesNotMatch(english, /IB does not return the exact value/);
    assert.doesNotMatch(chinese, /IB 不返回精确值/);
  });

  it('keeps candidate actions on candidate rows and state-aware runtime controls on overview', () => {
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const results = source('src/features/screeners/components/ScreenerResultsTable.tsx');
    const api = source('src/services/specApi.ts');
    assert.match(results, /onWatch/);
    assert.match(results, /onTrade/);
    assert.match(detail, /openCandidateAction\('watch'/);
    assert.match(detail, /openCandidateAction\('trade'/);
    assert.match(detail, /runtimeCommands\.map/);
    assert.match(detail, /outsideSchedule/);
    assert.match(detail, /deploymentType: 'SCREENER_ONE_SHOT'/);
    assert.match(api, /SCREENER_ONE_SHOT/);
  });

  it('reuses Candidate Watch and Trade actions in recent screening results', () => {
    const panel = source('src/features/screeners/components/ScreenersPanel.tsx');
    const row = source('src/features/screeners/components/ScreenerRow.tsx');
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    assert.match(row, /onWatch=\{onWatch\}/);
    assert.match(row, /onTrade=\{onTrade\}/);
    assert.match(source('src/features/screeners/components/ScreenerResultsTable.tsx'), /screeners\.table\.actions/);
    assert.match(panel, /initialCandidateAction=\{candidateAction\?\.kind\}/);
    assert.match(panel, /initialSymbol=\{candidateAction\?\.symbol\}/);
    assert.match(detail, /initialCandidateAction \?\? null/);
  });

  it('keeps adapter constraints without repeating the adapter banner in the wizard', () => {
    const wizard = source('src/features/screeners/components/ScreenerWizard.tsx');
    const detail = source('src/features/screeners/components/ScreenerDetailModal.tsx');
    const notice = source('src/features/screeners/components/SemanticNotice.tsx');
    assert.doesNotMatch(wizard, /AdapterContextBanner/);
    assert.match(wizard, /severity === 'BLOCKING'/);
    assert.match(wizard, /disabled=\{blocking \|\| invalid \|\| busy\}/);
    assert.match(wizard, /combination: 'ALL'/);
    assert.match(wizard, /filterCombination: 'ALL'/);
    assert.match(wizard, /screeners\.wizard\.fields\.start/);
    assert.match(wizard, /America\/New_York/);
    assert.match(wizard, /createScreenerDraftPreview/);
    assert.doesNotMatch(wizard, /STEP_KEYS = \[[^\]]*actions/);
    assert.match(detail, /createMode && !capability\.v1StartAllowed/);
    assert.match(detail, /screeners\.detail\.unsupportedAction/);
    assert.match(notice, /t\(titleKey/);
    assert.match(notice, /t\(messageKey/);
    assert.match(notice, /screeners\.notices\.blockers/);
    assert.doesNotMatch(notice, /<span>\{code\}<\/span>/);
  });

  it('requires three characters and exposes an accessible catalog combobox', () => {
    const combo = source('src/features/screeners/components/CatalogCombobox.tsx');
    const wizard = source('src/features/screeners/components/ScreenerWizard.tsx');
    const scannerPicker = wizard.slice(
      wizard.indexOf('open={scannerPickerOpen}'),
      wizard.indexOf('open={fieldPickerOpen}')
    );
    const fieldPicker = wizard.slice(
      wizard.indexOf('open={fieldPickerOpen}'),
      wizard.indexOf('open={customEditorOpen}')
    );
    assert.match(combo, /trim\(\)\.length < 3/);
    assert.match(combo, /role="combobox"/);
    assert.match(combo, /aria-activedescendant/);
    assert.match(combo, /event\.key === 'ArrowDown'/);
    assert.match(combo, /event\.key === 'Enter'/);
    assert.match(combo, /SEARCH_DEBOUNCE_MS = 200/);
    assert.match(combo, /clearTimeout\(debounceRef\.current\)/);
    assert.match(combo, /setTimeout\(\(\) => \{/);
    assert.match(combo, /onChange=\{\(event\) => scheduleSearch\(event\.target\.value\)\}/);
    assert.ok(scannerPicker.indexOf('searchScanners') < scannerPicker.indexOf('catalogGroups'));
    assert.ok(fieldPicker.indexOf('searchFields') < fieldPicker.indexOf('catalogGroups'));
    assert.match(fieldPicker, /onChange=\{setFieldCandidate\}/);
    assert.match(fieldPicker, /disabled=\{!fieldCandidate\}/);
    assert.match(fieldPicker, /screeners\.wizard\.add/);
    assert.match(scannerPicker, /pickerSearchRow/);
    assert.match(fieldPicker, /pickerSearchRow/);
    assert.doesNotMatch(scannerPicker, /screeners\.wizard\.cancel/);
    assert.doesNotMatch(fieldPicker, /screeners\.wizard\.cancel/);
  });

  it('formats filter rules and recovers preview state when a pushed terminal event is missed', () => {
    const wizard = source('src/features/screeners/components/ScreenerWizard.tsx');
    const slice = source('src/store/slices/screenersSlice.ts');
    assert.match(wizard, /GTE: '>='/);
    assert.match(wizard, /LTE: '<='/);
    assert.match(wizard, /toLocaleString\('en-US'\)/);
    assert.match(wizard, /className=\{styles\.ruleDelete\}/);
    assert.match(wizard, /disabled=\{busy \|\| previewRunning/);
    assert.match(wizard, /stepKey === 'optionalActions' && draft\.discoveryKeys\.length > 0/);
    assert.match(wizard, /const finalPreviewPayload = previewTerminal && !previewFailed \? previewPayload : \{\}/);
    assert.match(wizard, /scannerEditor && selectScanner\(scannerEditor\)/);
    assert.match(wizard, /catalogGroups/);
    assert.match(slice, /lastStagePayload/);
    assert.match(wizard, /fetchScreenerPreview/);
    assert.match(wizard, /previewRecoveryEnvelope/);
  });

});
