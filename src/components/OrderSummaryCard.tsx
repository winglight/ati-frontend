import clsx from 'clsx';
import type { OrderItem } from '@features/dashboard/types';
import { formatLocalDateTime } from '../utils/dateTime';
import { normalizeTimestampToUtc } from '../utils/timezone';
import { useTranslation } from '@i18n';
import { resolveOrderOriginLabel, resolveOrderActionStatus } from '../utils/orderLabels';
import styles from './OrderSummaryCard.module.css';
import { instrumentDisplayLabel } from '@utils/instruments';

interface OrderSummaryCardProps {
  order: OrderItem;
  onSelectSymbol?: (symbol: string) => void;
  onViewDetail?: (order: OrderItem) => void;
  onCancel?: (order: OrderItem) => void;
  cancelling?: boolean;
}

const statusClassMap: Record<OrderItem['status'], keyof typeof styles> = {
  working: 'statusWorking',
  pending: 'statusPending',
  filled: 'statusFilled',
  cancelled: 'statusCancelled',
  rejected: 'statusInactive',
  inactive: 'statusInactive'
};

const isCancellable = (order: OrderItem): boolean =>
  (order.status === 'working' || order.status === 'pending') &&
  !/pendingcancel|pendingcxl|cancelsubmitted/.test((order.rawStatus ?? '').replace(/[\s_-]/g, '').toLowerCase());

const formatNumber = (value: number | null | undefined, fractionDigits = 2): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(fractionDigits);
};

const formatCommission = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const magnitude = Math.abs(value);
  const fractionDigits = magnitude > 0 && magnitude < 0.01 ? 8 : 4;
  return value.toFixed(fractionDigits).replace(/\.?0+$/, '');
};

