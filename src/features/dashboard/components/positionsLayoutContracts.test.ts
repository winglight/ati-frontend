import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const positionsSource = readFileSync('src/features/dashboard/components/PositionsPanel.tsx', 'utf8');
const positionsStyles = readFileSync('src/features/dashboard/components/PositionsPanel.module.css', 'utf8');
const watchButtonStyles = readFileSync('src/components/AddToWatchlistButton.module.css', 'utf8');
const dashboardSource = readFileSync('src/pages/DashboardPage.tsx', 'utf8');

describe('Account, positions, and Watchlist layout contracts', () => {
  it('embeds positions inside Account Summary without a separate panel header or EE action', () => {
    assert.match(dashboardSource, /<AccountSummaryCard[\s\S]*<PositionsPanel[\s\S]*<\/AccountSummaryCard>/);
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
});
