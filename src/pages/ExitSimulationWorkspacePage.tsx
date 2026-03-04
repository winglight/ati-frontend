import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppSelector } from '@store/hooks';
import {
  fetchExitEngineMigrationStatus,
  fetchExitEngineSummary,
  fetchExitTemplates,
  publishExitIntent,
  type ExitEngineSummaryResponse,
  type ExitIntentItem,
  type ExitTemplateRecord
} from '@services/riskApi';
import {
  estimateSimulation,
  fetchSimulationRunResult,
  listSimulationTemplates,
  type SimulationEstimateResponse,
  type SimulationRunResult,
  type SimulationTemplate
} from '@services/simulationApi';
import LegacyExitEnginePage from './ExitEnginePage';
import styles from './ExitSimulationWorkspacePage.module.css';

type WorkspaceTab = 'overview' | 'order-flow' | 'simulation' | 'dry-run' | 'legacy';

const TABS: Array<{ id: WorkspaceTab; label: string; hint: string }> = [
  { id: 'overview', label: '工作台概览', hint: '统一查看 Exit Engine 与概率仿真状态' },
  { id: 'order-flow', label: 'Order Flow Studio', hint: '配置流程节点并执行前端验证' },
  { id: 'simulation', label: '概率仿真', hint: '查看模板并触发仿真估计' },
  { id: 'dry-run', label: 'Dry-Run 对比', hint: '核对 dry-run 结果与真实下单差异' },
  { id: 'legacy', label: 'Exit Engine 现有页', hint: '保留原有页面作为兼容标签页' }
];

const DEFAULT_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

function coerceTab(value: string | null, hasSymbolTarget: boolean): WorkspaceTab {
  if (value === 'overview' || value === 'order-flow' || value === 'simulation' || value === 'dry-run' || value === 'legacy') {
    return value;
  }
  return hasSymbolTarget ? 'order-flow' : 'overview';
}

