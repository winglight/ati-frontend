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

const formatExecutionKind = (value: OrderItem['executionKind'], t: TFunction): string => {
  if (value === 'exit') {
    return t('common.labels.exit', 'Exit');
  }
  if (value === 'intent') {
    return t('common.labels.intent', 'Intent');
  }
  return '—';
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

  const summaryCards = order
    ? [
        {
          label: t('modals.order_detail.summary.contract'),
          value: instrumentDisplayLabel(order.symbol ?? '—', order.secType, i18n.language)
        },
        {
          label: t('modals.order_detail.summary.side_type'),
          value: `${order.side === 'buy' ? t('modals.order_entry.side.buy') : t('modals.order_entry.side.sell')} · ${
            order.type === 'market'
              ? t('modals.order_entry.type.market')
              : order.type === 'limit'
              ? t('modals.order_entry.type.limit')
              : t('modals.order_entry.type.stop')
          }`
        },
        { label: t('modals.order_detail.summary.quantity_filled_remaining'), value: `${order.quantity} / ${order.filled} / ${remaining}` },
        {
          label: t('modals.order_detail.summary.limit_price'),
          value:
            order.limitPrice !== null && order.limitPrice !== undefined
              ? formatNumber(order.limitPrice, 4)
              : order.price !== undefined
              ? formatNumber(order.price, 4)
              : t('modals.order_detail.market_label'),
          muted: order.limitPrice == null && order.price == null
        },
        {
          label: t('modals.order_detail.summary.fill_price'),
          value: formatNumber(order.fillPrice, 4),
          muted: order.fillPrice == null
        },
        { label: t('modals.order_detail.summary.status'), value: order.status ? t(`orders.status.${order.status}`) : '—' },
        {
          label: t('modals.order_detail.summary.pnl'),
          value: formatEstimatedSignedNumber(order.pnl, order.pnlEstimated),
          valueClass:
            order.pnl === null || order.pnl === undefined
              ? styles.valueMuted
              : order.pnl > 0
              ? styles.valuePositive
              : order.pnl < 0
              ? styles.valueNegative
              : styles.valueMuted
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
          label: t('modals.order_detail.summary.commission'),
          value: formatNumber(order.commission, 2),
          muted: order.commission == null
        },
        {
          label: t('modals.order_detail.summary.rejection_reason'),
          value: order.rejectionReason ?? '—',
          muted: !order.rejectionReason
        },
        {
          label: t('modals.order_detail.summary.notes'),
          value: order.notes ?? '—',
          muted: !order.notes,
          valueClass: order.notes ? styles.valueMultiline : undefined
        },
        { label: t('modals.order_detail.summary.origin'), value: sourceLabel, muted: sourceLabel === '—' },
        {
          label: t('modals.order_detail.summary.strategy_rule'),
          value: strategyLabel,
          muted: strategyLabel === '—'
        },
        {
          label: 'Execution Kind',
          value: formatExecutionKind(order.executionKind, t),
          muted: !order.executionKind
        },
        { label: 'Intent ID', value: order.intentId ?? '—', muted: !order.intentId },
        { label: 'Exit ID', value: order.exitId ?? '—', muted: !order.exitId },
        {
          label: 'Decision Trace',
          value: order.decisionTraceId ?? '—',
          muted: !order.decisionTraceId
        },
        { label: 'Sim Run', value: order.simRunId ?? '—', muted: !order.simRunId },
        { label: 'Exec Plan', value: order.execPlanId ?? '—', muted: !order.execPlanId },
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
          <div className={styles.summaryGrid}>
            {summaryCards.map(({ label, value, muted, valueClass }) => (
              <div key={label} className={styles.summaryCard}>
                <span className={styles.label}>{label}</span>
                <span
                  className={clsx(
                    styles.value,
                    muted && styles.valueMuted,
                    valueClass && valueClass
                  )}
                >
                  {value}
                </span>
              </div>
            ))}
          </div>

          {order.pricingTraceJson ? (
            <>
              <h4 className={styles.sectionTitle}>{t('modals.order_detail.pricing_trace_title')}</h4>
              <pre className={styles.jsonBlock}>{formatJsonBlock(order.pricingTraceJson)}</pre>
            </>
          ) : null}

          {rawEntries.length ? (
            <>
              <h4 className={styles.sectionTitle}>{t('modals.order_detail.raw_section_title')}</h4>
              <dl className={styles.detailList}>
                {rawEntries.map(([key, value]) => (
                  <div key={key} className={styles.detailItem}>
                    <dt className={styles.detailKey}>{formatDetailLabel(key)}</dt>
                    <dd className={styles.detailValue}>{formatDetailValue(key, value, t)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

export default OrderDetailModal;
