import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'react-redux';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import styles from './PageLayout.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadRiskOverview } from '@store/thunks/loadRiskOverview';
import { Link } from 'react-router-dom';
import { useWorkspaceTools } from '../features/workbench/WorkspaceToolsContext';
import riskStyles from './RiskRulesPage.module.css';
import type { RootState } from '@store/index';
import { RiskRealtimeClient } from '@services/riskRealtime';
import { fetchRiskSpecCounts, type RiskSpecCounts } from '@services/riskApi';

function RiskRulesPage() {
  useWorkbenchLocale();
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const token = useAppSelector((state) => state.auth.token);
  const riskState = useAppSelector((state) => state.risk);
  const { openTool } = useWorkspaceTools();
  const account = useAppSelector(state => state.account.summary);
  const rules = riskState.rules;
  const metrics = riskState.metrics;
  const events = riskState.events;
  const status = riskState.status;
  const error = riskState.error;
  const realtimeError = riskState.realtimeError;

  const realtimeRef = useRef<RiskRealtimeClient | null>(null);
  const [riskSpecCounts, setRiskSpecCounts] = useState<RiskSpecCounts | null>(null);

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
      setRiskSpecCounts(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const summary = await fetchRiskSpecCounts(token);
        if (!cancelled) {
          setRiskSpecCounts(summary);
        }
      } catch {
        if (!cancelled) {
          setRiskSpecCounts(null);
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
      <div className={riskStyles.summary}>
        <div><span>{wt("保护规则")}</span><strong>{riskSpecCounts ? (riskSpecCounts.guardrails_loaded ? wt("已加载") : wt("未加载")) : '—'}</strong></div>
        <div><span>{wt("保证金占用")}</span><strong>{account?.marginRatio != null ? `${(account.marginRatio * 100).toFixed(1)}%` : '—'}</strong></div>
        <div><span>{wt("资产规则")}</span><strong>{riskSpecCounts?.asset_rules ?? '—'}</strong></div>
        <div><span>{wt("退出模板")}</span><strong>{riskSpecCounts?.exit_templates ?? '—'}</strong></div>
      </div>
      <div className={riskStyles.columns}>
        <section className={riskStyles.panel}><header><h2>{wt("风险概览")}</h2><button type="button" onClick={() => openTool('accounts')}>{wt("账户风控 ›")}</button></header>
          <dl><dt>{wt("策略规则")}</dt><dd>{riskSpecCounts?.strategy_rules ?? '—'}</dd><dt>{wt("资产规则")}</dt><dd>{riskSpecCounts?.asset_rules ?? '—'}</dd><dt>{wt("全局规则")}</dt><dd>{riskSpecCounts?.global_rules ?? '—'}</dd><dt>{wt("最近风险事件")}</dt><dd>{metrics?.lastEventAt ? new Date(metrics.lastEventAt).toLocaleString() : '—'}</dd></dl>
          {realtimeError ? <p role="status">{realtimeError}</p> : null}
        </section>
        <section className={riskStyles.panel}><header><h2>{wt("当前暴露与保护")}</h2><Link to="/exit-engine">{wt("退出引擎 ›")}</Link></header><dl><dt>{wt("账户净值 ·")}{account?.currency ?? '—'}</dt><dd>{account?.equity.toLocaleString() ?? '—'}</dd><dt>{wt("可用资金")}</dt><dd>{account?.available.toLocaleString() ?? '—'}</dd><dt>{wt("保证金占用")}</dt><dd>{account?.marginUsed?.toLocaleString() ?? '—'}</dd><dt>{wt("持仓浮盈亏")}</dt><dd>{account?.pnlUnrealized?.toLocaleString() ?? '—'}</dd><dt>{wt("阻止下单 / 减仓执行")}</dt><dd>{metrics?.actions.block_order ?? '—'} / {metrics?.actions.reduce_position ?? '—'}</dd></dl></section>
      </div>
      <section className={riskStyles.panel}><header><h2>{wt("规则列表")}</h2><Link to="/spec-runtime">{wt("策略风控设置 ›")}</Link></header><div className={riskStyles.scroll}><table><thead><tr><th>{wt("规则")}</th><th>{wt("作用范围")}</th><th>{wt("退出方式")}</th><th>{wt("持仓上限 · 数量")}</th><th>{wt("最大浮亏 · 金额")}</th><th>{wt("状态")}</th><th>{wt("操作")}</th></tr></thead><tbody>{rules.map(rule => <tr key={rule.id}><td>{rule.id}</td><td>{rule.symbol ?? wt("全局")}</td><td>{rule.type}</td><td>{rule.positionLimit?.maxNet ?? '—'}</td><td>{rule.lossLimit?.maxUnrealized ?? '—'}</td><td>{rule.enabled ? wt("启用") : wt("停用")}</td><td><Link to="/exit-engine">{wt("资产应用")}</Link></td></tr>)}{!rules.length ? <tr><td colSpan={7}>{wt("当前未返回资产规则；账户与策略规则通过各自设置入口查看。")}</td></tr> : null}</tbody></table></div></section>
      <section className={riskStyles.panel}><header><h2>{wt("最近风险事件")}</h2><Link to="/audit">{wt("执行审计 ›")}</Link></header><div className={riskStyles.scroll}><table><thead><tr><th>{wt("时间")}</th><th>{wt("资产")}</th><th>{wt("级别")}</th><th>{wt("规则 / 原因")}</th><th>{wt("操作")}</th></tr></thead><tbody>{events.slice(0,30).map(event => <tr key={event.id}><td>{new Date(event.createdAt).toLocaleString()}</td><td>{event.symbol}</td><td>{event.level}</td><td>{event.ruleId} · {event.message}</td><td>{event.actions.map(action => action.description ?? action.action).join(' / ') || '—'}</td></tr>)}{!events.length ? <tr><td colSpan={5}>{wt("暂无风险事件")}</td></tr> : null}</tbody></table></div></section>
    </div>
  );
}

export default RiskRulesPage;