function toNumber(value: string): number | null {
  const text = value.trim();
  if (!text) {
    return null;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function toText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function isDryRunIntent(intent: ExitIntentItem): boolean {
  const simulation = intent.simulation;
  if (!simulation || typeof simulation !== 'object') {
    return false;
  }
  return Boolean((simulation as Record<string, unknown>).dry_run);
}

function hasExecutedOrder(intent: ExitIntentItem): boolean {
  return Boolean(intent.order && typeof intent.order === 'object');
}

function ExitSimulationWorkspacePage() {
  const token = useAppSelector((state) => state.auth.token);
  const location = useLocation();
  const navigate = useNavigate();

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const hasSymbolTarget = searchParams.has('symbol');

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    coerceTab(searchParams.get('tab'), hasSymbolTarget)
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(DEFAULT_SUMMARY);
  const [exitTemplates, setExitTemplates] = useState<ExitTemplateRecord[]>([]);
  const [simulationTemplates, setSimulationTemplates] = useState<SimulationTemplate[]>([]);
  const [migrationCompleted, setMigrationCompleted] = useState(false);
  const [migrationCompletedAt, setMigrationCompletedAt] = useState<string | null>(null);

  const [intentSubmitting, setIntentSubmitting] = useState(false);
  const [latestIntent, setLatestIntent] = useState<ExitIntentItem | null>(null);
  const [intentForm, setIntentForm] = useState({
    symbol: searchParams.get('symbol') || 'MNQ',
    side: 'SELL',
    quantity: '1',
    reason: 'workspace-validation',
    strategyId: 'workspace'
  });

  const [simulationSubmitting, setSimulationSubmitting] = useState(false);
  const [latestEstimate, setLatestEstimate] = useState<SimulationEstimateResponse | null>(null);
  const [latestRunResult, setLatestRunResult] = useState<SimulationRunResult | null>(null);
  const [simulationForm, setSimulationForm] = useState({
    symbol: 'MNQ',
    side: 'SELL',
    quantity: '1',
    entryPrice: '21000',
    markPrice: '20995',
    horizonSeconds: '30'
  });

  useEffect(() => {
    setActiveTab(coerceTab(searchParams.get('tab'), hasSymbolTarget));
  }, [hasSymbolTarget, searchParams]);

  useEffect(() => {
    if (!token) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [summaryData, templateData, simulationTemplateData, migration] = await Promise.all([
          fetchExitEngineSummary(token, { limit: 120 }),
          fetchExitTemplates(token),
          listSimulationTemplates(token),
          fetchExitEngineMigrationStatus(token)
        ]);
        if (cancelled) {
          return;
        }
        setSummary(summaryData);
        setExitTemplates(templateData);
        setSimulationTemplates(simulationTemplateData);
        setMigrationCompleted(Boolean(migration.completed));
        setMigrationCompletedAt(migration.completed_at ?? null);
      } catch (err) {
        if (cancelled) {
          return;
        }
        setError(err instanceof Error ? err.message : '加载 Exit & Simulation Workspace 失败');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const setTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    const next = new URLSearchParams(location.search);
    next.set('tab', tab);
    navigate(`${location.pathname}?${next.toString()}`, { replace: true });
  };

  const stats = useMemo(() => {
    const dryRunIntents = summary.intents.filter((item) => isDryRunIntent(item));
    const executedIntents = summary.intents.filter((item) => hasExecutedOrder(item));
    const execPlanReady = summary.intents.filter((item) => Boolean(item.exec_plan_id));
    return {
      activeSymbols: summary.items.length,
      exitTemplates: exitTemplates.length,
      simulationTemplates: simulationTemplates.length,
      dryRunIntents: dryRunIntents.length,
      executedIntents: executedIntents.length,
      execPlanReady: execPlanReady.length
    };
  }, [exitTemplates.length, simulationTemplates.length, summary.intents, summary.items.length]);

  const comparisonRows = useMemo(() => {
    return summary.intents
      .slice()
      .reverse()
      .slice(0, 12)
      .map((intent) => {
        const simulation = intent.simulation ?? {};
        const summaryPayload =
          simulation && typeof simulation === 'object'
            ? ((simulation as Record<string, unknown>).summary as Record<string, unknown> | undefined)
            : undefined;
        return {
          id: intent.id,
          symbol: intent.symbol ?? '-',
          timestamp: intent.timestamp,
          decisionTraceId: intent.decision_trace_id ?? '-',
          simRunId:
            simulation && typeof simulation === 'object'
              ? toText((simulation as Record<string, unknown>).sim_run_id) || '-'
              : '-',
          execPlanId: intent.exec_plan_id ?? '-',
          dryRun: isDryRunIntent(intent),
          orderStatus:
            intent.order && typeof intent.order === 'object'
              ? toText((intent.order as Record<string, unknown>).status) || 'Submitted'
              : 'Not Submitted',
          expectedValue: summaryPayload ? toText(summaryPayload.ev_pnl ?? summaryPayload.expected_value ?? '-') : '-',
          lossProb: summaryPayload ? toText(summaryPayload.p_loss ?? '-') : '-'
        };
      });
  }, [summary.intents]);

  const handleSubmitIntent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    const quantity = toNumber(intentForm.quantity);
    if (!intentForm.symbol.trim() || !intentForm.side.trim() || quantity === null || quantity <= 0) {
      setError('Order Flow Studio 参数不完整');
      return;
    }
    setIntentSubmitting(true);
    setError(null);
    try {
      const result = await publishExitIntent(token, {
        symbol: intentForm.symbol.trim().toUpperCase(),
        strategy_id: intentForm.strategyId.trim() || 'workspace',
        action: 'exit',
        side: intentForm.side.trim().toUpperCase(),
        quantity,
        reason: intentForm.reason.trim() || 'workspace-validation',
        metadata: {
          source: 'order-flow-studio',
          market_price: 20995,
          entry_price: 21000
        }
      });
      setLatestIntent(result);
      const refreshed = await fetchExitEngineSummary(token, { limit: 120 });
      setSummary(refreshed);
      setTab('order-flow');
    } catch (err) {
      setError(err instanceof Error ? err.message : '触发订单流验证失败');
    } finally {
      setIntentSubmitting(false);
    }
  };

  const handleEstimateSimulation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    const quantity = toNumber(simulationForm.quantity);
    const entryPrice = toNumber(simulationForm.entryPrice);
    const markPrice = toNumber(simulationForm.markPrice);
    const horizonSeconds = toNumber(simulationForm.horizonSeconds);
    if (
      !simulationForm.symbol.trim() ||
      !simulationForm.side.trim() ||
      quantity === null ||
      quantity <= 0
    ) {
      setError('概率仿真参数不完整');
      return;
    }
    setSimulationSubmitting(true);
    setError(null);
    try {
      const estimate = await estimateSimulation(token, {
        correlation_id: `ui-${Date.now()}`,
        run_mode: 'sync',
        timeout_ms: 80,
        budget: { mc_paths: 5000 },
        trade_candidate: {
          symbol: simulationForm.symbol.trim().toUpperCase(),
          side: simulationForm.side.trim().toUpperCase(),
          quantity,
          entry_price: entryPrice,
          mark_price: markPrice
        },
        payoff_spec: {
          horizon_s: horizonSeconds ?? 30,
          objective: 'min_es'
        }
      });
      setLatestEstimate(estimate);
      const runResult = await fetchSimulationRunResult(token, estimate.sim_run_id);
      setLatestRunResult(runResult);
      setTab('simulation');
    } catch (err) {
      setError(err instanceof Error ? err.message : '执行概率仿真失败');
    } finally {
      setSimulationSubmitting(false);
    }
  };

  if (!token) {
    return <RouteError status={401} message="缺少登录状态" />;
  }
  if (loading) {
    return <LoadingIndicator message="正在加载 Exit & Simulation Workspace..." />;
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Exit & Simulation Workspace"
        description="将 Exit Engine、订单流配置、dry-run 验证与概率仿真统一收敛在一个页面中。"
      />

      <div className={styles.statusBar}>
        <span>迁移状态：{migrationCompleted ? '已完成' : '未完成'}</span>
        <span>Exit 模板：{stats.exitTemplates}</span>
        <span>Sim 模板：{stats.simulationTemplates}</span>
        <span>Dry-Run 样本：{stats.dryRunIntents}</span>
        {migrationCompletedAt ? <span>最近迁移：{migrationCompletedAt}</span> : null}
      </div>

      {error ? <div className={styles.errorBanner}>{error}</div> : null}

      <div className={styles.tabStrip}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? styles.tabActive : styles.tabButton}
            onClick={() => setTab(tab.id)}
          >
            <span>{tab.label}</span>
            <small>{tab.hint}</small>
          </button>
        ))}
      </div>

      {activeTab === 'overview' ? (
        <section className={styles.section}>
          <div className={styles.metricsGrid}>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>当前阶段</span>
              <strong>Phase 2 进行中</strong>
              <small>Phase 0/1 后端已落地，统一前端工作台本次补齐</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>激活资产</span>
              <strong>{stats.activeSymbols}</strong>
              <small>来自 Exit Engine 运行时摘要</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>可用执行计划</span>
              <strong>{stats.execPlanReady}</strong>
              <small>已生成 `exec_plan_id` 的退出意图</small>
            </article>
            <article className={styles.metricCard}>
              <span className={styles.metricLabel}>真实生效样本</span>
              <strong>{stats.executedIntents}</strong>
              <small>Risk 已实际调用 Orders 的样本数</small>
            </article>
          </div>

          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>统一页面布局</h3>
              <ul className={styles.flatList}>
                <li>左侧标签页统一承载：工作台概览、Order Flow Studio、概率仿真、Dry-Run 对比、Legacy Exit Engine。</li>
                <li>Exit Engine 现有页面保留为兼容标签页，不再单独作为唯一入口。</li>
                <li>前端验证入口集中在 Order Flow Studio 和 概率仿真 两个标签页，便于联调。</li>
              </ul>
            </section>
            <section className={styles.panel}>
              <h3>节点级流程</h3>
              <div className={styles.flowLane}>
                <div className={styles.flowNode}><span>1</span><strong>Strategy Signal</strong><small>方向、数量、原因</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>2</span><strong>Risk Guardrail</strong><small>校验退出意图</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>3</span><strong>Simulation</strong><small>生成 `sim_run_id` / `exec_plan_id`</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>4</span><strong>Orders</strong><small>dry-run 不下单，live 模式提交</small></div>
                <div className={styles.flowArrow}>→</div>
                <div className={styles.flowNode}><span>5</span><strong>Audit</strong><small>记录对比与归因</small></div>
              </div>
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'order-flow' ? (
        <section className={styles.section}>
          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>Order Flow Studio</h3>
              <form className={styles.formStack} onSubmit={handleSubmitIntent}>
                <label>
                  <span>Symbol</span>
                  <input
                    value={intentForm.symbol}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, symbol: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Side</span>
                  <select
                    value={intentForm.side}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, side: event.target.value }))}
                  >
                    <option value="SELL">SELL</option>
                    <option value="BUY">BUY</option>
                  </select>
                </label>
                <label>
                  <span>Quantity</span>
                  <input
                    value={intentForm.quantity}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, quantity: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Strategy ID</span>
                  <input
                    value={intentForm.strategyId}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, strategyId: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Reason</span>
                  <input
                    value={intentForm.reason}
                    onChange={(event) => setIntentForm((prev) => ({ ...prev, reason: event.target.value }))}
                  />
                </label>
                <button type="submit" className={styles.primaryButton} disabled={intentSubmitting}>
                  {intentSubmitting ? '执行中...' : '触发订单流验证'}
                </button>
              </form>
            </section>

            <section className={styles.panel}>
              <h3>节点参数与预览</h3>
              <div className={styles.previewGrid}>
                <div className={styles.previewCard}>
                  <strong>Strategy 节点</strong>
                  <span>可配参数：`symbol / side / quantity / reason / strategy_id`</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Risk 节点</strong>
                  <span>输出：`correlation_id / decision_trace_id`，并决定 dry-run 或真实执行</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Simulation 节点</strong>
                  <span>输出：`sim_run_id / exec_plan_id / expected_value / p_loss`</span>
                </div>
                <div className={styles.previewCard}>
                  <strong>Orders 节点</strong>
                  <span>真实生效时透传 `decision_trace_id / sim_run_id / exec_plan_id`</span>
                </div>
              </div>
              {latestIntent ? (
                <div className={styles.resultPanel}>
                  <h4>最近一次运行结果</h4>
                  <div className={styles.resultRow}><span>Intent ID</span><strong>{latestIntent.id}</strong></div>
                  <div className={styles.resultRow}><span>Decision Trace</span><strong>{latestIntent.decision_trace_id ?? '-'}</strong></div>
                  <div className={styles.resultRow}><span>Exec Plan</span><strong>{latestIntent.exec_plan_id ?? '-'}</strong></div>
                  <div className={styles.resultRow}>
                    <span>模式</span>
                    <strong>{isDryRunIntent(latestIntent) ? 'Dry-Run' : latestIntent.order ? 'Live Execute' : 'No Simulation'}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>订单结果</span>
                    <strong>
                      {latestIntent.order && typeof latestIntent.order === 'object'
                        ? toText((latestIntent.order as Record<string, unknown>).status) || 'Submitted'
                        : '未提交'}
                    </strong>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'simulation' ? (
        <section className={styles.section}>
          <div className={styles.boardGrid}>
            <section className={styles.panel}>
              <h3>概率仿真触发</h3>
              <form className={styles.formStack} onSubmit={handleEstimateSimulation}>
                <label>
                  <span>Symbol</span>
                  <input
                    value={simulationForm.symbol}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, symbol: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Side</span>
                  <select
                    value={simulationForm.side}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, side: event.target.value }))}
                  >
                    <option value="SELL">SELL</option>
                    <option value="BUY">BUY</option>
                  </select>
                </label>
                <label>
                  <span>Quantity</span>
                  <input
                    value={simulationForm.quantity}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, quantity: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Entry Price</span>
                  <input
                    value={simulationForm.entryPrice}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, entryPrice: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Mark Price</span>
                  <input
                    value={simulationForm.markPrice}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, markPrice: event.target.value }))}
                  />
                </label>
                <label>
                  <span>Horizon (s)</span>
                  <input
                    value={simulationForm.horizonSeconds}
                    onChange={(event) => setSimulationForm((prev) => ({ ...prev, horizonSeconds: event.target.value }))}
                  />
                </label>
                <button type="submit" className={styles.primaryButton} disabled={simulationSubmitting}>
                  {simulationSubmitting ? '仿真中...' : '执行同步仿真'}
                </button>
              </form>
            </section>

            <section className={styles.panel}>
              <h3>仿真模板与结果</h3>
              <div className={styles.templateList}>
                {simulationTemplates.length === 0 ? <div className={styles.emptyState}>暂无 Simulation 模板</div> : null}
                {simulationTemplates.map((item) => (
                  <div key={item.template_id} className={styles.templateCard}>
                    <strong>{item.name}</strong>
                    <span>{item.template_id}</span>
                    <small>{item.enabled ? '启用' : '禁用'}</small>
                  </div>
                ))}
              </div>
              {latestEstimate ? (
                <div className={styles.resultPanel}>
                  <h4>最近一次仿真</h4>
                  <div className={styles.resultRow}><span>Sim Run</span><strong>{latestEstimate.sim_run_id}</strong></div>
                  <div className={styles.resultRow}><span>Exec Plan</span><strong>{latestEstimate.exec_plan_id ?? '-'}</strong></div>
                  <div className={styles.resultRow}>
                    <span>Expected Value</span>
                    <strong>{toText(latestEstimate.summary?.ev_pnl ?? latestEstimate.summary?.expected_value ?? '-')}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>P(loss)</span>
                    <strong>{toText(latestEstimate.summary?.p_loss ?? '-')}</strong>
                  </div>
                  <div className={styles.resultRow}>
                    <span>订单建议</span>
                    <strong>{toText((latestEstimate.recommendations?.suggested_exec_plan as Record<string, unknown> | undefined)?.order_type ?? '-')}</strong>
                  </div>
                  {latestRunResult ? (
                    <div className={styles.resultRow}><span>Run Status</span><strong>{latestRunResult.status}</strong></div>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>
        </section>
      ) : null}

      {activeTab === 'dry-run' ? (
        <section className={styles.section}>
          <section className={styles.panel}>
            <h3>Dry-Run / Live 对比</h3>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>Symbol</th>
                  <th>Decision Trace</th>
                  <th>Sim Run</th>
                  <th>Exec Plan</th>
                  <th>模式</th>
                  <th>订单状态</th>
                  <th>EV</th>
                  <th>P(loss)</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className={styles.emptyCell}>暂无可对比样本</td>
                  </tr>
                ) : null}
                {comparisonRows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.timestamp}</td>
                    <td>{row.symbol}</td>
                    <td>{row.decisionTraceId}</td>
                    <td>{row.simRunId}</td>
                    <td>{row.execPlanId}</td>
                    <td>{row.dryRun ? 'Dry-Run' : 'Live'}</td>
                    <td>{row.orderStatus}</td>
                    <td>{row.expectedValue}</td>
                    <td>{row.lossProb}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </section>
      ) : null}

      {activeTab === 'legacy' ? (
        <section className={styles.section}>
          <div className={styles.legacyHint}>
            当前标签页保留原有 Exit Engine 页面，用于兼容现有操作流；新的统一工作台入口仍然是本页。
          </div>
          <LegacyExitEnginePage />
        </section>
      ) : null}
    </div>
  );
}

export default ExitSimulationWorkspacePage;
