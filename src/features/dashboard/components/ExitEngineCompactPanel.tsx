import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchExitEngineSummary,
  normalizeExitEngineSummary,
  type ExitEngineSummaryResponse,
  type StrategyPositionExitSummary
} from '@services/riskApi';
import { readTradingSnapshot, updateTradingSnapshot } from '@services/tradingSnapshots';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from '@services/websocketHub';
import styles from './ExitEngineCompactPanel.module.css';
import { normalizeServerTimestampToUtc } from '@utils/timezone';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface ExitEngineCompactPanelProps {
  token: string | null;
  sessionScope?: string | null;
  tokenProvider?: () => string | null;
  onOpenDetails: () => void;
  onSelectSymbol?: (symbol: string) => void;
  onItemsChange?: (items: Array<{ symbol: string; sl: number | null; tp: number | null; atr: number | null;
    strategyPositions?: StrategyPositionExitSummary[]; ownershipStatus?: string }>) => void;
  positionRefreshRevision?: number;
  hidden?: boolean;
}

const EMPTY_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

const getExitModeLabels = (): Record<string, string> => ({
  fixed_rr: l('Fixed RR', '固定 RR'),
  atr: 'ATR',
  trail_atr: l('Trailing ATR', '追踪 ATR'),
  strategy_exit: l('Strategy Signal Exit', '策略信号退出')
});

