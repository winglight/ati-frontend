import {wt, useWorkbenchLocale} from '@i18n/workbench';
import PanelCard from './PanelCard';
import { useTranslation } from '@i18n';
import { useEffect, useMemo, useState } from 'react';
import type { OrderPanelFilters } from '@store/thunks/orders';
import styles from './OrdersPanel.module.css';
import OrderSummaryCard from '@components/OrderSummaryCard';
import type { OrderItem } from '../types';

interface OrdersPanelProps {
  compact?: boolean;
  orders: OrderItem[];
  onSelectSymbol: (symbol: string) => void;
  onViewDetail: (order: OrderItem) => void;
  onCancel?: (order: OrderItem) => void;
  onRefresh?: () => void;
  onSync?: () => void;
  syncInProgress?: boolean;
  onCreateOrder: () => void;
  onFilterChange?: (filters: OrderPanelFilters) => void;
}

type ScopeFilter = 'active' | 'pnl' | 'all';

const STRATEGY_TAG_MAX_LENGTH = 10;

const formatStrategyTag = (label: string): { displayLabel: string; fullLabel?: string } => {
  const characters = Array.from(label);
  if (characters.length <= STRATEGY_TAG_MAX_LENGTH) {
    return { displayLabel: label };
  }
  return {
    displayLabel: `${characters.slice(0, STRATEGY_TAG_MAX_LENGTH).join('')}...`,
    fullLabel: label
  };
};

const normalizeStrategyValue = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const compareStrategyCandidate = (left: { priority: number; label: string }, right: { priority: number; label: string }) => {
  if (left.priority !== right.priority) {
    return left.priority - right.priority;
  }
  if (left.label.length !== right.label.length) {
    return left.label.length - right.label.length;
  }
  return left.label.localeCompare(right.label, undefined, { sensitivity: 'base' });
};

