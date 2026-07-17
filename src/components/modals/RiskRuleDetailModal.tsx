import { useEffect, useMemo, useState } from 'react';
import { formatWithTimezone, normalizeTimestampToUtc } from '@utils/timezone';
import Modal from './Modal';
import styles from './RiskRuleDetailModal.module.css';
import type { OrderItem, RiskRuleItem } from '@features/dashboard/types';
import type { RiskEventItem } from '@features/risk/types';
import { useAppSelector } from '@store/hooks';
import { listOrders, OrdersApiError } from '@services/ordersApi';
import {
  fetchRiskRuleEvents,
  mapRiskEvents,
  RiskApiError
} from '@services/riskApi';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface RiskRuleDetailModalProps {
  open: boolean;
  rule: RiskRuleItem | null;
  onClose: () => void;
}

const formatNumber = (value?: number | null, digits = 2): string => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '—';
  }
  return value.toFixed(digits);
};

const formatSide = (side: OrderItem['side']): string => {
  return side === 'sell' ? l('Sell', '卖出') : l('Buy', '买入');
};

const STATUS_LABELS: Record<OrderItem['status'], string> = {
  working: l('Working', '进行中'),
  filled: l('Filled', '已成交'),
  cancelled: l('Cancelled', '已撤销'),
  rejected: l('Rejected', '已拒绝'),
  pending: l('Pending', '待提交'),
  inactive: l('Inactive', '已失效')
};

const formatStatus = (status: OrderItem['status']): string => {
  return STATUS_LABELS[status] ?? status;
};

const formatQuantity = (value: number): string => {
  if (!Number.isFinite(value)) {
    return '—';
  }
  const digits = Math.abs(value) < 1 ? 2 : 0;
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: Math.max(digits, 2)
  });
};

const formatDateTime = (value: string | undefined): string => {
  if (!value) {
    return '—';
  }
  const normalized = normalizeTimestampToUtc(value) ?? value;
  const formatted = formatWithTimezone(
    normalized,
    {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    },
    'zh-CN',
    'Asia/Shanghai'
  );
  return formatted ?? '—';
};

const resolveEventQuantity = (event: RiskEventItem): number | null => {
  for (const action of event.actions) {
    if (typeof action.quantity === 'number') {
      return action.quantity;
    }
  }
  const metrics = event.metrics;
  if (metrics) {
    const quantityMetric = metrics['quantity'] ?? metrics['size'];
    if (typeof quantityMetric === 'number') {
      return quantityMetric;
    }
    const positionMetric = metrics['position'];
    if (typeof positionMetric === 'number') {
      return Math.abs(positionMetric);
    }
  }
  return null;
};

const classifyClosure = (event: RiskEventItem): string => {
  const message = event.message.toLowerCase();
  if (message.includes('take-profit') || message.includes('take profit') || message.includes('止盈') || message.includes('获利')) {
    return l('Take Profit', '止盈');
  }
  if (
    message.includes('stop-loss') ||
    message.includes('stop loss') ||
    message.includes('止损') ||
    message.includes('亏损') ||
    message.includes('loss')
  ) {
    return l('Stop Loss', '止损');
  }
  const pnl = event.metrics?.['unrealized_pnl'];
  if (typeof pnl === 'number') {
    if (pnl > 0) {
      return l('Take Profit', '止盈');
    }
    if (pnl < 0) {
      return l('Stop Loss', '止损');
    }
  }
  return l('Close Position', '平仓');
};

const formatMetricValue = (value: number | string | null | undefined): string => {
  if (typeof value === 'number') {
    const digits = Math.abs(value) < 1 ? 3 : 2;
    return value.toLocaleString('en-US', {
      minimumFractionDigits: value % 1 === 0 ? 0 : Math.min(digits, 4),
      maximumFractionDigits: Math.max(digits, 2)
    });
  }
  if (typeof value === 'string') {
    return value;
  }
  return '—';
};

const formatEventMetrics = (
  metrics?: Record<string, number | string | null> | null
): string => {
  if (!metrics) {
    return '—';
  }
  const entries = Object.entries(metrics).filter(([, value]) => value != null && value !== '');
  if (entries.length === 0) {
    return '—';
  }
  return entries
    .map(([key, value]) => `${key}: ${formatMetricValue(value)}`)
    .join(' · ');
};

