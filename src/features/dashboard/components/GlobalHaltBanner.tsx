import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchGlobalHaltDiagnostics, type GlobalHaltDiagnosticsResponse } from '@services/riskApi';
import { storedHaltState } from '@utils/globalHalt';
import { buildGlobalHaltLocalizedContent } from '@utils/notificationLocalization';
import styles from '@pages/DashboardPage.module.css';

export default function GlobalHaltBanner({ token, brokerAccountId, revision, sessionScope, tokenProvider }: {
  token: string | null; brokerAccountId: string | null; revision: string;
  sessionScope?: string | null; tokenProvider?: () => string | null;
}) {
  const { t, i18n } = useTranslation();
  // Keep standalone consumers props-only. Dashboard supplies its stable scope;
  // legacy callers retain the original credential-scoped refresh behavior.
  const scopeKey = sessionScope === undefined ? token : sessionScope;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const fallbackToken = useCallback(() => tokenRef.current, []);
  const getToken = tokenProvider ?? fallbackToken;
  const context = JSON.stringify([scopeKey, brokerAccountId]);
  const [result, setResult] = useState<{ context: string; diagnostics: GlobalHaltDiagnosticsResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    let request = 0;
    if (!scopeKey || !brokerAccountId) return;
    const refresh = async () => {
      const current = ++request;
      const accessToken = getToken();
      if (!accessToken) return;
      try {
        const diagnostics = await fetchGlobalHaltDiagnostics(accessToken, brokerAccountId, { fresh: true });
        if (!disposed && current === request) {
          setResult({ context, diagnostics });
          setError(null);
        }
      } catch {
        if (!disposed && current === request) setError(context);
      }
    };
    void refresh();
    const onRefresh = () => { void refresh(); };
    const onVisible = () => { if (document.visibilityState === 'visible') onRefresh(); };
    window.addEventListener('focus', onRefresh);
    window.addEventListener('risk-global-halt-changed', onRefresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      window.removeEventListener('focus', onRefresh);
      window.removeEventListener('risk-global-halt-changed', onRefresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [scopeKey, getToken, brokerAccountId, context, revision]);

  useEffect(() => {
    if (result?.context !== context || storedHaltState(result.diagnostics) !== 'active') return;
    const until = result.diagnostics.halt_until ?? result.diagnostics.trigger_snapshot?.halt_until;
    const deadline = until ? Date.parse(until) : NaN;
    const delay = deadline - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event('risk-global-halt-changed'));
    }, Math.min(delay + 250, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [context, result]);

  if (!token || !brokerAccountId) return null;
  if (error === context) return <div className={styles.accountWarningBanner} role="status">
    {t('dashboard.risk.status_unavailable', 'Unable to refresh the current account trading halt status.')}
  </div>;
  if (result?.context !== context || storedHaltState(result.diagnostics) !== 'active') return null;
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
  return <div className={styles.accountWarningBanner} role="alert">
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
    {pnlTriggered && basisMetrics?.daily_pnl_basis === 'UNAVAILABLE' && <div>{l('The daily PnL source is unavailable.', '当日盈亏来源尚不可用。')}</div>}
    {legacyTriggerBasis && <div>{l('The original trigger did not retain its calculation basis.', '这条历史触发记录未保存原计算基准。')}</div>}
  </div>;
}

