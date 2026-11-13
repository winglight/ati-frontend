import {act, cleanup, fireEvent, render, within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {setLanguage} from '../../i18n/index.js';
import StrategyManagementOverview from './StrategyManagementOverview.js';
import type {SpecPackageSummary} from '../../services/specApi.js';
const assert = (value: unknown, message: string) => {if (!value) throw new Error(message);};
const packages: SpecPackageSummary[] = [
  {id: 1, packageKey: 'studio', name: 'Published rules', schemaVersion: 'v1', packageType: 'STRATEGY_PACKAGE', lifecycleStatus: 'published', sourceType: 'cloud_release'},
  {id: 2, packageKey: 'local', name: 'Local rules', schemaVersion: 'v1', packageType: 'STRATEGY_PACKAGE', lifecycleStatus: 'published', sourceType: 'LOCAL_USER'},
  {id: 3, packageKey: 'screener', name: 'Dynamic candidates', schemaVersion: 'v1', packageType: 'STRATEGY_PACKAGE', lifecycleStatus: 'published', sourceType: 'LOCAL_USER', usage: 'SCREENER', latestVersionLabel: 'v1'}
];
let details: number | null = null, binding: number | null = null, imported = 0, generated = 0;
try {
  await act(async () => {setLanguage('en');});
  const view = render(<MemoryRouter><StrategyManagementOverview packages={packages} deployments={[]}
    onDetails={item => {details = item.id;}} onBind={item => {binding = item.id;}}
    onImport={() => {imported++;}} onGenerate={() => {generated++;}}/></MemoryRouter>);
  assert(view.getAllByRole('button', {name: 'View rules'}).length === 3, 'all three product types share one strategy table');
  assert(!view.container.querySelector('a[href="/spec-runtime"]'), 'the retired page must have no entry');
  fireEvent.click(view.getByRole('tab', {name: /Local general/}));
  assert(view.getByText('Local rules') && !view.queryByText('Published rules'), 'source classification must isolate local general strategies');
  fireEvent.click(view.getByRole('button', {name: 'Configure run'}));
  assert(details === 2, 'ordinary configuration must open the existing package detail flow');
  fireEvent.click(view.getByRole('tab', {name: /Screener dedicated/}));
  assert(view.getAllByRole('button', {name: 'View rules'}).length === 1 && !view.queryByRole('button', {name: 'Configure run'}), 'dynamic templates use binding actions instead of fixed-symbol creation');
  fireEvent.click(view.getByRole('button', {name: 'Bind Screener'}));
  assert(binding === 3, 'the chosen template identity must reach the binding modal');
  assert(view.getByRole('link', {name: 'Historical performance'}).getAttribute('href') === '/reports?tab=combinations', 'performance belongs to existing combination reports');
  fireEvent.change(view.getByRole('searchbox', {name: 'Search strategies'}), {target: {value: 'absent'}});
  fireEvent.click(view.getByRole('button', {name: 'Generate with Copilot'}));
  assert(generated === 1, 'an empty local category retains generation access');
  fireEvent.click(view.getByRole('tab', {name: /Studio imported/}));
  fireEvent.click(view.getByRole('button', {name: 'Import from Studio'}));
  assert(imported === 1, 'Studio empty state keeps native import access');
  assert(within(view.getByRole('tablist', {name: 'Strategy level'})).getByRole('tab', {name: /Running instances/}), 'runtime monitoring is a separate layer within the same page');
} finally {cleanup();}