function RiskRuleDetailModal({ open, rule, onClose }: RiskRuleDetailModalProps) {
  useTranslation();
  const token = useAppSelector((state) => state.auth.token);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [events, setEvents] = useState<RiskEventItem[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!open || !rule) {
      setOrders([]);
      setOrdersError(null);
      setOrdersLoading(false);
      return () => {
        cancelled = true;
      };
    }
    if (!token) {
      setOrders([]);
      setOrdersError(l('Unable to load associated orders: authentication is missing', '无法获取关联订单：缺少认证信息'));
      setOrdersLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setOrdersLoading(true);
    setOrdersError(null);
    void listOrders(token, { ruleId: rule.id, pageSize: 20, source: 'risk' })
      .then((result) => {
        if (cancelled) {
          return;
        }
        setOrders(result.items);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        if (error instanceof OrdersApiError) {
          setOrdersError(error.message);
        } else {
          setOrdersError(l('Failed to load associated orders', '加载关联订单失败'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setOrdersLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, rule, token]);

  useEffect(() => {
    let cancelled = false;
    if (!open || !rule) {
      setEvents([]);
      setEventsError(null);
      setEventsLoading(false);
      return () => {
        cancelled = true;
      };
    }
    if (!token) {
      setEvents([]);
      setEventsError(l('Unable to load trigger history: authentication is missing', '无法获取触发记录：缺少认证信息'));
      setEventsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setEventsLoading(true);
    setEventsError(null);
    void fetchRiskRuleEvents(token, rule.id, { limit: 20, action: 'close_position' })
      .then((payload) => {
        if (cancelled) {
          return;
        }
        setEvents(mapRiskEvents(payload.items).slice(0, 20));
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        if (error instanceof RiskApiError) {
          setEventsError(error.message);
        } else {
          setEventsError(l('Failed to load trigger history', '加载触发记录失败'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEventsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, rule, token]);

  const closureBadge = useMemo(() => {
    if (!rule) {
      return null;
    }
    const count = rule.metrics?.actions?.close_position ?? 0;
    return (
      <span className={styles.badge} title={l('Recent forced close count', '近期期内强制平仓次数')}>
        {l('Closes', '平仓')} {count}
      </span>
    );
  }, [rule]);

  const parseExitConfig = (notes?: string | null): Record<string, unknown> | null => {
    if (!notes) {
      return null;
    }
    const text = notes.trim();
    if (!text.startsWith('exit_config:')) {
      return null;
    }
    const payload = text.slice('exit_config:'.length).trim();
    if (!payload) {
      return null;
    }
    try {
      const parsed = JSON.parse(payload);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  const formatExitModeLabel = (mode?: string | null): string => {
    const key = (mode ?? '').trim().toLowerCase();
    if (key === 'atr') {
      return 'ATR';
    }
    if (key === 'trail_atr') {
      return l('Trailing ATR', '追踪 ATR');
    }
    if (key === 'fixed_rr') {
      return l('Fixed RR', '固定 RR');
    }
    return l('Strategy Exit', '策略退出');
  };

  const formatEventSize = (event: RiskEventItem): string => {
    const quantity = resolveEventQuantity(event);
    if (quantity == null) {
      return '—';
    }
    return formatQuantity(quantity);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={rule ? l(`Risk Rule Details · ${rule.symbol ?? 'Global'}`, `风险规则详情 · ${rule.symbol ?? '全局'}`) : l('Risk Rule Details', '风险规则详情')}
      subtitle={l('Review risk-rule thresholds, position limits, and recent triggers', '核查风控规则的阈值、仓位限制与最近触发情况')}
      size="md"
      headerActions={closureBadge}
    >
      {rule ? (
        <>
          <div className={styles.grid}>
            <div className={styles.card}>
              <span className={styles.label}>{l('Status', '状态')}</span>
              <span className={styles.value}>{rule.enabled ? l('Enabled', '启用') : l('Disabled', '停用')}</span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Type', '类型')}</span>
              <span className={styles.value}>
                {(() => {
                  const exitConfig = parseExitConfig(rule.notes);
                  if (exitConfig && rule.symbol) {
                    return formatExitModeLabel((exitConfig.exit_mode as string | undefined) ?? null);
                  }
                  if (rule.type === 'atr_trailing') {
                    return l('ATR Trailing', 'ATR 跟踪');
                  }
                  return rule.type === 'trailing' ? l('Trailing', '跟踪') : l('Fixed', '固定');
                })()}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Stop-loss Offset', '止损偏移')}</span>
              <span className={styles.value}>{formatNumber(rule.stopLossOffset)}</span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Take-profit Offset', '止盈偏移')}</span>
              <span className={styles.value}>{formatNumber(rule.takeProfitOffset)}</span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Trailing Distance', '跟踪距离')}</span>
              <span className={styles.value}>
                {rule.type === 'trailing' || rule.type === 'atr_trailing'
                  ? formatNumber(rule.trailingDistance)
                  : '—'}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Trailing Percentage', '跟踪百分比')}</span>
              <span className={styles.value}>
                {rule.type === 'trailing' || rule.type === 'atr_trailing'
                  ? formatNumber(rule.trailingPercent, 3)
                  : '—'}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('ATR Multiple', 'ATR 倍数')}</span>
              <span className={styles.value}>
                {rule.type === 'atr_trailing' ? formatNumber(rule.atrMultiplier) : '—'}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Position Limits', '仓位限制')}</span>
              <span className={styles.value}>
                {rule.positionLimit
                  ? [
                      rule.positionLimit.maxNet != null ? l(`Net ${rule.positionLimit.maxNet}`, `净 ${rule.positionLimit.maxNet}`) : null,
                      rule.positionLimit.maxLong != null ? l(`Long ${rule.positionLimit.maxLong}`, `多 ${rule.positionLimit.maxLong}`) : null,
                      rule.positionLimit.maxShort != null ? l(`Short ${rule.positionLimit.maxShort}`, `空 ${rule.positionLimit.maxShort}`) : null
                    ]
                      .filter(Boolean)
                      .join(' / ') || '—'
                  : '—'}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Latest Event', '最新事件')}</span>
              <span className={styles.value}>
                {rule.metrics?.lastEventAt ? formatDateTime(rule.metrics.lastEventAt) : '—'}
              </span>
            </div>
            <div className={styles.card}>
              <span className={styles.label}>{l('Event Count', '事件计数')}</span>
              <span className={styles.value}>{rule.metrics?.events ?? 0}</span>
            </div>
          </div>
          {rule.notes ? <div className={styles.notes}>{rule.notes}</div> : null}
          <section className={styles.eventsSection}>
            <div className={styles.eventsHeader}>
              <h4 className={styles.eventsTitle}>{l('Trigger History', '触发记录')}</h4>
              {eventsLoading ? <span className={styles.eventsStatus}>{l('Loading…', '加载中…')}</span> : null}
            </div>
            {eventsError ? <div className={styles.error}>{eventsError}</div> : null}
            {!eventsLoading && !eventsError && events.length === 0 ? (
              <div className={styles.eventsEmpty}>{l('No recent forced-close events', '近期未触发平仓事件')}</div>
            ) : null}
            {!eventsError && events.length > 0 ? (
              <div className={styles.eventsTableWrapper}>
                <table className={styles.eventsTable}>
                  <thead>
                    <tr>
                      <th>{l('Time', '时间')}</th>
                      <th>{l('Action', '动作')}</th>
                      <th>{l('Quantity', '数量')}</th>
                      <th>{l('Metric', '指标')}</th>
                      <th>{l('Message', '消息')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((event) => (
                      <tr key={event.id}>
                        <td>{formatDateTime(event.createdAt)}</td>
                        <td>
                          <span className={styles.eventAction}>{classifyClosure(event)}</span>
                        </td>
                        <td>{formatEventSize(event)}</td>
                        <td>{formatEventMetrics(event.metrics)}</td>
                        <td className={styles.eventMessage}>{event.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
          <section className={styles.ordersSection}>
            <div className={styles.ordersHeader}>
              <h4 className={styles.ordersTitle}>{l('Associated Orders', '关联订单')}</h4>
              {ordersLoading ? <span className={styles.ordersStatus}>{l('Loading…', '加载中…')}</span> : null}
            </div>
            {ordersError ? <div className={styles.error}>{ordersError}</div> : null}
            {!ordersLoading && !ordersError && orders.length === 0 ? (
              <div className={styles.ordersEmpty}>{l('No associated order records', '暂无关联订单记录')}</div>
            ) : null}
            {!ordersError && orders.length > 0 ? (
              <div className={styles.ordersTableWrapper}>
                <table className={styles.ordersTable}>
                  <thead>
                    <tr>
                      <th>{l('Order ID', '订单号')}</th>
                      <th>{l('Side', '方向')}</th>
                      <th>{l('Quantity', '数量')}</th>
                      <th>{l('Price', '价格')}</th>
                      <th>{l('Status', '状态')}</th>
                      <th>{l('Updated At', '更新时间')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((order) => (
                      <tr key={`${order.id}-${order.updatedAt}`}>
                        <td>{order.id}</td>
                        <td>{formatSide(order.side)}</td>
                        <td>{formatQuantity(order.quantity)}</td>
                        <td>{formatNumber(order.price ?? null)}</td>
                        <td>{formatStatus(order.status)}</td>
                        <td>{formatDateTime(order.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </Modal>
  );
}

export default RiskRuleDetailModal;
