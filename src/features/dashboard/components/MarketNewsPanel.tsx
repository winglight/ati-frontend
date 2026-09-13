import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MarketNewsItem, MarketNewsList } from '@services/marketApi';
import { fetchMarketNewsDetail } from '@services/marketApi';
import styles from './MarketNewsPanel.module.css';

interface Props {
  token?: string | null;
  news: MarketNewsList | null;
}

export default function MarketNewsPanel({ token, news }: Props) {
  const { t, i18n } = useTranslation();
  const [selected, setSelected] = useState<MarketNewsItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const locale = i18n.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
  const formatter = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }), [locale]);

  useEffect(() => {
    setSelected(null);
  }, [news?.symbol]);

  const openDetail = async (item: MarketNewsItem) => {
    setSelected(item);
    if (!token) return;
    setLoadingDetail(true);
    try {
      setSelected(await fetchMarketNewsDetail(token, item.id));
    } catch {
      // The list item still contains enough information to open the source.
    } finally {
      setLoadingDetail(false);
    }
  };

  return (
    <aside className={styles.panel} aria-label={t('dashboard.news.title', 'Recent news')}>
      <header className={styles.header}>
        <div>
          <h3>{t('dashboard.news.title', 'Recent news')}</h3>
          <span>{t('dashboard.news.subtitle', 'Same symbol · last 24 hours')}</span>
        </div>
        <span className={styles.count}>{news?.items.length ?? 0}/10</span>
      </header>
      <div className={styles.list}>
        {news === null ? (
          <div className={styles.empty}>{t('common.loading', 'Loading…')}</div>
        ) : news.items.length ? news.items.map((item) => (
          <button key={item.id} type="button" className={styles.item} onClick={() => void openDetail(item)}>
            <time>{formatter.format(new Date(item.publishedAt))}</time>
            <strong>{item.title}</strong>
            <span>{item.source}</span>
          </button>
        )) : (
          <div className={styles.empty}>{t('dashboard.news.empty', 'No matching news in the last 24 hours')}</div>
        )}
      </div>
      {selected ? (
        <div className={styles.detailBackdrop} role="presentation" onClick={() => setSelected(null)}>
          <section className={styles.detail} role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <button type="button" className={styles.close} onClick={() => setSelected(null)} aria-label={t('common.close', 'Close')}>×</button>
            <time>{formatter.format(new Date(selected.publishedAt))}</time>
            <h3>{selected.title}</h3>
            {loadingDetail ? <p>{t('common.loading', 'Loading…')}</p> : null}
            {selected.summary ? <p>{selected.summary.replace(/<[^>]*>/g, ' ')}</p> : null}
            <a href={selected.url} target="_blank" rel="noreferrer">
              {t('dashboard.news.open_source', 'Open FinancialJuice source')}
            </a>
          </section>
        </div>
      ) : null}
    </aside>
  );
}
