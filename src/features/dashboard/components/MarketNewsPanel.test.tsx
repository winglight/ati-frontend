import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import i18n from '@i18n';
import MarketNewsPanel from './MarketNewsPanel';

const originalFetch = globalThis.fetch;
const requests: Array<{ url: URL; signal?: AbortSignal | null; finish: (response: Response) => void }> = [];
globalThis.fetch = (input, init) => new Promise(resolve => {
  assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-news-token');
  requests.push({ url: new URL(String(input), 'http://localhost'), signal: init?.signal, finish: resolve });
});

try {
  await i18n.changeLanguage('en');
  const view = render(<MarketNewsPanel key="MNQ" token="synthetic-news-token" symbol="MNQ" />);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.pathname, '/market/news');
  assert.equal(requests[0].url.searchParams.get('symbol'), 'MNQ');
  assert.equal(requests[0].url.searchParams.get('limit'), '10');

  view.rerender(<MarketNewsPanel key="AAPL" token="synthetic-news-token" symbol="AAPL" />);
  assert.equal(requests[0].signal?.aborted, true);
  assert.equal(requests[1].url.searchParams.get('symbol'), 'AAPL');
  await act(async () => {
    requests[1].finish(new Response(JSON.stringify({ scope: 'symbol', items: [{
      article_id: 'fixture-article', title: 'Current symbol headline',
      source: 'FinancialJuice', published_at: '2026-11-05T16:30:00Z'
    }] })));
    requests[0].finish(new Response(JSON.stringify({ items: [{ title: 'Stale symbol headline' }] })));
  });
  const panel = view.getByRole('complementary', { name: 'Recent news' });
  assert.ok(within(panel).getByText('Current symbol headline'));
  assert.ok(within(panel).getByText('FinancialJuice'));
  assert.ok(within(panel).getByText('AAPL · FinancialJuice headlines from the last 24 hours'));
  assert.equal(within(panel).queryByText('Stale symbol headline'), null);
  assert.equal(requests.length, 2);

  fireEvent.click(within(panel).getByRole('button', { name: 'Refresh news' }));
  assert.equal(requests.length, 3);
  await act(async () => {
    requests[2].finish(new Response(JSON.stringify({ scope: 'market', items: [{
      article_id: 'market-article', title: 'Treasury yields rise',
      source: 'FinancialJuice', published_at: '2026-11-05T17:00:00Z'
    }] })));
  });
  assert.ok(within(panel).getByText('Market headlines · FinancialJuice · Last 24 hours'));
  assert.ok(within(panel).getByText('Treasury yields rise'));

  fireEvent.click(within(panel).getByRole('button', { name: 'Refresh news' }));
  await act(async () => { requests[3].finish(new Response('', { status: 503 })); });
  assert.ok(within(panel).getByText('Unable to load FinancialJuice news. Try refreshing.'));
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
