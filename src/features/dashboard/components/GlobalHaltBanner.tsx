import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GlobalHaltDiagnosticsResponse } from '@services/riskApi';
import { subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { storedHaltState } from '@utils/globalHalt';
import { buildGlobalHaltLocalizedContent } from '@utils/notificationLocalization';
import styles from '@pages/DashboardPage.module.css';

// Allow the shared socket's 5/10/20-second session recovery backoff to complete.
const HALT_SNAPSHOT_GRACE_MS = 45000;

export default function GlobalHaltBanner({ token, brokerAccountId, sessionScope, tokenProvider }: {
  token: string | null; brokerAccountId: string | null;
  sessionScope?: string | null; tokenProvider?: () => string | null;
}) {
  const { t, i18n } = useTranslation();
  const scopeKey = sessionScope === undefined ? token : sessionScope;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const fallbackToken = useCallback(() => tokenRef.current, []);
  const getToken = tokenProvider ?? fallbackToken;
  const context = JSON.stringify([scopeKey, brokerAccountId]);
  const [result, setResult] = useState<{ context: string; diagnostics: GlobalHaltDiagnosticsResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!scopeKey || !brokerAccountId) return;
    let disposed = false;
    let latest = -Infinity;
    let warningTimer: number | undefined;
    const clearWarningTimer = () => {
      window.clearTimeout(warningTimer);
      warningTimer = undefined;
    };
    const awaitSnapshot = () => {
      if (disposed || warningTimer !== undefined) return;
      warningTimer = window.setTimeout(() => {
        warningTimer = undefined;
        setError(context);
      }, HALT_SNAPSHOT_GRACE_MS);
    };
    const topic = `risk.global_halt.${brokerAccountId}`;
    let socket: WebSocketSubscription | null = null;
    awaitSnapshot();
    socket = subscribeWebSocket({
      name: 'ws',
      tokenProvider: getToken,
      onOpen: () => socket?.send({ action: 'subscribe', topics: [topic] }),
      onMessage: (raw) => {
        if (disposed || !getToken()) return;
        try {
          const envelope = JSON.parse(raw);
          if (envelope.type !== 'event' || envelope.event !== topic || !envelope.payload) return;
          const diagnostics = envelope.payload as GlobalHaltDiagnosticsResponse & {
            unavailable?: boolean; broker_account_id?: string;
          };
          if (diagnostics.unavailable) {
            clearWarningTimer();
            setError(context);
            return;
          }
          if (diagnostics.broker_account_id !== brokerAccountId) return;
          const timestamp = Date.parse(diagnostics.timestamp);
          if (!Number.isFinite(timestamp) || timestamp < latest || storedHaltState(diagnostics) === 'unknown') return;
          latest = timestamp;
          clearWarningTimer();
          setResult({ context, diagnostics });
          setError(null);
        } catch {
          // Ignore frames from other shared socket consumers.
        }
      },
      onClose: awaitSnapshot,
      onError: awaitSnapshot
    });
    return () => {
      disposed = true;
      clearWarningTimer();
      socket?.send({ action: 'unsubscribe', topics: [topic] });
      socket?.dispose();
    };
  }, [scopeKey, getToken, brokerAccountId, context, retry]);

  const message = token && brokerAccountId && error === context
    ? t('dashboard.risk.status_unavailable', 'Unable to refresh the current account trading halt status.') : undefined;
  const refreshNotice = message ? <div className={styles.accountWarningBanner}>
    <span role="status">{message}</span>{' '}
    <button type="button" className={styles.secondaryButton} onClick={() => setRetry(value => value + 1)}>
      {t('dashboard.risk.retry_halt_status', 'Retry halt status')}
    </button>
  </div> : null;
  if (!token || !brokerAccountId || result?.context !== context ||
      storedHaltState(result.diagnostics) !== 'active') return refreshNotice;
  const diagnostics = result.diagnostics;
  const source = diagnostics.trigger_snapshot ?? diagnostics;
  const english = i18n.language.toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const capturedAt = diagnostics.trigger_snapshot?.captured_at;
  const capturedDate = capturedAt ? new Date(capturedAt) : null;
  const sourceMetrics = source.metrics;
  const pnlTriggered = Boolean(source.triggers?.daily_max_loss);
  const legacyTriggerBasis = Boolean(pnlTriggered && diagnostics.trigger_snapshot && !sourceMetrics?.daily_pnl_basis);
  const basisMetrics = legacyTriggerBasis ? diagnostics.metrics : sourceMetrics;
  const equityBasis = basisMetrics?.daily_pnl_basis === 'EQUITY_CHANGE';
  const equityValues = basisMetrics?.opening_equity != null && basisMetrics.latest_equity != null
    ? `${basisMetrics.opening_equity.toFixed(2)} → ${basisMetrics.latest_equity.toFixed(2)}` : null;
  const localized = buildGlobalHaltLocalizedContent('global', {
    event: 'GLOBAL_TRADING_HALTED', scope: diagnostics.halt_scope ?? 'global',
    until: diagnostics.halt_until, remaining_seconds: diagnostics.remaining_seconds ?? null,
    halt_reason_summary: source.halt_reason_summary ?? diagnostics.halt_reason_summary ?? null,
    ...source.metrics, ...source.thresholds,
    trigger_drawdown: source.triggers?.drawdown ? 1 : 0,
    trigger_loss_streak_trades: source.triggers?.loss_streak_trades ? 1 : 0,
    trigger_daily_max_loss: source.triggers?.daily_max_loss ? 1 : 0,
    trigger_loss_streak_days: source.triggers?.loss_streak_days ? 1 : 0
  });
  const content = localized?.[i18n.language.toLowerCase().startsWith('en') ? 'en' : 'zh'];
  return <>{refreshNotice}<div className={styles.accountWarningBanner} role="alert">
    <div>{content?.title || t('dashboard.risk.global_halt', 'Global Trading Halt')}: {content?.message}</div>
    {diagnostics.trigger_snapshot && <div>
      {l('Historical trigger', '历史触发记录')}
      {capturedDate && Number.isFinite(capturedDate.getTime()) ? <> · <time dateTime={capturedAt!} title={capturedAt!}>{capturedDate.toLocaleString(english ? 'en-US' : 'zh-CN')}</time></> : null}
      {pnlTriggered ? l('; the account card shows the latest broker PnL.', '；账户卡片显示的是最新券商盈亏。') : ''}
    </div>}
    {pnlTriggered && equityBasis && <div>
      {legacyTriggerBasis ? l('Current risk measure: ', '当前风控计算：') : ''}
      {l('Daily loss uses account equity change', '每日亏损按账户净值变化计算')}
      {basisMetrics.daily_pnl_date ? ` (${basisMetrics.daily_pnl_date}, ${basisMetrics.daily_pnl_timezone ?? 'America/New_York'})` : ''}
      {equityValues ? `: ${equityValues}` : ''}
      {l('; it includes unrealized changes and fees, so realized PnL can differ.', '；包含未实现盈亏变化和费用，因此可与已实现盈亏不同。')}
    </div>}
    {pnlTriggered && basisMetrics?.daily_pnl_basis === 'BROKER_DAILY_PNL' && <div>{legacyTriggerBasis ? l('Current risk measure: ', '当前风控计算：') : ''}{l('Daily loss uses the broker daily PnL.', '每日亏损采用券商当日盈亏。')}</div>}
    {pnlTriggered && basisMetrics?.daily_pnl_basis === 'BROKER_REALIZED_PNL' && <div>{l('Daily loss uses realized PnL from the broker.', '每日亏损采用券商已实现盈亏。')}</div>}
    {pnlTriggered && basisMetrics?.daily_pnl_basis === 'UNAVAILABLE' && <div>{l('The daily PnL source is unavailable.', '当日盈亏来源尚不可用。')}</div>}
    {legacyTriggerBasis && <div>{l('The original trigger did not retain its calculation basis.', '这条历史触发记录未保存原计算基准。')}</div>}
  </div></>;
}

