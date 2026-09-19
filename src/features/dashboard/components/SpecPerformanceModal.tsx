import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  fetchSpecDeploymentPerformanceList,
  fetchSpecPackagePerformance,
  type SpecDeploymentPerformanceRangeSummary,
  type SpecDeploymentPerformanceSummary
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import { formatDateKey } from '@features/strategies/utils/dateAggregation';
import { buildSpecPerformanceRange } from '@utils/specPerformanceRange';
import { getBrowserResolvedTimeZone } from '@utils/timezone';
import { useTranslation } from '@i18n';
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
  const { i18n } = useTranslation();
  const isEnglish = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = useCallback((english: string, chinese: string) => isEnglish ? english : chinese, [isEnglish]);
  const token = useAppSelector((state) => state.auth.token);
  const browserTimezone = useMemo(() => getBrowserResolvedTimeZone() ?? 'UTC', []);
  const [items, setItems] = useState<SpecDeploymentPerformanceSummary[]>([]);
  const [summary, setSummary] = useState<SpecDeploymentPerformanceRangeSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState<string>(() => formatDateKey(new Date(), browserTimezone));
  const [endDate, setEndDate] = useState<string>(() => formatDateKey(new Date(), browserTimezone));
  const [sortKey, setSortKey] = useState<SortKey>('netPnl');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const { startTime, endTime } = useMemo(
    () => buildSpecPerformanceRange(startDate, endDate, browserTimezone),
    [browserTimezone, endDate, startDate]
  );

  useEffect(() => {
    if (!open || !token) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchSpecDeploymentPerformanceList(token, { startTime, endTime })
      .then(async (response) => {
        if (cancelled) {
          return;
        }
        const deploymentsByPackage = new Map<number, SpecDeploymentPerformanceSummary[]>();
        response.items.forEach((item) => {
          const current = deploymentsByPackage.get(item.packageId) ?? [];
          current.push(item);
          deploymentsByPackage.set(item.packageId, current);
        });
        const strategyItems = await Promise.all(
          [...deploymentsByPackage.entries()].map(async ([packageId, deployments]) => {
            const detail = await fetchSpecPackagePerformance(token, packageId, {
              startTime,
              endTime
            });
            const representative = deployments[0];
            const symbols = [...new Set(deployments.map((item) => item.symbol).filter(Boolean))];
            const activeCount = deployments.filter((item) => item.status === 'running').length;
            return {
              ...representative,
              deploymentId: -packageId,
              versionLabel: `${deployments.length} deployments`,
              status: `${activeCount}/${deployments.length} running`,
              symbol: symbols.join(', ') || null,
              netPnl: detail.netPnl,
              realizedPnl: detail.realizedPnl,
              unrealizedPnl: detail.unrealizedPnl,
              commission: detail.commission,
              tradeCount: detail.tradeCount,
              filledOrderCount: detail.filledOrderCount,
              winRate: detail.winRate,
              profitFactor: detail.profitFactor,
              maxDrawdown: detail.maxDrawdown,
              sharpe: detail.sharpe,
              openPositionGroupCount: detail.openPositionGroupCount,
              closedPositionGroupCount: detail.closedPositionGroupCount,
              updatedAt: detail.updatedAt
            } satisfies SpecDeploymentPerformanceSummary;
          })
        );
        if (cancelled) return;
        setItems(strategyItems);
        setSummary(response.summary);
        setError(null);
      })
      .catch((nextError) => {
        if (cancelled) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : l('Failed to load SPEC performance', '加载 SPEC 绩效失败'));
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [endTime, l, open, startTime, token]);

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
    <Modal open={open} onClose={onClose} title={l('SPEC Strategy Performance', 'SPEC 策略绩效')} size="xl">
      {error ? <div className={styles.errorBanner}>{error}</div> : null}
      <div className={styles.toolbar}>
        <div className={styles.dateInputs}>
          <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          <span>—</span>
          <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
        </div>
        <span className={styles.summaryLabel}>{l('Timezone:', '时区：')} {browserTimezone}</span>
        <button className={styles.sortButton} type="button" onClick={() => setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'))}>
          {sortDir === 'asc' ? l('Ascending', '升序') : l('Descending', '降序')}
        </button>
      </div>
      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>{l('Total Realized', '累计 Realized')}</span>
          <strong>{formatNumber(summary?.totalRealizedPnl ?? null)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>{l('Total Commission', '累计 Commission')}</span>
          <strong>{formatNumber(summary?.totalCommission ?? null)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>{l('Total Trades', '累计成交')}</span>
          <strong>{formatInteger(summary?.totalTradeCount ?? null)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>{l('Running Deployments', '运行中部署')}</span>
          <strong>{formatInteger(summary?.activeDeploymentCount ?? null)}</strong>
        </div>
      </div>
      {loading ? (
        <div className={styles.empty}>{l('Loading...', '加载中...')}</div>
      ) : orderedItems.length ? (
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{l('Strategy', '策略')}</th>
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
        <div className={styles.empty}>{l('No SPEC performance data to display.', '当前没有可展示的 SPEC 绩效数据。')}</div>
      )}
    </Modal>
  );
}
