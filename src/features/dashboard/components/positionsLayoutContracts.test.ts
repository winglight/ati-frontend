import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const positionsSource = readFileSync('src/features/dashboard/components/PositionsPanel.tsx', 'utf8');
const positionsStyles = readFileSync('src/features/dashboard/components/PositionsPanel.module.css', 'utf8');
const watchButtonStyles = readFileSync('src/components/AddToWatchlistButton.module.css', 'utf8');
const dashboardSource = readFileSync('src/pages/DashboardPage.tsx', 'utf8');
const accountSummarySource = readFileSync('src/features/dashboard/components/AccountSummaryCard.tsx', 'utf8');
const mobileSource = readFileSync('src/pages/MobileMonitorPage.tsx', 'utf8');

describe('Account, positions, and Watchlist layout contracts', () => {
  it('syncs asset ATR/SL/TP for authenticated SPEC users after legacy strategy removal', () => {
    assert.doesNotMatch(dashboardSource, /strategiesSlice|strategiesThunks|strategyRealtime|LEGACY_STRATEGY_UI_ENABLED/);
    assert.match(dashboardSource, /\{token && positionScopeKey && accountStatus==='succeeded' \? \(\s*<Suspense fallback=\{null\}>\s*<ExitEngineCompactPanel\s+key=\{positionScopeKey\}\s+hidden/);
    assert.doesNotMatch(dashboardSource, /exitEngineSyncReady|setExitEngineSyncReady/);
    assert.match(dashboardSource, /onItemsChange=\{handleExitItemsChange\}/);
  });

  it('keeps account scope above parallel position and order workspaces', () => {
    assert.match(dashboardSource, /useWorkspacePageHeader\(copilotScope, accountDetails\)/);
    assert.match(dashboardSource, /<WorkbenchBlotter[\s\S]*positions=\{[\s\S]*<PositionsPanel compact[\s\S]*orders=\{<OrdersPanel compact/);
    assert.doesNotMatch(positionsSource, /<PanelCard|label:\s*['"]EE['"]/);
  });

  it('does not render the pending quote message and keeps Watchlist columns compact', () => {
    assert.doesNotMatch(positionsSource, /quote_loading|更新报价中/);
    assert.match(positionsStyles, /--watchlist-columns:\s*minmax\(74px, 1\.35fr\)/);
    assert.doesNotMatch(positionsStyles, /min-width:\s*466px/);
  });

  it('draws the chart Watch button with the same circular control treatment', () => {
    assert.match(watchButtonStyles, /\.iconButton\.iconButton[^}]*border:\s*1px solid[^}]*border-radius:\s*999px/s);
  });

  it('renders Account Summary without a title bar, refresh action, time, or valuation label', () => {
    assert.doesNotMatch(accountSummarySource, /title=\{t\('dashboard\.account\.title'\)\}/);
    assert.doesNotMatch(accountSummarySource, /dashboard\.account\.actions\.refresh|formatUpdatedTime|valuationRow|valuationLabel/);
    assert.match(accountSummarySource, /allowedValuationCurrencies\.length > 1[\s\S]*<select[\s\S]*valuationCurrency/);
  });

  it('keeps successful mobile data requests alive and displays the database order id', () => {
    assert.doesNotMatch(mobileSource, /\[accountLoaded, brokerAccountId, equityStatus, token\]/);
    assert.doesNotMatch(mobileSource, /\[accountLoaded, token, watchlistStatus\]/);
    assert.match(mobileSource, /className=\{styles\.orderId\}>#\{order\.id\}/);
    assert.doesNotMatch(mobileSource, /className=\{styles\.orderId\}>#\{order\.adapterOrderId/);
  });
});
