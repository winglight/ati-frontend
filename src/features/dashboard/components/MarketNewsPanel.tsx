import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { fetchMarketNews, type MarketNewsResponse } from '@services/marketApi';
import styles from './MarketNewsPanel.module.css';

type NewsResult = MarketNewsResponse | { error: true };

export default function MarketNewsPanel({ token, symbol }: { token: string; symbol: string }) {
  const { t, i18n } = useTranslation();
  const [request, setRequest] = useState(0);
  const [response, setResponse] = useState<{ request: number; result: NewsResult }>();
  const result = response?.request === request ? response.result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    fetchMarketNews(token, symbol, controller.signal).then(result => {
      if (!controller.signal.aborted) setResponse({ request, result });
    }).catch(() => {
      if (!controller.signal.aborted) {
        setResponse({ request, result: { error: true } });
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
        <span>{result && 'scope' in result && result.scope === 'market' && result.items.length
          ? t('dashboard.news.marketSubtitle') : t('dashboard.news.subtitle', { symbol })}</span>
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
      : 'error' in result ? <p role="status">{t('dashboard.news.unavailable')}</p>
      : !result.items.length ? <p role="status">{t('dashboard.news.empty')}</p>
      : <ul className={styles.list}>
        {result.items.map(item => {
          const timestamp = Date.parse(item.published_at);
          return <li key={item.article_id} className={styles.item}>
            {Number.isFinite(timestamp) && <time dateTime={item.published_at}>{formatter.format(timestamp)}</time>}
            <strong>{item.title}</strong>
            <span>{item.source}</span>
          </li>;
        })}
      </ul>}
  </aside>;
}
