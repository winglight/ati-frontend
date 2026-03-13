import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader from '../components/PageHeader';
import layoutStyles from '../PageLayout.module.css';
import NewsLlmTradeNav from './NewsLlmTradeNav';
import styles from './NewsLlmTrade.module.css';
import {
  fetchNews,
  listRecentNewsJobs,
  startNewsRefreshJob,
  startNewsSentimentJob,
  subscribeToNewsEvents,
  type NewsArticle
} from '@services/newsService';
import { fetchNewsLlmConfig } from '@services/newsLlmTrade';
import { useAppSelector } from '@store/hooks';

const formatTimestamp = (value?: string | null): string => {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })}`;
};

function NewsLlmTradeNewsListPage() {
  const token = useAppSelector((state) => state.auth.token);
  const [symbol, setSymbol] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availableSymbols, setAvailableSymbols] = useState<string[]>([]);
  const [refreshProgress, setRefreshProgress] = useState<string | null>(null);
  const [sentimentProgress, setSentimentProgress] = useState<string | null>(null);
  const [activeRefreshJobId, setActiveRefreshJobId] = useState<string | null>(null);
  const [activeSentimentJobId, setActiveSentimentJobId] = useState<string | null>(null);

  const loadSymbols = useCallback(async () => {
    if (!token) {
      setAvailableSymbols([]);
      return;
    }
    try {
      const response = await fetchNewsLlmConfig(token);
      const options = (response.config?.symbols ?? [])
        .filter((entry) => entry.enabled && typeof entry.symbol === 'string')
        .map((entry) => entry.symbol.trim().toUpperCase())
        .filter((entry) => entry.length > 0);
      const unique = Array.from(new Set(options));
      setAvailableSymbols(unique);
    } catch (_error) {
      setAvailableSymbols([]);
    }
  }, [token]);

  const loadNews = useCallback(async () => {
    if (!token) {
      setError('当前尚未登录，无法查询新闻。');
      setNews([]);
      setTotal(0);
      return 0;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await fetchNews({ symbol: symbol.trim(), limit: page * pageSize }, token);
      setNews(result.items);
      setTotal(result.total);
      return result.total;
    } catch (err) {
      setError(err instanceof Error ? err.message : '获取新闻失败');
      return 0;
    } finally {
      setLoading(false);
    }
  }, [token, symbol, page, pageSize]);

  useEffect(() => {
    void loadSymbols();
  }, [loadSymbols]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let disposed = false;
    void (async () => {
      const count = await loadNews();
      if (disposed || count > 0 || activeRefreshJobId) {
        return;
      }
      try {
        const job = await startNewsRefreshJob(token, { limit: Math.max(pageSize, 20) });
        if (disposed) {
          return;
        }
        setActiveRefreshJobId(job.jobId);
        setRefreshProgress('0% · 已自动触发首次刷新');
      } catch (_error) {
        return;
      }
    })();
    return () => {
      disposed = true;
    };
  }, [token, loadNews, activeRefreshJobId, pageSize]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const jobs = await listRecentNewsJobs(token, 20);
        if (cancelled) {
          return;
        }
        const refreshRunning = jobs.find((item) => item.jobType === 'refresh' && item.status === 'running');
        if (refreshRunning) {
          setActiveRefreshJobId(refreshRunning.jobId);
          setRefreshProgress(
            `${Math.round((refreshRunning.progress ?? 0) * 100)}% · ${refreshRunning.message ?? '刷新中'}`
          );
        }
        const sentimentRunning = jobs.find((item) => item.jobType === 'sentiment' && item.status === 'running');
        if (sentimentRunning) {
          setActiveSentimentJobId(sentimentRunning.jobId);
          setSentimentProgress(
            `${Math.round((sentimentRunning.progress ?? 0) * 100)}% · ${sentimentRunning.message ?? 'AI评分中'}`
          );
        }
      } catch (_error) {
        return;
      }
    })();
    const subscription = subscribeToNewsEvents({
      tokenProvider: () => token,
      topics: ['news_service.jobs'],
      onEvent: (event) => {
        if (event.channel !== 'news_service.jobs') {
          return;
        }
        const payload = event.payload as Record<string, unknown>;
        const jobId = typeof payload.job_id === 'string' ? payload.job_id : '';
        const jobType = typeof payload.job_type === 'string' ? payload.job_type : '';
        const progress = typeof payload.progress === 'number' ? payload.progress : 0;
        const statusText = typeof payload.message === 'string' ? payload.message : '';
        const status = typeof payload.status === 'string' ? payload.status : '';
        const summary = `${Math.round(progress * 100)}% · ${statusText || '处理中'}`;
        if (jobType === 'refresh') {
          setActiveRefreshJobId(jobId || null);
          setRefreshProgress(summary);
          if (status === 'completed') {
            setActiveRefreshJobId(null);
            setRefreshProgress('刷新完成');
            void loadNews();
          }
        }
        if (jobType === 'sentiment') {
          setActiveSentimentJobId(jobId || null);
          setSentimentProgress(summary);
          if (status === 'completed') {
            setActiveSentimentJobId(null);
            setSentimentProgress('AI评分完成');
            void loadNews();
          }
        }
      }
    });
    return () => {
      cancelled = true;
      subscription.dispose();
    };
  }, [token, loadNews]);

  const handleSymbolChange = (value: string) => {
    setSymbol(value);
    setPage(1);
  };

  const totalPages = useMemo(() => {
    if (pageSize <= 0) {
      return 1;
    }
    const computed = Math.ceil(total / pageSize);
    return computed > 0 ? computed : 1;
  }, [total, pageSize]);

  const visibleNews = useMemo(() => {
    const start = (page - 1) * pageSize;
    return news.slice(start, start + pageSize);
  }, [news, page, pageSize]);

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="News LLM Trade"
        description="按 symbol 查看订阅新闻列表与最新情绪摘要。"
        actions={[
          {
            label: loading ? '刷新中…' : '刷新数据',
            variant: 'outline',
            onClick: () => {
              if (!token) {
                return;
              }
              void (async () => {
                setError(null);
                try {
                  const job = await startNewsRefreshJob(token, {
                    symbol: symbol.trim() || undefined,
                    limit: Math.max(pageSize, 20)
                  });
                  setActiveRefreshJobId(job.jobId);
                  setRefreshProgress('0% · 刷新任务已提交');
                } catch (err) {
                  setError(err instanceof Error ? err.message : '启动刷新任务失败');
                }
              })();
            },
            disabled: loading || Boolean(activeRefreshJobId) || Boolean(activeSentimentJobId)
          },
          {
            label: activeSentimentJobId ? 'AI评分中…' : '提交AI评分',
            variant: 'outline',
            onClick: () => {
              if (!token) {
                return;
              }
              void (async () => {
                setError(null);
                try {
                  const job = await startNewsSentimentJob(token, {
                    symbol: symbol.trim() || undefined,
                    limit: Math.max(pageSize, 20)
                  });
                  setActiveSentimentJobId(job.jobId);
                  setSentimentProgress('0% · AI评分任务已提交');
                } catch (err) {
                  setError(err instanceof Error ? err.message : '提交新闻 AI 评分失败');
                }
              })();
            },
            disabled: loading || Boolean(activeRefreshJobId) || Boolean(activeSentimentJobId)
          }
        ]}
      />
      <div className={styles.pageContent}>
        <NewsLlmTradeNav />

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>新闻筛选</h2>
              <div className={styles.sectionHint}>支持按 symbol 过滤与分页查看。</div>
            </div>
          </div>
          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label className={styles.label}>Symbol</label>
              <select
                className={styles.select}
                value={symbol}
                onChange={(event) => handleSymbolChange(event.target.value)}
              >
                <option value="">全部已订阅</option>
                {availableSymbols.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label className={styles.label}>每页数量</label>
              <select
                className={styles.select}
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                {[10, 20, 50].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {error ? <div className={`${styles.statusMessage} ${styles.statusError}`}>{error}</div> : null}
          {refreshProgress ? <div className={styles.statusMessage}>{`刷新进度：${refreshProgress}`}</div> : null}
          {sentimentProgress ? <div className={styles.statusMessage}>{`AI评分进度：${sentimentProgress}`}</div> : null}
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>订阅新闻</h2>
              <div className={styles.sectionHint}>共 {total} 条记录，当前第 {page} 页。</div>
            </div>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>来源</th>
                  <th>标题</th>
                  <th>Symbol</th>
                  <th>情绪</th>
                </tr>
              </thead>
              <tbody>
                {visibleNews.length === 0 && !loading ? (
                  <tr>
                    <td colSpan={5} className={styles.emptyCell}>
                      暂无新闻记录，调整筛选条件后重试。
                    </td>
                  </tr>
                ) : null}
                {visibleNews.map((item) => (
                  <tr key={item.id}>
                    <td>{formatTimestamp(item.publishedAt)}</td>
                    <td>{item.source ?? '—'}</td>
                    <td>{item.title}</td>
                    <td>{item.symbols.join(', ')}</td>
                    <td>{`${item.sentiment.toFixed(2)} ${item.sentimentTag ? `· ${item.sentimentTag}` : ''}${item.sentimentReason ? ` · ${item.sentimentReason}` : ''}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={styles.paginationBar}>
            <div className={styles.paginationInfo}>
              第 {page} / {totalPages} 页 · 每页 {pageSize} 条
            </div>
            <div className={styles.paginationControls}>
              <button
                type="button"
                className={styles.pageButton}
                onClick={() => setPage((prev) => Math.max(prev - 1, 1))}
                disabled={page <= 1 || loading}
              >
                上一页
              </button>
              <button
                type="button"
                className={styles.pageButton}
                onClick={() => setPage((prev) => Math.min(prev + 1, totalPages))}
                disabled={loading || page >= totalPages}
              >
                下一页
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export default NewsLlmTradeNewsListPage;
