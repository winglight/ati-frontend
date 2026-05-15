import { useEffect, useMemo, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  fetchSpecDeploymentPerformanceList,
  fetchSpecPerformanceSummary,
  type SpecDeploymentPerformanceSummary,
  type SpecPerformanceSummaryResponse
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import styles from './SpecPerformanceModal.module.css';

interface SpecPerformanceModalProps {
  open: boolean;
  onClose: () => void;
}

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
  const [summary, setSummary] = useState<SpecPerformanceSummaryResponse | null>(null);
  const [items, setItems] = useState<SpecDeploymentPerformanceSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !token) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    void Promise.all([
      fetchSpecPerformanceSummary(token),
      fetchSpecDeploymentPerformanceList(token)
    ])
      .then(([nextSummary, nextItems]) => {
        if (cancelled) {
          return;
        }
        setSummary(nextSummary);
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
  }, [open, token]);

  const orderedItems = useMemo(
    () => [...items].sort((left, right) => right.netPnl - left.netPnl),
    [items]
  );

  return (
    <Modal open={open} onClose={onClose} title="SPEC 策略绩效" size="xl">
      {error ? <div className={styles.errorBanner}>{error}</div> : null}
      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计 Realized</span>
          <strong>{formatNumber(summary?.totalRealizedPnl ?? null)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计 Unrealized</span>
          <strong>{formatNumber(summary?.totalUnrealizedPnl ?? null)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计成交</span>
          <strong>{formatInteger(summary?.totalTradeCount ?? null)}</strong>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>运行中部署</span>
          <strong>{formatInteger(summary?.activeDeploymentCount ?? null)}</strong>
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
                <th>Net PnL</th>
                <th>Realized</th>
                <th>Trades</th>
                <th>Filled</th>
              </tr>
            </thead>
            <tbody>
              {orderedItems.map((item) => (
                <tr key={item.deploymentId}>
                  <td>{item.packageName || item.packageKey}</td>
                  <td>{item.symbol ?? '—'}</td>
                  <td>{item.status}</td>
                  <td>{formatNumber(item.netPnl)}</td>
                  <td>{formatNumber(item.realizedPnl)}</td>
                  <td>{formatInteger(item.tradeCount)}</td>
                  <td>{formatInteger(item.filledOrderCount)}</td>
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
