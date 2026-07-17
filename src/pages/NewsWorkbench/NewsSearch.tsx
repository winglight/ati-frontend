import { useEffect, useMemo, useState } from 'react';
import type { NewsArticle, SentimentSignal } from '@services/newsService';
import styles from './NewsWorkbench.module.css';
import { formatNewsTimestamp } from '@utils/newsTime';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

export interface NewsSearchFilters {
  symbol: string;
  keyword: string;
  limit: number;
}

export interface NewsSearchProps {
  filters: NewsSearchFilters;
  loading: boolean;
  news: NewsArticle[];
  total: number;
  lastUpdated?: string | null;
  recentSignals: SentimentSignal[];
  onSearch: (filters: NewsSearchFilters) => void;
  error?: string | null;
}

const clampLimit = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 20;
  }
  return Math.min(Math.max(Math.floor(value), 1), 100);
};

const calculateSignalSummary = (signals: SentimentSignal[]) => {
  if (signals.length === 0) {
    return {
      averageProbability: 0,
      positiveCount: 0,
      negativeCount: 0,
      sampleSize: 0
    };
  }
  let probabilitySum = 0;
  let positiveCount = 0;
  let negativeCount = 0;
  for (const signal of signals) {
    probabilitySum += signal.probability;
    if (signal.rating >= 4) {
      positiveCount += 1;
    } else if (signal.rating <= 2) {
      negativeCount += 1;
    }
  }
  return {
    averageProbability: probabilitySum / signals.length,
    positiveCount,
    negativeCount,
    sampleSize: signals.length
  };
};

function NewsSearch({ filters, loading, news, total, lastUpdated, recentSignals, onSearch, error }: NewsSearchProps) {
  useTranslation();
  const [symbol, setSymbol] = useState(filters.symbol);
  const [keyword, setKeyword] = useState(filters.keyword);
  const [limit, setLimit] = useState(filters.limit);

  useEffect(() => {
    setSymbol(filters.symbol);
    setKeyword(filters.keyword);
    setLimit(filters.limit);
  }, [filters.symbol, filters.keyword, filters.limit]);

  const summary = useMemo(() => calculateSignalSummary(recentSignals), [recentSignals]);

  const filteredNews = useMemo(() => {
    if (!keyword.trim()) {
      return news;
    }
    const lowered = keyword.trim().toLowerCase();
    return news.filter((item) =>
      item.title.toLowerCase().includes(lowered) || item.summary.toLowerCase().includes(lowered)
    );
  }, [keyword, news]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch({
      symbol: symbol.trim().toUpperCase(),
      keyword: keyword.trim(),
      limit: clampLimit(limit)
    });
  };

  return (
    <section className={styles.section} aria-label="news-search">
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>{l('News Search', '新闻检索')}</h2>
          <p className={styles.sectionDescription}>
            {l('Search the latest news samples and sentiment summaries by symbol and keyword.', '查询最新的新闻样本并查看情绪信号摘要，支持按标的与关键词过滤。')}
          </p>
        </div>
        {lastUpdated ? (
          <span className={styles.sectionDescription}>{l('Last Updated:', '最近更新：')}{formatNewsTimestamp(lastUpdated, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
        ) : null}
      </div>
      <div className={styles.sectionBody}>
        <form className={styles.formRow} onSubmit={handleSubmit}>
          <div className={styles.formControl}>
            <label htmlFor="news-symbol">{l('Symbol', '交易标的')}</label>
            <input
              id="news-symbol"
              value={symbol}
              onChange={(event) => setSymbol(event.target.value)}
              placeholder={l('e.g. BTC-USDT', '如 BTC-USDT')}
            />
          </div>
          <div className={styles.formControl}>
            <label htmlFor="news-keyword">{l('Keyword Filter', '关键词过滤')}</label>
            <input
              id="news-keyword"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={l('Optional; filter by title or summary', '可选，按标题/摘要过滤')}
            />
          </div>
          <div className={styles.formControl}>
            <label htmlFor="news-limit">{l('Result Limit', '返回条数')}</label>
            <input
              id="news-limit"
              type="number"
              min={1}
              max={100}
              value={limit}
              onChange={(event) => setLimit(Number.parseInt(event.target.value, 10) || 0)}
            />
          </div>
          <div className={styles.formActions}>
            <button className={styles.primaryButton} type="submit" disabled={loading}>
              {loading ? l('Loading…', '加载中…') : l('Search', '执行检索')}
            </button>
          </div>
        </form>
        <div className={styles.signalSummary}>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Samples', '样本数量')}</span>
            <span className={styles.summaryValue}>{summary.sampleSize}</span>
          </div>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Average Sentiment Probability', '平均情绪概率')}</span>
            <span className={styles.summaryValue}>{summary.averageProbability.toFixed(2)}</span>
          </div>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Positive Signals', '积极信号')}</span>
            <span className={styles.summaryValue}>{summary.positiveCount}</span>
          </div>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>{l('Negative Signals', '消极信号')}</span>
            <span className={styles.summaryValue}>{summary.negativeCount}</span>
          </div>
        </div>
        <div>
          <p className={styles.sectionDescription}>
            {l(`Showing ${filteredNews.length} of ${total} records.`, `共返回 ${filteredNews.length} / ${total} 条记录。`)}
          </p>
        </div>
        {error ? <p className={styles.errorText}>{error}</p> : null}
        {filteredNews.length === 0 ? (
          <p className={styles.emptyState}>{l('No matching news. Adjust the filters and try again.', '暂无符合条件的新闻，请调整过滤条件后重试。')}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{l('Time', '时间')}</th>
                  <th scope="col">{l('Title', '标题')}</th>
                  <th scope="col">{l('Source', '来源')}</th>
                  <th scope="col">{l('Symbol', '标的')}</th>
                  <th scope="col">{l('Sentiment', '情绪')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredNews.map((item) => (
                  <tr key={item.id}>
                    <td>{formatNewsTimestamp(item.publishedAt, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</td>
                    <td>{item.title}</td>
                    <td>{item.source}</td>
                    <td>
                      <div className={styles.badgeGroup}>
                        {item.symbols.length > 0
                          ? item.symbols.map((symbolEntry) => (
                              <span key={symbolEntry} className={styles.badge}>
                                {symbolEntry}
                              </span>
                            ))
                          : '—'}
                      </div>
                    </td>
                    <td>{item.sentiment.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

export default NewsSearch;
