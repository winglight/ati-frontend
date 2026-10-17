import clsx from 'clsx';
import Modal from './Modal';
import styles from './OrderDetailModal.module.css';
import type { OrderItem } from '@features/dashboard/types';
import { resolveOrderSourceLabel, resolveOrderStrategyLabel } from '../../utils/orderLabels';
import { formatLocalDateTime } from '../../utils/dateTime';
import { useTranslation } from '@i18n';
import type { TFunction } from 'i18next';
import { instrumentDisplayLabel } from '@utils/instruments';

interface OrderDetailModalProps {
  open: boolean;
  order: OrderItem | null;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
}

interface DetailField {
  label: string;
  value: string;
  muted?: boolean;
  valueClass?: string;
}

const formatTimestamp = (value: string | null | undefined): string =>
  formatLocalDateTime(value);

const formatNumber = (value: number | null | undefined, fractionDigits = 2): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(fractionDigits);
};

const formatSignedNumber = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const formatted = Math.abs(value).toFixed(2);
  if (value > 0) {
    return `+${formatted}`;
  }
  if (value < 0) {
    return `-${formatted}`;
  }
  return '0.00';
};

const formatEstimatedSignedNumber = (
  value: number | null | undefined,
  estimated: boolean | null | undefined
): string => {
  const formatted = formatSignedNumber(value);
  if (!estimated || formatted === '—') {
    return formatted;
  }
  return `[${formatted}]`;
};

const formatDetailLabel = (key: string): string => {
  return key
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
};

const isTimestampKey = (key: string): boolean => /(time|date|timestamp)/i.test(key);

