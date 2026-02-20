import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchExitEngineMigrationStatus,
  fetchExitEngineSummary,
  fetchExitTemplates,
  type ExitTemplateRecord,
  type ExitEngineSummaryResponse
} from '@services/riskApi';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from '@services/websocketHub';
import styles from './ExitEngineCompactPanel.module.css';

interface ExitEngineCompactPanelProps {
  token: string | null;
  onOpenDetails: () => void;
}

const EMPTY_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

const EXIT_MODE_LABEL: Record<string, string> = {
  fixed_rr: '固定 RR',
  atr: 'ATR',
  trail_atr: '追踪 ATR',
  strategy_exit: '策略信号退出'
};

function modeLabel(value: string | null | undefined): string {
  const token = (value ?? '').trim();
  if (!token) {
    return '策略信号退出';
  }
  return EXIT_MODE_LABEL[token] ?? token;
}

function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '-';
  }
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatLocalHourMinute(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) {
    return '—';
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function ExitEngineCompactPanel({ token, onOpenDetails }: ExitEngineCompactPanelProps) {
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(EMPTY_SUMMARY);
  const [templates, setTemplates] = useState<ExitTemplateRecord[]>([]);
  const [migrationCompleted, setMigrationCompleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const aggregate = useMemo(() => {
    const base = summary.items.reduce(
      (acc, item) => {
        acc.signals += item.stats.strategy_signals_processed ?? 0;
        acc.updates += item.stats.exit_price_updates ?? 0;
        acc.triggered += item.stats.triggered_orders ?? 0;
        acc.intercepted += item.stats.intercepted_orders ?? 0;
        return acc;
      },
      { signals: 0, updates: 0, triggered: 0, intercepted: 0 }
    );
    const signalFallback = summary.intents.length;
    const triggerFallback = summary.orders.length;
    return {
      signals: Math.max(base.signals, signalFallback),
      updates: Math.max(base.updates, summary.logs.length),
      triggered: Math.max(base.triggered, triggerFallback),
      intercepted: Math.max(base.intercepted, summary.logs.filter((item) => item.event.includes('intercept')).length)
    };
  }, [summary]);

  const templateNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of templates) {
      map.set(item.id, item.name);
    }
    return map;
  }, [templates]);

  const items = useMemo(() => {
    return summary.items.slice(0, 4).map((item) => {
      const qty = Number(item.runtime.position_qty ?? 0);
      const direction = qty > 0 ? 1 : qty < 0 ? -1 : 1;
      const basePrice = Number(item.runtime.avg_cost ?? item.runtime.market_price ?? 0) || null;
      const slFromOffset =
        basePrice !== null && item.settings.stop_loss_offset != null
          ? basePrice - direction * Number(item.settings.stop_loss_offset)
          : null;
      const tpFromOffset =
        basePrice !== null && item.settings.take_profit_offset != null
          ? basePrice + direction * Number(item.settings.take_profit_offset)
          : null;
      return {
        symbol: item.symbol,
        templateName: templateNameMap.get(item.settings.template_id ?? '') ?? '未绑定模板',
        exitMode: modeLabel(item.settings.exit_mode ?? item.settings.rule_type ?? 'strategy_exit'),
        sl: item.settings.stop_loss_price ?? slFromOffset,
        tp: item.settings.take_profit_price ?? tpFromOffset
      };
    });
  }, [summary.items, templateNameMap]);

  const refresh = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [summaryPayload, migration, templateItems] = await Promise.all([
        fetchExitEngineSummary(token, { limit: 80 }),
        fetchExitEngineMigrationStatus(token),
        fetchExitTemplates(token)
      ]);
      setSummary(summaryPayload);
      setMigrationCompleted(Boolean(migration.completed));
      setTemplates(templateItems);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 Exit Engine 状态失败');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let handle: WebSocketSubscription | null = null;
    handle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => token,
      onOpen: () => {
        setWsConnected(true);
        handle?.send({ action: 'subscribe', topics: ['risk.exit.summary'] });
      },
      onMessage: (raw) => {
        try {
          const envelope = JSON.parse(raw) as { type?: string; event?: string; payload?: unknown };
          if (envelope.type === 'event' && envelope.event === 'risk.exit.summary' && envelope.payload) {
            setSummary(envelope.payload as ExitEngineSummaryResponse);
          }
        } catch (_error) {
          return;
        }
      },
      onClose: (event) => {
        setWsConnected(false);
        if (isAuthenticationFailureCloseEvent(event)) {
          return;
        }
      },
      onError: () => {
        setWsConnected(false);
      }
    });

    return () => {
      handle?.dispose();
    };
  }, [token]);

  return (
    <section className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.title}>Exit Engine 简报</div>
        <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={() => void refresh()} disabled={loading || !token}>
            {loading ? '刷新中' : '刷新'}
          </button>
          <button type="button" className={styles.button} onClick={onOpenDetails}>
            详情
          </button>
        </div>
      </div>
      <div className={styles.stats}>
        <div className={styles.stat}>
          <span>资产</span>
          <span className={styles.value}>{summary.items.length}</span>
        </div>
        <div className={styles.stat}>
          <span>策略信号</span>
          <span className={styles.value}>{aggregate.signals}</span>
        </div>
        <div className={styles.stat}>
          <span>退出更新</span>
          <span className={styles.value}>{aggregate.updates}</span>
        </div>
        <div className={styles.stat}>
          <span>触发/拦截</span>
          <span className={styles.value}>
            {aggregate.triggered}/{aggregate.intercepted}
          </span>
        </div>
      </div>
      <div className={styles.meta}>
        推送：{wsConnected ? 'WebSocket 在线' : 'WebSocket 离线'} · 迁移：{migrationCompleted ? '已完成' : '未完成'} · 更新时间：{formatLocalHourMinute(summary.timestamp)}
      </div>
      {items.length ? (
        <div className={styles.cards}>
          {items.map((item) => (
            <div key={item.symbol} className={styles.assetCard}>
              <div className={styles.assetHeader}>
                <span className={styles.symbol}>{item.symbol}</span>
                <div className={styles.badges}>
                  <span className={styles.mode}>{item.templateName}</span>
                  <span className={styles.mode}>{item.exitMode}</span>
                </div>
              </div>
              <div className={styles.assetBody}>
                <span>SL: {formatPrice(item.sl)}</span>
                <span>TP: {formatPrice(item.tp)}</span>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {error ? <div className={styles.error}>{error}</div> : null}
    </section>
  );
}

export default ExitEngineCompactPanel;
