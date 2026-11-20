import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import i18n from '@i18n';
import MarketNewsPanel, { formatNewsAge } from './MarketNewsPanel';

const originalFetch = globalThis.fetch;
const requests: Array<{ url: URL; signal?: AbortSignal | null; finish: (response: Response) => void }> = [];
globalThis.fetch = (input, init) => new Promise(resolve => {
  assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-news-token');
  requests.push({ url: new URL(String(input), 'http://localhost'), signal: init?.signal, finish: resolve });
});

try {
  assert.equal(formatNewsAge(1000, 4000, 'en'), '3 sec. ago');
  assert.equal(formatNewsAge(1000, 61000, 'en'), '1 min. ago');
  assert.equal(formatNewsAge(1000, 7201000, 'en'), '2 hr. ago');
  assert.equal(formatNewsAge(1000, 1000, 'zh-CN'), '0秒前');
  assert.equal(formatNewsAge(10000, 1000, 'en'), '0 sec. ago');
  await i18n.changeLanguage('en');
  const view = render(<MarketNewsPanel key="MNQ" token="synthetic-news-token" symbol="MNQ" />);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.pathname, '/market/news');
  assert.equal(requests[0].url.searchParams.get('symbol'), 'MNQ');
  assert.equal(requests[0].url.searchParams.get('limit'), '18');
  assert.equal(requests[0].url.searchParams.get('include_context'), 'true');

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
  assert.equal(within(panel).queryByText('FinancialJuice'), null);
  assert.equal(within(panel).queryByText('AAPL · FinancialJuice headlines from the last 24 hours'), null);
  assert.equal(within(panel).queryByText('Stale symbol headline'), null);
  assert.equal(requests.length, 2);

  fireEvent.click(within(panel).getByRole('button', { name: 'Refresh news' }));
  assert.equal(requests.length, 3);
  await act(async () => {
    requests[2].finish(new Response(JSON.stringify({ scope: 'mixed', items: [{
      article_id: 'market-article', title: 'Treasury yields rise',
      source: 'FinancialJuice', published_at: '2026-11-05T17:00:00Z', topic: 'market'
    }, {
      article_id: 'sector-article', title: 'Chipmakers rally',
      source: 'FinancialJuice', published_at: '2026-11-05T16:50:00Z', topic: 'sector'
    }] })));
  });
  assert.equal(within(panel).queryByText('Market headlines · FinancialJuice · Last 24 hours'), null);
  assert.ok(within(panel).getByText('Treasury yields rise'));
  assert.ok(within(panel).getByText('Market'));
  assert.ok(within(panel).getByText('Chipmakers rally'));
  assert.ok(within(panel).getByText('Sector'));

  fireEvent.click(within(panel).getByRole('button', { name: 'Refresh news' }));
  await act(async () => { requests[3].finish(new Response('', { status: 503 })); });
  assert.ok(within(panel).getByText('Unable to load FinancialJuice news. Try refreshing.'));

  cleanup();
  requests.length = 0;
  const details = render(<MarketNewsPanel token="synthetic-news-token" symbol="MNQ" />);
  const article = {
    article_id: '1234567890abcdef12345678', title: 'News with details',
    source: 'FinancialJuice', published_at: '2026-11-05T17:00:00Z'
  };
  await act(async () => requests[0].finish(new Response(JSON.stringify({ scope: 'symbol', items: [article] }))));
  assert.equal(requests.length, 1, 'headlines never preload article details');
  const trigger = details.getByRole('button', { name: article.title });
  trigger.focus();
  fireEvent.click(trigger);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url.pathname, `/market/news/articles/${article.article_id}`);
  assert.ok(details.getByRole('dialog', { name: article.title }));
  await act(async () => fireEvent.keyDown(window, { key: 'Escape' }));
  assert.equal(details.queryByRole('dialog'), null);
  assert.equal(requests[1].signal?.aborted, true, 'closing cancels the in-flight detail read');
  await waitFor(() => assert.equal(document.activeElement, trigger));
  await act(async () => requests[1].finish(new Response(JSON.stringify({ ...article, content: 'Stale article body' }))));
  assert.equal(details.queryByText('Stale article body'), null);
  assert.equal(requests.length, 2, 'closed details stay idle');
  fireEvent.click(trigger);
  await act(async () => requests[2].finish(new Response('', { status: 503 })));
  fireEvent.click(details.getByRole('button', { name: 'Retry' }));
  await act(async () => requests[3].finish(new Response(JSON.stringify({ ...article,
    content: 'Paragraph one\nParagraph two <img src="https://invalid.test/tracker">',
    source_url: 'https://www.financialjuice.com/news/fixture'
  }))));
  const dialog = details.getByRole('dialog');
  assert.ok(dialog.textContent?.includes('Paragraph one\nParagraph two'));
  assert.equal(dialog.querySelector('img'), null, 'feed content is rendered as text');
  assert.equal(within(dialog).getByRole('link', { name: 'Read the original article' }).getAttribute('href'),
    'https://www.financialjuice.com/news/fixture');
  fireEvent.click(within(dialog).getByText(/Paragraph one/));
  assert.ok(details.getByRole('dialog'), 'clicking content keeps the modal open');
  fireEvent.click(dialog.parentElement!);
  assert.equal(details.queryByRole('dialog'), null, 'backdrop closes details');
  fireEvent.click(trigger);
  await act(async () => requests[4].finish(new Response(JSON.stringify({ ...article, content: article.title, source_url: 'https://www.financialjuice.com/news/fixture' }))));
  assert.ok(details.getByText(i18n.t('dashboard.news.headlineOnly')));
  assert.ok(details.getByRole('link', {name: 'Read the original article'}));
} finally {
  cleanup();
  globalThis.fetch = originalFetch;
}