function modeLabel(value: string | null | undefined): string {
  const token = (value ?? '').trim();
  if (!token) {
    return l('Strategy Signal Exit', '策略信号退出');
  }
  return getExitModeLabels()[token] ?? token;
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
  const date = new Date(normalizeServerTimestampToUtc(text) ?? text);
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
        item.runtime.ownership_status === other.runtime.ownership_status &&
        item.runtime.atr_value === other.runtime.atr_value &&
        JSON.stringify(item.runtime.strategy_positions) === JSON.stringify(other.runtime.strategy_positions) &&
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
  sessionScope,
  tokenProvider,
  onOpenDetails,
  onSelectSymbol,
  onItemsChange,
  positionRefreshRevision = 0,
  hidden = false
}: ExitEngineCompactPanelProps) {
  useTranslation();
  const scopeKey = sessionScope === undefined ? token : sessionScope;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const fallbackToken = useCallback(() => tokenRef.current, []);
  const getToken = tokenProvider ?? fallbackToken;
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const activeRef = useRef(true);
  const requestRevision = useRef(0);
  const activeRequest = useRef<AbortController|null>(null);
  const pushRevision = useRef(0);
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaryUnavailableAt, setSummaryUnavailableAt] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const refreshInFlightRef = useRef(false);
  const queuedRefresh = useRef(false);
  const positionRevision = useRef({ scopeKey, value: positionRefreshRevision });
  const latestSummaryTime = useRef(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    activeRef.current = true;
    refreshInFlightRef.current = false;
    queuedRefresh.current = false;
    latestSummaryTime.current = Number.NEGATIVE_INFINITY;
    setSummary(EMPTY_SUMMARY);
    setLoading(false);
    setError(null);
    setWsConnected(false);
    setSummaryUnavailableAt(null);
    return () => { activeRef.current = false; requestRevision.current += 1; activeRequest.current?.abort(); activeRequest.current = null; };
  }, [scopeKey]);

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
      const atr = toNumberOrNull(item.runtime.atr_value);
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
        activeRuleId,
        templateId,
        exitMode: item.settings.exit_mode ?? item.settings.rule_type ?? 'strategy_exit',
        strategyPositions: item.runtime.strategy_positions,
        ownershipStatus: item.runtime.ownership_status,
        sl,
        tp,
        atr
      };
    });
  }, [hidden, summary.items]);

  useEffect(() => {
    onItemsChange?.(
      items.flatMap((item) => {
        if (!item.strategyPositions?.length) {
          return item.aliases.map((symbol) => ({ symbol, sl: item.sl, tp: item.tp, atr: item.atr,
            strategyPositions: item.strategyPositions, ownershipStatus: item.ownershipStatus }));
        }
        const groups = new Map<string, StrategyPositionExitSummary[]>();
        for (const row of item.strategyPositions) {
          const key = row.contract_id != null ? `CONTRACT:${row.contract_id}` : row.local_symbol || item.symbol;
          groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        return Array.from(groups.entries()).flatMap(([key, rows]) => {
          const only = rows.length === 1 ? rows[0] : null;
          const aliases = new Set([key, rows[0].local_symbol, ...(groups.size === 1 ? [item.symbol] : [])]);
          return Array.from(aliases).filter((value): value is string => Boolean(value)).map((symbol) => ({
            symbol, sl: only?.stop_loss_price ?? null, tp: only?.take_profit_price ?? null,
            atr: only?.atr_value ?? null, strategyPositions: rows, ownershipStatus: item.ownershipStatus
          }));
        });
      })
    );
  }, [items, onItemsChange]);

  const snapshotName = hidden ? 'position-exit-summary' : 'exit-summary';
  const applySummary = useCallback((summaryPayload: unknown) => {
    const normalizedSummary = normalizeExitEngineSummary(summaryPayload);
    const observed = Date.parse(normalizeServerTimestampToUtc(normalizedSummary.timestamp) ?? '');
    if (hidden && !Number.isFinite(observed)) return;
    if (Number.isFinite(observed)) {
      if (observed < latestSummaryTime.current) return;
      latestSummaryTime.current = observed;
    }
    if (scopeKey) updateTradingSnapshot(scopeKey, snapshotName, () => normalizedSummary);
    setSummary((current) => (hasSameSummarySignature(current, normalizedSummary) ? current : normalizedSummary));
  }, [hidden, scopeKey, snapshotName]);

  const refresh = useCallback(async function refreshSummary(force = false) {
    const accessToken = getToken();
    if (!accessToken || !scopeKey) {
      return;
    }
    if (refreshInFlightRef.current) {
      if (hidden && force) queuedRefresh.current = true;
      return;
    }
    refreshInFlightRef.current = true;
    const request = ++requestRevision.current;
    const control = hidden && force ? new AbortController() : null;
    activeRequest.current = control;
    const pushedAtStart = pushRevision.current;
    const current = () => activeRef.current && request === requestRevision.current && scopeRef.current === scopeKey && Boolean(getToken());
    setLoading(true);
    setError(null);
    try {
      const summaryPayload = control
        ? await fetchExitEngineSummary(accessToken, { limit: 1, signal: control.signal })
        : await readTradingSnapshot(scopeKey, snapshotName,
          () => fetchExitEngineSummary(accessToken, { limit: hidden ? 1 : 80 }), force);
      // Position summaries carry a server timestamp. A push arriving while
      // the request is in flight can still predate its authoritative read.
      if (current() && (hidden || pushedAtStart === pushRevision.current)) applySummary(summaryPayload);
    } catch (err) {
      if (!current() || pushedAtStart !== pushRevision.current) return;
      setError(err instanceof Error ? err.message : l('Failed to load Exit Engine status', '加载 Exit Engine 状态失败'));
    } finally {
      if (current()) {
        if (activeRequest.current===control) activeRequest.current = null;
        refreshInFlightRef.current = false;
        setLoading(false);
        if (queuedRefresh.current) {
          queuedRefresh.current = false;
          void refreshSummary(true);
        }
      }
    }
  }, [applySummary, getToken, hidden, scopeKey, snapshotName]);

  useEffect(() => {
    if (!hidden) return;
    const changed = positionRevision.current.scopeKey === scopeKey
      && positionRevision.current.value !== positionRefreshRevision;
    positionRevision.current = { scopeKey, value: positionRefreshRevision };
    void refresh(changed);
  }, [hidden, positionRefreshRevision, refresh, scopeKey]);

  useEffect(() => {
    if (!scopeKey) {
      setWsConnected(false);
      return;
    }
    let active = true;
    let opened = false;
    let handle: WebSocketSubscription | null = null;
    handle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: getToken,
      onOpen: () => {
        if (!active || !getToken()) return;
        setWsConnected(true);
        handle?.send({ action: 'subscribe', topics: ['risk.exit.summary'] });
        if (hidden && opened) void refresh(true);
        opened = true;
      },
      onMessage: (raw) => {
        if (!active || !getToken()) return;
        try {
          const envelope = JSON.parse(raw) as {
            type?: string; event?: string; payload?: unknown; code?: string; topic?: string; timestamp?: string;
          };
          if (envelope.type === 'error' && envelope.topic === 'risk.exit.summary'
              && envelope.code === 'risk_exit_summary_unavailable' && envelope.timestamp) {
            setSummaryUnavailableAt(envelope.timestamp);
          }
          if (envelope.type === 'event' && envelope.event === 'risk.exit.summary' && envelope.payload) {
            pushRevision.current += 1;
            setError(null);
            setSummaryUnavailableAt(null);
            applySummary(envelope.payload);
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
      active = false;
      handle?.send({ action: 'unsubscribe', topics: ['risk.exit.summary'] });
      handle?.dispose();
    };
  }, [applySummary, getToken, hidden, refresh, scopeKey]);

  if (hidden) {
    return null;
  }

  return (
    <section className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.title}>{l('Exit Engine Summary', '退出引擎简报')}</div>
        <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={() => void refresh(true)} disabled={loading || !token}>
            {loading ? l('Refreshing', '刷新中') : l('Refresh', '刷新')}
          </button>
          <button type="button" className={styles.button} onClick={onOpenDetails}>
            {l('Details', '详情')}
          </button>
        </div>
      </div>
      {summaryUnavailableAt && (
        <div className={styles.error} role="status">
          {l('Exit summary unavailable', '退出摘要暂不可用')} · {formatLocalHourMinute(summaryUnavailableAt)}
        </div>
      )}
      {(!summaryUnavailableAt || summary.timestamp) && <div className={styles.stats}>
        <div className={styles.stat}>
          <span>{l('Assets', '资产')}</span>
          <span className={styles.value}>{summary.items.length}</span>
        </div>
        <div className={styles.stat}>
          <span>{l('Strategy Signals', '策略信号')}</span>
          <span className={styles.value}>{aggregate.signals}</span>
        </div>
        <div className={styles.stat}>
          <span>{l('Exit Updates', '退出更新')}</span>
          <span className={styles.value}>{aggregate.updates}</span>
        </div>
        <div className={styles.stat}>
          <span>{l('Triggered / Blocked', '触发/拦截')}</span>
          <span className={styles.value}>
            {aggregate.triggered}/{aggregate.intercepted}
          </span>
        </div>
      </div>}
      <div className={styles.meta}>
        {l('Stream:', '推送：')}{wsConnected ? l('WebSocket Online', 'WebSocket 在线') : l('WebSocket Offline', 'WebSocket 离线')} · {l('Updated At:', '更新时间：')}{formatLocalHourMinute(summary.timestamp)}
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
                  <span className={styles.mode}>{item.activeRuleId ? `EE ${item.activeRuleId}` : item.templateId ? `${l('Template', '模板')} ${item.templateId}` : l('No EE rule bound', '未绑定 EE 规则')}</span>
                  <span className={styles.mode}>{modeLabel(item.exitMode)}</span>
                </div>
              </div>
              <div className={styles.assetBody}>
                <span className={styles.slValue}>{l('SL:', '止损：')} {formatPrice(item.sl)}</span>
                <span className={styles.tpValue}>{l('TP:', '止盈：')} {formatPrice(item.tp)}</span>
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


