import { useEffect, useMemo, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  fetchSpecDeploymentPerformanceList,
  type SpecDeploymentPerformanceSummary
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import styles from './SpecPerformanceModal.module.css';

interface SpecPerformanceModalProps {
  open: boolean;
  onClose: () => void;
}

type SortKey =
  | 'netPnl'
  | 'realizedPnl'
  | 'commission'
  | 'tradeCount'
  | 'filledOrderCount'
  | 'winRate'
  | 'maxDrawdown'
  | 'sharpe';

const formatNumber = (value?: number | null, digits = 2): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
};

const formatInteger = (value?: number | null): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
};

export default function SpecPerformanceModal({ open, onClose }: SpecPerformanceModalProps) {
  const token = useAppSelector((state) => state.auth.token);
  const [items, setItems] = useState<SpecDeploymentPerformanceSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [sortKey, setSortKey] = useState<SortKey>('netPnl');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const startTime = useMemo(() => `${startDate}T00:00:00.000Z`, [startDate]);
  const endTime = useMemo(() => `${endDate}T23:59:59.999Z`, [endDate]);

  useEffect(() => {
    if (!open || !token) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchSpecDeploymentPerformanceList(token, { startTime, endTime })
      .then((nextItems) => {
        if (cancelled) {
          return;
        }
        setItems(nextItems);
        setError(null);
      })
      .catch((nextError) => {
        if (cancelled) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 SPEC 绩效失败');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [endTime, open, startTime, token]);

  const orderedItems = useMemo(
    () =>
      [...items].sort((left, right) => {
        const leftValue = left[sortKey] ?? 0;
        const rightValue = right[sortKey] ?? 0;
        const normalizedLeft = typeof leftValue === 'number' ? leftValue : 0;
        const normalizedRight = typeof rightValue === 'number' ? rightValue : 0;
        return sortDir === 'asc' ? normalizedLeft - normalizedRight : normalizedRight - normalizedLeft;
      }),
    [items, sortDir, sortKey]
  );

  const filteredSummary = useMemo(() => {
    return {
      totalRealizedPnl: items.reduce((sum, item) => sum + item.realizedPnl, 0),
      totalCommission: items.reduce((sum, item) => sum + item.commission, 0),
      totalTradeCount: items.reduce((sum, item) => sum + item.tradeCount, 0),
      activeDeploymentCount: items.filter((item) => item.status === 'running').length
    };
  }, [items]);

  const columnMax = useMemo(() => {
    const pick = (key: SortKey) =>
      Math.max(...items.map((item) => (typeof item[key] === 'number' ? (item[key] as number) : 0)), 0);
    return {
      netPnl: pick('netPnl'),
      realizedPnl: pick('realizedPnl'),
      commission: pick('commission'),
      tradeCount: pick('tradeCount'),
      filledOrderCount: pick('filledOrderCount'),
      winRate: pick('winRate'),
      maxDrawdown: pick('maxDrawdown'),
      sharpe: pick('sharpe')
    };
  }, [items]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDir('desc');
  };

  return (
    <Modal open={open} onClose={onClose} title="SPEC 策略绩效" size="xl">
      {error ? <div className={styles.errorBanner}>{error}</div> : null}
      <div className={styles.toolbar}>
        <div className={styles.dateInputs}>
          <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          <span>—</span>
          <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
        </div>
        <button className={styles.sortButton} type="button" onClick={() => setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'))}>
          {sortDir === 'asc' ? '升序' : '降序'}
        </button>
      </div>
      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计 Realized</span>
          <strong>{formatNumber(filteredSummary.totalRealizedPnl)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计 Commission</span>
          <strong>{formatNumber(filteredSummary.totalCommission)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计成交</span>
          <strong>{formatInteger(filteredSummary.totalTradeCount)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>运行中部署</span>
          <strong>{formatInteger(filteredSummary.activeDeploymentCount)}</strong>
        </div>
      </div>
      {loading ? (
        <div className={styles.empty}>加载中...</div>
      ) : orderedItems.length ? (
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>策略</th>
                <th>Symbol</th>
                <th>Status</th>
                <th onClick={() => toggleSort('netPnl')}>Net PnL</th>
                <th onClick={() => toggleSort('realizedPnl')}>Realized</th>
                <th onClick={() => toggleSort('commission')}>Commission</th>
                <th onClick={() => toggleSort('winRate')}>Win Rate</th>
                <th onClick={() => toggleSort('maxDrawdown')}>Max DD</th>
                <th onClick={() => toggleSort('sharpe')}>Sharpe</th>
                <th onClick={() => toggleSort('tradeCount')}>Trades</th>
                <th onClick={() => toggleSort('filledOrderCount')}>Filled</th>
              </tr>
            </thead>
            <tbody>
              {orderedItems.map((item) => (
                <tr key={item.deploymentId}>
                  <td>{item.packageName || item.packageKey}</td>
                  <td>{item.symbol ?? '—'}</td>
                  <td>{item.status}</td>
                  <td className={item.netPnl === columnMax.netPnl ? styles.maxCell : ''}>{formatNumber(item.netPnl)}</td>
                  <td className={item.realizedPnl === columnMax.realizedPnl ? styles.maxCell : ''}>{formatNumber(item.realizedPnl)}</td>
                  <td className={item.commission === columnMax.commission ? styles.maxCell : ''}>{formatNumber(item.commission)}</td>
                  <td className={(item.winRate ?? 0) === columnMax.winRate ? styles.maxCell : ''}>{item.winRate == null ? '—' : `${(item.winRate * 100).toFixed(1)}%`}</td>
                  <td className={(item.maxDrawdown ?? 0) === columnMax.maxDrawdown ? styles.maxCell : ''}>{formatNumber(item.maxDrawdown ?? null)}</td>
                  <td className={(item.sharpe ?? 0) === columnMax.sharpe ? styles.maxCell : ''}>{formatNumber(item.sharpe ?? null)}</td>
                  <td className={item.tradeCount === columnMax.tradeCount ? styles.maxCell : ''}>{formatInteger(item.tradeCount)}</td>
                  <td className={item.filledOrderCount === columnMax.filledOrderCount ? styles.maxCell : ''}>{formatInteger(item.filledOrderCount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={styles.empty}>当前没有可展示的 SPEC 绩效数据。</div>
      )}
    </Modal>
  );
}