const formatDetailValue = (key: string, value: unknown, t: TFunction): string => {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value.toString() : '—';
  }
  if (typeof value === 'boolean') {
    return value ? t('common.boolean.yes') : t('common.boolean.no');
  }
  if (typeof value === 'string') {
    if (isTimestampKey(key)) {
      return formatTimestamp(value);
    }
    return value || '—';
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

const formatJsonBlock = (value: Record<string, unknown>): string => {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

const isLongDetailValue = (value: unknown, formattedValue: string): boolean =>
  typeof value === 'object' || formattedValue.length > 80 || formattedValue.includes('\n');

const formatExecutionKind = (value: OrderItem['executionKind'], t: TFunction): string => {
  if (value === 'exit') {
    return t('common.labels.exit', 'Exit');
  }
  if (value === 'intent') {
    return t('common.labels.intent', 'Intent');
  }
  return '—';
};

const valueToneClass = (value: number | null | undefined, stylesMap: typeof styles): string => {
  if (value === null || value === undefined || value === 0) {
    return stylesMap.valueMuted;
  }
  return value > 0 ? stylesMap.valuePositive : stylesMap.valueNegative;
};

function OrderDetailModal({ open, order, loading = false, error = null, onClose }: OrderDetailModalProps) {
  const { t, i18n } = useTranslation();
  const remaining =
    order && order.remaining !== undefined
      ? order.remaining
      : order
      ? Math.max(order.quantity - order.filled, 0)
      : 0;
  const sourceLabel = order ? resolveOrderSourceLabel(order) : '—';
  const strategyLabel = order ? resolveOrderStrategyLabel(order) : '—';

  const sideLabel = order
    ? order.side === 'buy'
      ? t('modals.order_entry.side.buy')
      : t('modals.order_entry.side.sell')
    : '—';
  const typeLabel = order
    ? order.type === 'market'
      ? t('modals.order_entry.type.market')
      : order.type === 'limit'
      ? t('modals.order_entry.type.limit')
      : t('modals.order_entry.type.stop')
    : '—';

  const primaryFields: DetailField[] = order
    ? [
        { label: t('modals.order_detail.summary.quantity'), value: String(order.quantity) },
        { label: t('modals.order_detail.summary.filled'), value: String(order.filled) },
        { label: t('modals.order_detail.summary.remaining'), value: String(remaining) },
        {
          label:
            order.type === 'stop'
              ? t('modals.order_detail.summary.stop_price')
              : order.type === 'limit'
              ? t('modals.order_detail.summary.limit_price')
              : t('modals.order_detail.summary.order_price'),
          value:
            order.limitPrice !== null && order.limitPrice !== undefined
              ? formatNumber(order.limitPrice, 4)
              : order.price !== undefined
              ? formatNumber(order.price, 4)
              : order.stopPrice !== null && order.stopPrice !== undefined
              ? formatNumber(order.stopPrice, 4)
              : t('modals.order_detail.market_label'),
          muted: order.limitPrice == null && order.price == null && order.stopPrice == null
        },
        {
          label: t('modals.order_detail.summary.fill_price'),
          value: formatNumber(order.fillPrice, 4),
          muted: order.fillPrice == null
        },
        {
          label: t(order.pnlSource === 'canonical_ledger' ? 'dashboard.orders.card.canonical_pnl_prefix' : 'modals.order_detail.summary.pnl'),
          value: formatEstimatedSignedNumber(order.pnl, order.pnlEstimated),
          valueClass: valueToneClass(order.pnl, styles)
        },
        {
          label: t('dashboard.orders.card.broker_pnl_evidence'),
          value: formatEstimatedSignedNumber(order.brokerReportedPnl, false),
          muted: order.brokerReportedPnl == null
        },
        {
          label: t('dashboard.orders.card.pnl_quality'),
          value: order.pnlSource === 'canonical_ledger'
            ? t(order.pnlQuality === 'AVAILABLE' ? 'dashboard.orders.card.pnl_available' : 'dashboard.orders.card.pnl_unavailable')
            : '—'
        },
        {
          label: t('modals.order_detail.summary.realized_unrealized'),
          value: `${formatEstimatedSignedNumber(order.realizedPnl, order.pnlEstimated)} / ${formatEstimatedSignedNumber(
            order.unrealizedPnl,
            order.pnlEstimated
          )}`,
          muted: order.realizedPnl == null && order.unrealizedPnl == null
        },
        {
          label: t(order.commissionSource === 'broker_reported' ? 'dashboard.orders.card.broker_commission_prefix' : 'modals.order_detail.summary.commission'),
          value: formatNumber(order.commission, 2),
          muted: order.commission == null
        }
      ]
    : [];

  const detailFields: DetailField[] = order
    ? [
        { label: t('modals.order_detail.summary.origin'), value: sourceLabel, muted: sourceLabel === '—' },
        {
          label: t('modals.order_detail.summary.strategy_rule'),
          value: strategyLabel,
          muted: strategyLabel === '—'
        },
        {
          label: t('modals.order_detail.summary.execution_kind'),
          value: formatExecutionKind(order.executionKind, t),
          muted: !order.executionKind
        },
        { label: t('modals.order_detail.summary.intent_id'), value: order.intentId ?? '—', muted: !order.intentId },
        { label: t('modals.order_detail.summary.exit_id'), value: order.exitId ?? '—', muted: !order.exitId },
        {
          label: t('modals.order_detail.summary.decision_trace'),
          value: order.decisionTraceId ?? '—',
          muted: !order.decisionTraceId
        },
        { label: t('modals.order_detail.summary.sim_run'), value: order.simRunId ?? '—', muted: !order.simRunId },
        { label: t('modals.order_detail.summary.exec_plan'), value: order.execPlanId ?? '—', muted: !order.execPlanId },
        {
          label: t('modals.order_detail.summary.exchange_security_type'),
          value: `${order.exchange ?? '—'} / ${order.secType ?? '—'}`,
          muted: !(order.exchange || order.secType)
        },
        { label: t('modals.order_detail.summary.account'), value: order.account ?? '—', muted: !order.account },
        { label: t('modals.order_detail.summary.adapter_id'), value: order.adapterId || '—', muted: !order.adapterId },
        { label: t('modals.order_detail.summary.adapter_order_id'), value: order.adapterOrderId ?? '—', muted: !order.adapterOrderId },
        { label: t('modals.order_detail.summary.adapter_order_ref'), value: order.adapterOrderRef ?? '—', muted: !order.adapterOrderRef },
        { label: t('modals.order_detail.summary.client_order_id'), value: order.clientOrderId ?? '—', muted: !order.clientOrderId },
        { label: t('modals.order_detail.summary.parent_order_id'), value: order.parentOrderId ?? '—', muted: !order.parentOrderId },
        { label: t('modals.order_detail.summary.created_at'), value: formatTimestamp(order.createdAt), muted: !order.createdAt },
        { label: t('modals.order_detail.summary.executed_at'), value: formatTimestamp(order.executedAt), muted: !order.executedAt },
        { label: t('modals.order_detail.summary.updated_at'), value: formatTimestamp(order.updatedAt), muted: !order.updatedAt }
      ]
    : [];

  const narrativeFields: DetailField[] = order
    ? [
        order.rejectionReason
          ? { label: t('modals.order_detail.summary.rejection_reason'), value: order.rejectionReason, valueClass: styles.rejectionValue }
          : null,
        order.notes
          ? { label: t('modals.order_detail.summary.notes'), value: order.notes }
          : null
      ].filter((field): field is DetailField => field !== null)
    : [];

  const rawEntries =
    order && order.raw
      ? Object.entries(order.raw)
          .filter(([key]) => key !== 'pricing_trace_json' && key !== 'pricingTraceJson')
          .sort(([a], [b]) => a.localeCompare(b))
      : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={order ? t('modals.order_detail.title_with_id', { id: order.id }) : t('modals.order_detail.title')}
      subtitle={t('modals.order_detail.subtitle')}
      size="md"
    >
      {loading ? (
        <div className={styles.container}>
          <div className={styles.emptyState}>{t('common.status.loading', '加载中...')}</div>
        </div>
      ) : error ? (
        <div className={styles.container}>
          <div className={styles.errorState}>{error}</div>
        </div>
      ) : order ? (
        <div className={styles.container}>
          <section className={styles.overview} aria-label={t('modals.order_detail.overview_title')}>
            <div className={styles.identityRow}>
              <div className={styles.identity}>
                <strong className={styles.symbol}>
                  {instrumentDisplayLabel(order.symbol ?? '—', order.secType, i18n.language)}
                </strong>
                <span className={styles.side} data-side={order.side}>{sideLabel}</span>
                <span className={styles.orderType}>{typeLabel}</span>
              </div>
              <span className={styles.status} data-status={order.status}>
                {t(`orders.status.${order.status}`)}
              </span>
            </div>

            <dl className={styles.primaryGrid}>
              {primaryFields.map(({ label, value, muted, valueClass }) => (
                <div key={label} className={styles.primaryField}>
                  <dt className={styles.label}>{label}</dt>
                  <dd className={clsx(styles.primaryValue, muted && styles.valueMuted, valueClass)}>{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          {narrativeFields.length ? (
            <section className={styles.narrativeSection} aria-label={t('modals.order_detail.important_title')}>
              {narrativeFields.map(({ label, value, valueClass }) => (
                <div key={label} className={styles.narrativeItem}>
                  <span className={styles.label}>{label}</span>
                  <p className={clsx(styles.narrativeValue, valueClass)}>{value}</p>
                </div>
              ))}
            </section>
          ) : null}

          {order.pricingTraceJson ? (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>{t('modals.order_detail.pricing_trace_title')}</h3>
              <pre className={styles.jsonBlock}>{formatJsonBlock(order.pricingTraceJson)}</pre>
            </section>
          ) : null}

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>{t('modals.order_detail.details_title')}</h3>
            <dl className={styles.detailList}>
              {detailFields.map(({ label, value, muted }) => (
                <div key={label} className={styles.detailItem}>
                  <dt className={styles.detailKey}>{label}</dt>
                  <dd className={clsx(styles.detailValue, muted && styles.valueMuted)}>{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          {rawEntries.length ? (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>{t('modals.order_detail.raw_section_title')}</h3>
              <dl className={styles.detailList}>
                {rawEntries.map(([key, value]) => {
                  const formattedValue = formatDetailValue(key, value, t);
                  return (
                    <div
                      key={key}
                      className={clsx(styles.detailItem, isLongDetailValue(value, formattedValue) && styles.detailItemWide)}
                    >
                      <dt className={styles.detailKey}>{formatDetailLabel(key)}</dt>
                      <dd className={styles.detailValue}>{formattedValue}</dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

export default OrderDetailModal;
