import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { fetchMarketNews, MarketApiError, type MarketNewsHeadline } from '@services/marketApi';
import styles from './MarketNewsPanel.module.css';

type NewsResult =
  | { items: MarketNewsHeadline[] }
  | { error: 'unavailable' | 'unsupported' };

export default function MarketNewsPanel({ token, symbol }: { token: string; symbol: string }) {
  const { t, i18n } = useTranslation();
  const [request, setRequest] = useState(0);
  const [response, setResponse] = useState<{ request: number; result: NewsResult }>();
  const result = response?.request === request ? response.result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    fetchMarketNews(token, symbol, controller.signal).then(({ items }) => {
      if (!controller.signal.aborted) setResponse({ request, result: { items } });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        const reason = error instanceof MarketApiError && error.status === 501 ? 'unsupported' : 'unavailable';
        setResponse({ request, result: { error: reason } });
      }
    });
    return () => controller.abort();
  }, [token, symbol, request]);

  const formatter = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short'
  });

  return <aside className={styles.panel} aria-label={t('dashboard.news.title')}>
    <header className={styles.header}>
      <div>
        <h3>{t('dashboard.news.title')}</h3>
        <span>{t('dashboard.news.subtitle', { symbol })}</span>
      </div>
      <button
        type="button" className={styles.refreshButton}
        onClick={() => setRequest(value => value + 1)} disabled={!result}
        aria-label={t('dashboard.news.refresh')} title={t('dashboard.news.refresh')}
      >
        ↻
      </button>
    </header>
    {!result ? <p role="status">{t('common.loading')}</p>
      : 'error' in result ? <p role="status">{t(`dashboard.news.${result.error}`)}</p>
      : !result.items.length ? <p role="status">{t('dashboard.news.empty')}</p>
      : <ul className={styles.list}>
        {result.items.map(item => {
          const timestamp = Date.parse(item.published_at);
          return <li key={`${item.provider}:${item.article_id}`} className={styles.item}>
            {Number.isFinite(timestamp) && <time dateTime={item.published_at}>{formatter.format(timestamp)}</time>}
            <strong>{item.title}</strong>
            <span>{item.source} · {item.contract_symbol}</span>
          </li>;
        })}
      </ul>}
  </aside>;
}
