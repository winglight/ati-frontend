import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchExitEngineSummary,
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
  onSelectSymbol?: (symbol: string) => void;
  onItemsChange?: (items: Array<{ symbol: string; sl: number | null; tp: number | null; atr: number | null }>) => void;
  hidden?: boolean;
}

const EMPTY_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

const STATUS_REFRESH_COOLDOWN_MS = 3000;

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

function hasSameSummarySignature(left: ExitEngineSummaryResponse, right: ExitEngineSummaryResponse): boolean {
  if (left === right) {
    return true;
  }
  if (left.timestamp !== right.timestamp || left.items.length !== right.items.length) {
    return false;
  }
  return left.items.every((item, index) => {
    const other = right.items[index];
    return Boolean(
      other &&
        item.symbol === other.symbol &&
        item.runtime.stop_loss_price === other.runtime.stop_loss_price &&
        item.runtime.take_profit_price === other.runtime.take_profit_price &&
        item.runtime.atr_value === other.runtime.atr_value &&
        item.runtime.daily_atr === other.runtime.daily_atr &&
        item.stats.strategy_signals_processed === other.stats.strategy_signals_processed &&
        item.stats.exit_price_updates === other.stats.exit_price_updates &&
        item.stats.triggered_orders === other.stats.triggered_orders &&
        item.stats.intercepted_orders === other.stats.intercepted_orders
    );
  });
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) {
      return null;
    }
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function ExitEngineCompactPanel({
  token,
  onOpenDetails,
  onSelectSymbol,
  onItemsChange,
  hidden = false
}: ExitEngineCompactPanelProps) {
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const refreshInFlightRef = useRef(false);
  const lastRefreshStartedAtRef = useRef(0);
  const delayedRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    return {
      signals: base.signals,
      updates: base.updates,
      triggered: base.triggered,
      intercepted: base.intercepted
    };
  }, [summary]);

  const items = useMemo(() => {
    const sourceItems = hidden ? summary.items : summary.items.slice(0, 4);
    return sourceItems.map((item) => {
      const activeRuleId = item.settings.active_rule_id ?? item.settings.rule_id ?? null;
      const rules = Array.isArray(item.settings.rules) ? item.settings.rules : [];
      const activeRule =
        rules.find((candidate) => candidate.rule_id === activeRuleId) ??
        rules.find((candidate) => candidate.enabled) ??
        null;
      const templateId = (activeRule?.template_id ?? item.settings.template_id ?? '').trim();
      const sl = toNumberOrNull(item.runtime.stop_loss_price);
      const tp = toNumberOrNull(item.runtime.take_profit_price);
      const atr = toNumberOrNull(item.runtime.atr_value ?? item.runtime.daily_atr);
      const symbol = item.symbol.trim().toUpperCase();
      const localSymbol =
        typeof item.runtime.local_symbol === 'string'
          ? item.runtime.local_symbol.trim().toUpperCase()
          : '';
      const contractId = toNumberOrNull(item.runtime.contract_id);
      const aliases = Array.from(
        new Set(
          [
            symbol,
            localSymbol,
            contractId != null ? `CONTRACT:${Math.trunc(contractId)}` : ''
          ].filter(Boolean)
        )
      );

      return {
        symbol: item.symbol,
        aliases,
        ruleName: activeRuleId ? `EE ${activeRuleId}` : templateId ? `Template ${templateId}` : '未绑定 EE 规则',
        exitMode: modeLabel(item.settings.exit_mode ?? item.settings.rule_type ?? 'strategy_exit'),
        sl,
        tp,
        atr
      };
    });
  }, [hidden, summary.items]);

  useEffect(() => {
    onItemsChange?.(
      items.flatMap((item) =>
        item.aliases.map((symbol) => ({ symbol, sl: item.sl, tp: item.tp, atr: item.atr }))
      )
    );
  }, [items, onItemsChange]);

  const applySummary = useCallback((summaryPayload: ExitEngineSummaryResponse) => {
    setSummary((current) => (hasSameSummarySignature(current, summaryPayload) ? current : summaryPayload));
  }, []);

  const refresh = useCallback(async () => {
    if (!token) {
      return;
    }
    if (refreshInFlightRef.current) {
      return;
    }
    refreshInFlightRef.current = true;
    lastRefreshStartedAtRef.current = Date.now();
    setLoading(true);
    setError(null);
    try {
      const summaryPayload = await fetchExitEngineSummary(token, { limit: 80 });
      applySummary(summaryPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 Exit Engine 状态失败');
    } finally {
      refreshInFlightRef.current = false;
      setLoading(false);
    }
  }, [applySummary, token]);

  const scheduleStatusRefresh = useCallback(() => {
    const elapsed = Date.now() - lastRefreshStartedAtRef.current;
    const delay = Math.max(0, STATUS_REFRESH_COOLDOWN_MS - elapsed);
    if (delay === 0) {
      void refresh();
      return;
    }
    if (delayedRefreshTimerRef.current !== null) {
      return;
    }
    delayedRefreshTimerRef.current = setTimeout(() => {
      delayedRefreshTimerRef.current = null;
      void refresh();
    }, delay);
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    return () => {
      if (delayedRefreshTimerRef.current !== null) {
        clearTimeout(delayedRefreshTimerRef.current);
        delayedRefreshTimerRef.current = null;
      }
    };
  }, []);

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
        handle?.send({ action: 'subscribe', topics: ['risk.exit.summary', 'risk.status'] });
      },
      onMessage: (raw) => {
        try {
          const envelope = JSON.parse(raw) as { type?: string; event?: string; payload?: unknown };
          if (envelope.type === 'event' && envelope.event === 'risk.exit.summary' && envelope.payload) {
            applySummary(envelope.payload as ExitEngineSummaryResponse);
            return;
          }
          if (envelope.type === 'event' && envelope.event === 'risk.status') {
            scheduleStatusRefresh();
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
  }, [applySummary, scheduleStatusRefresh, token]);

  if (hidden) {
    return null;
  }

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
        推送：{wsConnected ? 'WebSocket 在线' : 'WebSocket 离线'} · 更新时间：{formatLocalHourMinute(summary.timestamp)}
      </div>
      {items.length ? (
        <div className={styles.cards}>
          {items.map((item) => (
            <div key={item.symbol} className={styles.assetCard}>
              <div className={styles.assetHeader}>
                <button
                  type="button"
                  className={styles.symbolButton}
                  onClick={() => onSelectSymbol?.(item.symbol)}
                >
                  {item.symbol}
                </button>
                <div className={styles.badges}>
                  <span className={styles.mode}>{item.ruleName}</span>
                  <span className={styles.mode}>{item.exitMode}</span>
                </div>
              </div>
              <div className={styles.assetBody}>
                <span className={styles.slValue}>SL: {formatPrice(item.sl)}</span>
                <span className={styles.tpValue}>TP: {formatPrice(item.tp)}</span>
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