function OrdersPanel({
  compact = false,
  orders,
  onSelectSymbol,
  onViewDetail,
  onCancel,
  onRefresh,
  onSync,
  syncInProgress,
  onCreateOrder,
  onFilterChange
}: OrdersPanelProps) {
  useWorkbenchLocale();
  const { t } = useTranslation();
  const [selectedSymbol, setSelectedSymbol] = useState<string>('__ALL__');
  const [selectedStrategy, setSelectedStrategy] = useState<string>('__ALL__');
  const [scope, setScope] = useState<ScopeFilter>('active');
  const [optionOrders, setOptionOrders] = useState(() => orders.map(({ symbol, strategy, strategyName }) => ({ symbol, strategy, strategyName })));
  useEffect(() => {
    // Preserve the tag catalog when a filtered page contains only one symbol.
    setOptionOrders((previous) => {
      const options = new Map(previous.map((item) => [JSON.stringify(item), item]));
      for (const { symbol, strategy, strategyName } of orders) {
        const item = { symbol, strategy, strategyName };
        options.set(JSON.stringify(item), item);
      }
      return options.size === previous.length ? previous : [...options.values()];
    });
  }, [orders]);
  useEffect(() => {
    onFilterChange?.({ scope, symbol: selectedSymbol === '__ALL__' ? '' : selectedSymbol,
      strategy: selectedStrategy === '__ALL__' ? '' : selectedStrategy });
  }, [onFilterChange, scope, selectedSymbol, selectedStrategy]);
  const scopeOptions: Array<{ key: ScopeFilter; label: string }> = [
    { key: 'active', label: t('dashboard.orders.filter_active') },
    { key: 'pnl', label: t('dashboard.orders.filter_pnl') },
    { key: 'all', label: t('dashboard.orders.filter_all') }
  ];
  const actionOptions = useMemo(
    () =>
      [
        { value: 'create', label: t('dashboard.orders.actions.place_order'), onClick: onCreateOrder },
        onSync
          ? {
              value: 'sync',
              label: syncInProgress ? t('dashboard.orders.actions.syncing') : t('dashboard.orders.actions.sync'),
              onClick: syncInProgress ? undefined : onSync,
              disabled: Boolean(syncInProgress)
            }
          : null,
        onRefresh ? { value: 'refresh', label: t('dashboard.orders.actions.refresh'), onClick: onRefresh } : null
      ].filter(Boolean) as Array<{ value: string; label: string; onClick?: () => void; disabled?: boolean }>,
    [onCreateOrder, onRefresh, onSync, syncInProgress, t]
  );


  const symbols = useMemo(() => {
    const uniq = Array.from(new Set(optionOrders.map((o) => o.symbol)));
    return uniq.sort((a, b) => a.localeCompare(b));
  }, [optionOrders]);

  const strategyOptions = useMemo(() => {
    const map = new Map<string, Array<{ priority: number; label: string }>>();
    for (const o of optionOrders) {
      const strategy = normalizeStrategyValue(o.strategy);
      const strategyName = normalizeStrategyValue(o.strategyName);
      const id = strategy ?? strategyName;
      if (!id) continue;
      const candidates = map.get(id) ?? [];
      if (strategyName) {
        candidates.push({ priority: 0, label: strategyName });
      }
      if (strategy) {
        candidates.push({ priority: 1, label: strategy });
      }
      map.set(id, candidates);
    }
    return Array.from(map.entries())
      .map(([id, candidates]) => ({
        id,
        label: candidates.slice().sort(compareStrategyCandidate)[0]?.label ?? id
      }))
      .sort(
        (a, b) =>
          a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) ||
          a.id.localeCompare(b.id, undefined, { sensitivity: 'base' })
      );
  }, [optionOrders]);

  const visibleOrders = useMemo(() => {
    const parseOrderTime = (o: OrderItem): number => {
      const candidates = [o.executedAt ?? null, o.createdAt ?? null];
      for (const ts of candidates) {
        if (!ts) continue;
        const t = Date.parse(ts);
        if (!Number.isNaN(t)) {
          return t;
        }
      }
      return 0;
    };

    return orders.slice().sort((a, b) => parseOrderTime(b) - parseOrderTime(a));
  }, [orders]);

  const pnlScopeTotalText = useMemo(() => {
    const total = visibleOrders.reduce((sum, order) => {
      if (order.pnl === null || order.pnl === undefined || !Number.isFinite(order.pnl)) {
        return sum;
      }
      return sum + order.pnl;
    }, 0);
    const sign = total > 0 ? '+' : '';
    return `${sign}${total.toFixed(2)}`;
  }, [visibleOrders]);

  const handleSelectTag = (symbol: string | '__ALL__') => {
    setSelectedSymbol(symbol);
    if (symbol !== '__ALL__') {
      onSelectSymbol(symbol);
    }
  };

  const handleSelectStrategyTag = (strategy: string | '__ALL__') => {
    setSelectedStrategy(strategy);
  };

  return (
    <PanelCard
      title={t('dashboard.orders.title')}
      subtitle={<span className={styles.count}>{visibleOrders.length}</span>}
      className={`${styles.card} ${compact ? styles.compactPanel : ''}`}
      headerMeta={
        <div className={styles.headerControls}>
          <div className={styles.filterGroup}>
            <div className={styles.tagGroup}>
              {scopeOptions.map((item) => (
                <div key={item.key} className={styles.scopeTagWrap}>
                  <button
                    type="button"
                    className={`${styles.tag} ${scope === item.key ? styles.tagSelected : ''}`}
                    onClick={() => setScope(item.key)}
                  >
                    {item.label}
                  </button>
                  {item.key === 'pnl' && scope === 'pnl' ? (
                    <span className={styles.scopeTagValue}>{pnlScopeTotalText}</span>
                  ) : null}
                </div>
              ))}
            </div>
            <div className={styles.tagGroup}>
              <button
                type="button"
                className={`${styles.tag} ${selectedSymbol === '__ALL__' ? styles.tagSelected : ''}`}
                onClick={() => handleSelectTag('__ALL__')}
              >
                {t('dashboard.orders.filter_all')}
              </button>
              {symbols.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  className={`${styles.tag} ${selectedSymbol === sym ? styles.tagSelected : ''}`}
                  onClick={() => handleSelectTag(sym)}
                >
                  {sym}
                </button>
              ))}
            </div>
            <div className={styles.tagGroup}>
              <button
                type="button"
                className={`${styles.tag} ${selectedStrategy === '__ALL__' ? styles.tagSelected : ''}`}
                onClick={() => handleSelectStrategyTag('__ALL__')}
              >
                {t('dashboard.orders.filter_all')}
              </button>
              {strategyOptions.map((opt) => {
                const { displayLabel, fullLabel } = formatStrategyTag(opt.label);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`${styles.tag} ${selectedStrategy === opt.id ? styles.tagSelected : ''}`}
                    onClick={() => handleSelectStrategyTag(opt.id)}
                    title={fullLabel}
                  >
                    {displayLabel}
                  </button>
                );
              })}
            </div>
          </div>
          <div className={styles.actionGroup}>
            {actionOptions.map((action) => (
              <button
                key={action.value}
                type="button"
                className={styles.actionButton}
                onClick={action.onClick}
                disabled={action.disabled}
              >
                {action.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {visibleOrders.length === 0 ? (
        <div className={styles.empty}>{t('dashboard.orders.empty')}</div>
      ) : (
        <div className={styles.scrollArea}>
          {compact ? <table className={styles.table}><thead><tr><th>{wt("品种 / 方向")}</th><th>{wt("状态")}</th><th>{wt("成交 / 委托")}</th><th>{wt("价格")}</th><th>{wt("操作")}</th></tr></thead><tbody>
            {visibleOrders.map((order) => <tr key={order.id}><td><button type="button" onClick={() => onSelectSymbol(order.symbol)}>{order.symbol}</button> <span>{order.side === 'buy' ? wt("买") : wt("卖")}</span></td><td>{t(`orders.status.${order.status}`)}</td><td>{order.filled} / {order.quantity}</td><td>{order.fillPrice ?? order.limitPrice ?? order.stopPrice ?? order.price ?? '—'}</td><td><button type="button" onClick={() => onViewDetail(order)}>{wt("详情")}</button>{onCancel && (order.status === 'working' || order.status === 'pending') ? <button type="button" onClick={() => onCancel(order)}>{wt("撤单")}</button> : null}</td></tr>)}
            </tbody></table> : <div className={styles.grid}>
            {visibleOrders.map((order) => (
              <OrderSummaryCard
                key={order.id}
                order={order}
                onSelectSymbol={onSelectSymbol}
                onViewDetail={onViewDetail}
                onCancel={onCancel}
              />
            ))}
          </div>}
        </div>
      )}
    </PanelCard>
  );
}

export default OrdersPanel;