const formatSignedNumber = (value: number | null | undefined, fractionDigits = 2): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(fractionDigits)}`;
};

const formatEstimatedSignedNumber = (
  value: number | null | undefined,
  estimated: boolean | null | undefined,
  fractionDigits = 2
): string => {
  const formatted = formatSignedNumber(value, fractionDigits);
  if (!estimated || formatted === '—') {
    return formatted;
  }
  return `[${formatted}]`;
};

const formatShortDateTime = (value: string | null | undefined, locale?: string): string =>
  formatLocalDateTime(value, locale, true);

const ensureUtc = (value: string | null | undefined): string | null | undefined => {
  if (!value) return value;
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    return value;
  }
  return `${value}Z`;
};

const normalizeToIsoString = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const normalized = normalizeTimestampToUtc(value);
  if (normalized) return normalized;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const buildLineItems = (
  items: Array<{ key: string; text: string; className?: string } | null | undefined>
) =>
  items.filter((item): item is { key: string; text: string; className?: string } => Boolean(item));

function OrderSummaryCard({
  order,
  onSelectSymbol,
  onViewDetail,
  onCancel,
  cancelling
}: OrderSummaryCardProps) {
  const { t, i18n } = useTranslation();
  const statusClass = statusClassMap[order.status] ?? statusClassMap.working;
  const rawStatus = (order.rawStatus ?? '').replace(/[\s_-]/g, '').toLowerCase();
  const statusLabel = /pendingcancel|pendingcxl|cancelsubmitted/.test(rawStatus)
    ? t('dashboard.orders.card.status.cancel_pending')
    : rawStatus === 'presubmitted' && order.type === 'stop' && order.status === 'working'
      ? t('dashboard.orders.card.status.awaiting_trigger')
      : t(`dashboard.orders.card.status.${order.status}`);
  const cancellable = onCancel ? isCancellable(order) : false;

  const cardClass = clsx(styles.card, {
    [styles.cardFilledBuy]: order.status === 'filled' && order.side === 'buy',
    [styles.cardFilledSell]: order.status === 'filled' && order.side === 'sell',
    [styles.cardPending]: order.status === 'pending' || order.status === 'working',
    [styles.cardInactive]:
      order.status === 'cancelled' || order.status === 'rejected' || order.status === 'inactive'
  });

  const quantityValue = Math.abs(order.quantity ?? 0);
  const remainingValue = order.remaining !== undefined && order.remaining !== null
    ? order.remaining
    : Math.max(quantityValue - (order.filled ?? 0), 0);
  const symbolLabel = order.symbol || '—';
  const symbolDisplayLabel = instrumentDisplayLabel(symbolLabel, order.secType, i18n.language);
  const sideText = order.side === 'buy' ? t('dashboard.orders.card.side.buy') : t('dashboard.orders.card.side.sell');
  // A partially filled (or subsequently cancelled) order still owns executions.
  // fillPrice is mapped from the broker's average execution price by ordersApi.
  const hasExecutedQuantity = Number.isFinite(order.filled) && order.filled > 0;
  const hasExecution = order.status === 'filled' || hasExecutedQuantity;
  const executionQuantityDiagnostic = order.status === 'filled' && !hasExecutedQuantity
    ? (i18n.language.toLowerCase().startsWith('en')
      ? 'Filled status; executed quantity is missing or inconsistent.'
      : '订单已成交，但成交数量缺失或不一致。') : undefined;
  const executionPrice = hasExecution && typeof order.fillPrice === 'number' && Number.isFinite(order.fillPrice)
    ? order.fillPrice : null;
  const showExecutionPrice = hasExecution || order.status === 'filled' || order.type === 'market';
  const referencePrice = order.type === 'stop'
    ? order.stopPrice ?? order.price ?? order.limitPrice
    : order.limitPrice ?? order.price ?? order.stopPrice;
  const entryPrice = showExecutionPrice ? executionPrice : referencePrice;
  const priceMarker = { market: 'MKT', limit: 'LMT', stop: 'STP' }[order.type];
  const typeSummary = `${priceMarker}@${formatNumber(entryPrice, 2)}`;
  const lineOne = buildLineItems([
    { key: 'summary', text: `${sideText} ${quantityValue} / ${order.filled} / ${remainingValue}` },
    typeSummary ? { key: 'type', text: typeSummary } : null
  ]);

  // PnL & Commission row
  const pnlText = `${t('dashboard.orders.card.pnl_prefix')}${formatEstimatedSignedNumber(
    order.pnl,
    order.pnlEstimated
  )}`;
  const pnlClassName =
    order.pnl === null || order.pnl === undefined || !Number.isFinite(order.pnl as number)
      ? styles.textMuted
      : order.pnl > 0
      ? styles.textPositive
      : order.pnl < 0
      ? styles.textNegative
      : styles.textMuted;

  const commissionText = `${t('dashboard.orders.card.commission_prefix')}${formatCommission(order.commission)}`;

  const lineStats = buildLineItems([
    { key: 'pnl', text: pnlText, className: pnlClassName },
    { key: 'commission', text: commissionText }
  ]);

  const originLabel = resolveOrderOriginLabel(order);
  const isFilled = order.status === 'filled';
  const rawTimestamp = isFilled
    ? (order.executedAt ?? order.createdAt ?? null)
    : (order.createdAt ?? null);
  const displayTimestamp = ensureUtc(rawTimestamp);
  const timeLabel = t('dashboard.orders.card.time_label');

  const relativeLabel = (() => {
    const ts = displayTimestamp ?? null;
    if (!ts) return '—';
    const normalizedIso = normalizeToIsoString(ts);
    if (!normalizedIso) return '—';
    const dt = new Date(normalizedIso);
    const now = new Date();
    const sameDay = now.getFullYear() === dt.getFullYear() && now.getMonth() === dt.getMonth() && now.getDate() === dt.getDate();
    const isEn = i18n.language === 'en';
    
    if (!sameDay) {
      if (isEn) {
        const diffMs = now.getTime() - dt.getTime();
        const diffDays = Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
        return `${diffDays} D`;
      }
      return '1天前';
    }
    
    const diffSec = Math.max(0, Math.floor((now.getTime() - dt.getTime()) / 1000));
    if (diffSec < 60) return isEn ? `${diffSec} s` : `${diffSec}秒前`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return isEn ? `${diffMin} m` : `${diffMin}分钟前`;
    const diffHour = Math.floor(diffMin / 60);
    return isEn ? `${diffHour} h` : `${diffHour}小时前`;
  })();

  const timeIntensityClass = (() => {
    const ts = displayTimestamp ?? null;
    if (!ts) return styles.timeVeryLight;
    const normalizedIso = normalizeToIsoString(ts);
    if (!normalizedIso) return styles.timeVeryLight;
    const dt = new Date(normalizedIso);
    const now = new Date();
    const sameDay = now.getFullYear() === dt.getFullYear() && now.getMonth() === dt.getMonth() && now.getDate() === dt.getDate();
    if (!sameDay) return styles.timeVeryLight;
    const diffSec = Math.max(0, Math.floor((now.getTime() - dt.getTime()) / 1000));
    if (diffSec < 60) return styles.timeDeep;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 15) return styles.timeMedium;
    if (diffMin < 60) return styles.timeLight;
    return styles.timeVeryLight;
  })();

  const actionStatusText = resolveOrderActionStatus(order);

  const orderIdLabel = order.id.trim() || '—';

  const handleCardClick = () => {
    if (onViewDetail) {
      onViewDetail(order);
    }
  };

  return (
    <div
      className={clsx(cardClass, onViewDetail && styles.cardInteractive)}
      role={onViewDetail ? 'button' : undefined}
      tabIndex={onViewDetail ? 0 : undefined}
      onClick={handleCardClick}
      onKeyDown={(event) => {
        if (!onViewDetail) {
          return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onViewDetail(order);
        }
      }}
    >
      <div className={styles.topRow}>
        <div className={styles.symbolGroup}>
          <button
            type="button"
            className={styles.symbolButton}
            onClick={(event) => {
              event.stopPropagation();
              onSelectSymbol?.(symbolLabel);
            }}
          >
            {symbolDisplayLabel}
          </button>
          <span className={clsx(styles.statusChip, styles[statusClass])}>{statusLabel}</span>
        </div>
        <div className={styles.actionGroup}>
          <span className={clsx(styles.bottomRight, timeIntensityClass)}>{relativeLabel}</span>
          {isFilled ? (
            <span className={styles.dateTag} title={t('dashboard.orders.card.order_id_title', { id: orderIdLabel })}>
              {orderIdLabel}
            </span>
          ) : onCancel ? (
            <button
              type="button"
              className={styles.actionButton}
              onClick={(event) => {
                event.stopPropagation();
                onCancel(order);
              }}
              disabled={!cancellable || Boolean(cancelling)}
            >
              {cancelling ? t('dashboard.orders.card.actions.cancelling') : t('dashboard.orders.card.actions.cancel')}
            </button>
          ) : null}
        </div>
      </div>

      {lineOne.length ? (
        <div className={styles.line}>
          {lineOne.map(({ key, text, className }) => (
            <span key={key} className={clsx(styles.item, className)} title={key === 'type' ? executionQuantityDiagnostic : undefined}>
              {text}
            </span>
          ))}
        </div>
      ) : null}


      {lineStats.length ? (
        <div className={styles.line}>
          {lineStats.map(({ key, text, className }) => (
            <span key={key} className={clsx(styles.item, className)}>
              {text}
            </span>
          ))}
        </div>
      ) : null}

      <div className={styles.line}>
        <span className={clsx(styles.item, styles.metaItem)}>
          {`${timeLabel} ${formatShortDateTime(displayTimestamp, i18n.language)}`}
        </span>
      </div>

      <div className={styles.bottomRow}>
        <span className={clsx(styles.bottomLeft)} title={originLabel?.startsWith(`${t('dashboard.orders.card.origin.strategy_prefix')}-`) ? originLabel.slice(t('dashboard.orders.card.origin.strategy_prefix').length + 1) : originLabel ?? undefined}>
          {(() => {
            const sp = t('dashboard.orders.card.origin.strategy_prefix');
            const ol = originLabel ?? null;
            if (!ol) return '—';
            const prefix = `${sp}-`;
            if (ol.startsWith(prefix)) {
              const name = ol.slice(prefix.length);
              return <span className={styles.originNameEm}>{name}</span>;
            }
            return <span className={styles.originPurple}>{ol}</span>;
          })()}
        </span>
        <span className={clsx(styles.bottomRight, styles.actionStatus)}>
          {actionStatusText}
        </span>
      </div>
    </div>
  );
}

export default OrderSummaryCard;

