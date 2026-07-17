import PanelCard from '@features/dashboard/components/PanelCard';
import i18n, { useTranslation } from '@i18n';
import type { RiskMetricsSummary } from '../types';
import styles from './RiskMetricsPanel.module.css';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface RiskMetricsPanelProps {
  metrics: RiskMetricsSummary | null;
  realtimeError?: string;
}

const formatNumber = (value: number | undefined, digits = 0): string => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '0';
  }
  return value.toFixed(digits);
};

function RiskMetricsPanel({ metrics, realtimeError }: RiskMetricsPanelProps) {
  useTranslation();
  const totalEvents = metrics?.totalEvents ?? 0;
  const blockedOrders = metrics?.actions?.block_order ?? 0;
  const reducePosition = metrics?.actions?.reduce_position ?? 0;
  const lastEventAt = metrics?.lastEventAt ?? null;

  return (
    <PanelCard title={l('Risk Metrics', '风控指标')}>
      <div className={styles.metricsGrid}>
        <div className={styles.summaryRow}>
          <span>{l('Real-time Updates', '实时推送')}</span>
          {realtimeError ? (
            <span className={styles.errorText}>{realtimeError}</span>
          ) : lastEventAt ? (
            <span>{l('Latest event', '最近事件')}: {new Date(lastEventAt).toLocaleString()}</span>
          ) : null}
        </div>
        <div className={styles.metricCard}>
          <div className={styles.metricLabel}>{l('Total Events', '累计事件')}</div>
          <div className={styles.metricValue}>{formatNumber(totalEvents)}</div>
        </div>
        <div className={styles.metricCard}>
          <div className={styles.metricLabel}>{l('Orders Blocked', '拦截下单')}</div>
          <div className={styles.metricValue}>{formatNumber(blockedOrders)}</div>
        </div>
        <div className={styles.metricCard}>
          <div className={styles.metricLabel}>{l('Position Reductions', '减仓执行')}</div>
          <div className={styles.metricValue}>{formatNumber(reducePosition)}</div>
        </div>
        <div className={styles.metricCard}>
          <div className={styles.metricLabel}>{l('Last Alert', '最后告警')}</div>
          <div className={styles.metricValue}>
            {lastEventAt ? new Date(lastEventAt).toLocaleString() : '—'}
          </div>
        </div>
      </div>
    </PanelCard>
  );
}

export default RiskMetricsPanel;
