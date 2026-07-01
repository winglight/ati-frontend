import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'react-redux';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import styles from './PageLayout.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadRiskOverview } from '@store/thunks/loadRiskOverview';
import RiskMetricsPanel from '@features/risk/components/RiskMetricsPanel';
import RiskEventsPanel from '@features/risk/components/RiskEventsPanel';
import type { RootState } from '@store/index';
import { RiskRealtimeClient } from '@services/riskRealtime';
import { fetchRiskSpecSummary, type RiskSpecSummaryResponse } from '@services/riskApi';

function RiskRulesPage() {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((state) => state.auth.token);
  const riskState = useAppSelector((state) => state.risk);
  const metrics = riskState.metrics;
  const events = riskState.events;
  const status = riskState.status;
  const error = riskState.error;
  const realtimeError = riskState.realtimeError;

  const realtimeRef = useRef<RiskRealtimeClient | null>(null);
  const [riskSpecSummary, setRiskSpecSummary] = useState<RiskSpecSummaryResponse | null>(null);

  useEffect(() => {
    if (!token || status !== 'idle') {
      return;
    }
    void dispatch(loadRiskOverview());
  }, [dispatch, status, token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const client = new RiskRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token
    });
    realtimeRef.current = client;
    void client.connect();
    return () => {
      realtimeRef.current = null;
      void client.disconnect();
    };
  }, [dispatch, store, token]);

  useEffect(() => {
    if (!token) {
      setRiskSpecSummary(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const summary = await fetchRiskSpecSummary(token);
        if (!cancelled) {
          setRiskSpecSummary(summary);
        }
      } catch {
        if (!cancelled) {
          setRiskSpecSummary(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (status === 'loading' && metrics === null && events.length === 0) {
    return <LoadingIndicator message={t('risk_rules.loading')} />;
  }

  if (status === 'failed' && error) {
    return <RouteError status={500} message={error} />;
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('risk_rules.page.title')}
        description={t('risk_rules.page.description')}
      />
      <div className={styles.card}>
        <strong>Risk Spec Summary</strong>
        <div>strategy rules: {riskSpecSummary?.strategyRules.length ?? 0}</div>
        <div>asset rules: {riskSpecSummary?.assetRules.length ?? 0}</div>
        <div>global rules: {riskSpecSummary?.globalRules.length ?? 0}</div>
        <div>exit templates: {riskSpecSummary?.exitTemplates.length ?? 0}</div>
        <div>guardrails: {riskSpecSummary?.guardrails ? 'loaded' : '—'}</div>
      </div>
      <div className={styles.gridTwoColumn}>
        <div className={styles.column}>
          <RiskMetricsPanel metrics={metrics} realtimeError={realtimeError} />
        </div>
        <div className={styles.column}>
          <RiskEventsPanel events={events} />
        </div>
      </div>
    </div>
  );
}

export default RiskRulesPage;
