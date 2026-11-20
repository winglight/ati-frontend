import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import { fetchMarketNews, fetchMarketNewsArticle, type MarketNewsResponse, type MarketNewsHeadline, type MarketNewsArticle } from '@services/marketApi';
import styles from './MarketNewsPanel.module.css';

export function formatNewsAge(timestamp: number, now: number, locale?: string): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  const [value, unit] = seconds < 60 ? [seconds, 'second'] as const
    : seconds < 3600 ? [Math.floor(seconds / 60), 'minute'] as const
    : seconds < 86400 ? [Math.floor(seconds / 3600), 'hour'] as const
    : [Math.floor(seconds / 86400), 'day'] as const;
  return new Intl.RelativeTimeFormat(locale, { numeric: 'always', style: 'short' }).format(-value, unit);
}

type NewsResult = MarketNewsResponse | { error: true };

export default function MarketNewsPanel({ token, symbol, fitted = false, summary }: {
  token: string; symbol: string; fitted?: boolean; summary?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [request, setRequest] = useState(0);
  const [response, setResponse] = useState<{ request: number; result: NewsResult }>();
  const [selected, setSelected] = useState<MarketNewsHeadline | null>(null);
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

  return <aside className={`${styles.panel} ${fitted ? styles.fitted : ''}`.trim()} aria-label={t('dashboard.news.title')}>
    {summary}
    <header className={styles.header}>
      <h3>{t('dashboard.news.title')}</h3>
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
            <div className={styles.newsMeta}>
              {item.topic && <span>{t(`dashboard.news.topics.${item.topic}`)}</span>}
              {Number.isFinite(timestamp) && <time dateTime={item.published_at} title={formatter.format(timestamp)}>{formatNewsAge(timestamp, now, i18n.resolvedLanguage)}</time>}
            </div>
            <button type="button" className={styles.headlineButton} onClick={() => setSelected(item)}
              aria-haspopup="dialog" title={t('dashboard.news.openDetails')}>
              {item.title}
            </button>
          </li>;
        })}
      </ul>}
    {selected && <NewsArticleDialog key={selected.article_id} token={token} article={selected}
      onClose={() => setSelected(null)} />}
  </aside>;
}

function NewsArticleDialog({ token, article, onClose }: {
  token: string;
  article: MarketNewsHeadline;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [detail, setDetail] = useState<MarketNewsArticle | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setDetail(null);
    fetchMarketNewsArticle(token, article.article_id, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetail(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [token, article.article_id, attempt]);

  const published = Date.parse(article.published_at);
  return <Modal open title={article.title} onClose={onClose} size="md">
    <article className={styles.detail}>
      <p>{article.source}{Number.isFinite(published) && <> · <time dateTime={article.published_at}>
        {new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' }).format(published)}
      </time></>}</p>
      {failed ? <div role="alert">
        <p>{t('dashboard.news.detailUnavailable')}</p>
        <button type="button" className={styles.refreshButton} onClick={() => setAttempt(value => value + 1)}>
          {t('dashboard.news.retry')}
        </button>
      </div> : !detail ? <p role="status">{t('common.loading')}</p> : <>
        <p className={styles.articleContent}>{detail.content?.trim() && detail.content.trim() !== article.title.trim() ? detail.content : t('dashboard.news.headlineOnly')}</p>
        {detail.source_url && <a href={detail.source_url} target="_blank" rel="noopener noreferrer">
          {t('dashboard.news.readOriginal')}
        </a>}
      </>}
    </article>
  </Modal>;
}
