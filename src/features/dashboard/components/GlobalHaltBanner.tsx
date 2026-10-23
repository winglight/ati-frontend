import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchGlobalHaltDiagnostics, type GlobalHaltDiagnosticsResponse } from '@services/riskApi';
import { storedHaltState } from '@utils/globalHalt';
import { buildGlobalHaltLocalizedContent } from '@utils/notificationLocalization';
import styles from '@pages/DashboardPage.module.css';

export default function GlobalHaltBanner({ token, brokerAccountId, revision }: {
  token: string | null; brokerAccountId: string | null; revision: string;
}) {
  const { t, i18n } = useTranslation();
  const context = JSON.stringify([token, brokerAccountId]);
  const [result, setResult] = useState<{ context: string; diagnostics: GlobalHaltDiagnosticsResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    let request = 0;
    if (!token || !brokerAccountId) return;
    const refresh = async () => {
      const current = ++request;
      try {
        const diagnostics = await fetchGlobalHaltDiagnostics(token, brokerAccountId, { fresh: true });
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
  }, [token, brokerAccountId, context, revision]);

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
  const localized = buildGlobalHaltLocalizedContent('global', {
    event: 'GLOBAL_TRADING_HALTED', scope: diagnostics.halt_scope ?? 'global',
    until: diagnostics.halt_until, remaining_seconds: diagnostics.remaining_seconds ?? null,
    ...source.metrics, ...source.thresholds,
    trigger_drawdown: source.triggers?.drawdown ? 1 : 0,
    trigger_loss_streak_trades: source.triggers?.loss_streak_trades ? 1 : 0,
    trigger_daily_max_loss: source.triggers?.daily_max_loss ? 1 : 0,
    trigger_loss_streak_days: source.triggers?.loss_streak_days ? 1 : 0
  });
  const content = localized?.[i18n.language.toLowerCase().startsWith('en') ? 'en' : 'zh'];
  return <div className={styles.accountWarningBanner} role="alert">
    {content?.title || t('dashboard.risk.global_halt', 'Global Trading Halt')}: {content?.message}
  </div>;
}
