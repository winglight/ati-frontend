import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { dump as dumpYaml, load as loadYaml } from 'js-yaml';
import Modal from './Modal';
import {
  fetchSpecDeployment,
  fetchSpecVersionBundle,
  fetchSpecDeploymentPerformance,
  fetchSpecRuntimeLogGroups,
  saveSpecVersionBundle,
  startSpecDeployment,
  stopSpecDeployment,
  updateSpecDeployment,
  type SpecStrategyDocument,
  type SpecDeploymentSummary,
  type SpecPerformanceDetailResponse,
  type SpecRuntimeEventSummary
} from '@services/specApi';
import { useAppSelector } from '@store/hooks';
import { formatTimestamp } from '@features/strategies/components/formatTimestamp';
import { resolveRuntimeOverrideDefaults } from '@utils/specRuntimeDefaults';
import { subscribeWebSocket } from '@services/websocketHub';
import styles from './SpecStrategyDetailModal.module.css';

type SpecStrategySelection = {
  deployment: SpecDeploymentSummary;
  packageSummary: { name: string; packageKey: string } | null;
  displayName: string;
  symbol: string;
  orderKeys: string[];
};

interface SpecStrategyDetailModalProps {
  open: boolean;
  strategy: SpecStrategySelection | null;
  dailyStats: { dailyPnl: number | null; dailyTrades: number | null };
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onDeploymentUpdated: (deployment: SpecDeploymentSummary) => void;
}

type EditableField = 'symbol' | 'runtimeProfile' | 'runtimeOverride' | 'quantity';
type LogGroupKey = 'subscription' | 'processing' | 'signal' | 'risk' | 'order';

type LogGroup = {
  key: LogGroupKey;
  title: string;
  empty: string;
  events: SpecRuntimeEventSummary[];
};

type RuntimeLogGroups = Record<LogGroupKey, SpecRuntimeEventSummary[]>;

type OverviewRow = {
  label: string;
  value: string;
  field?: EditableField;
};

const SPEC_RUNTIME_PROFILE_OPTIONS = ['strategy-spec-service-default'];
const DEFAULT_RUNTIME_PROFILE = 'strategy-spec-service-default';
const DEFAULT_RUNTIME_FAMILY = 'strategy-spec-service';
const LEGACY_RUNTIME_PROFILE = 'local-spec-runtime-0.1';
const LOG_GROUP_LIMIT = 4;
const ORDER_ROW_LIMIT = 12;
const DAY_ROW_LIMIT = 6;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isSpecStrategyDocument = (value: unknown): value is SpecStrategyDocument => {
  if (!isRecord(value)) {
    return false;
  }
  const metadata = value.metadata;
  return (
    typeof value.apiVersion === 'string' &&
    value.kind === 'StrategySpec' &&
    isRecord(metadata) &&
    typeof metadata.workflowId === 'string' &&
    typeof metadata.name === 'string' &&
    typeof metadata.schemaVersion === 'string'
  );
};

const formatRuntimeProfileLabel = (value?: string | null): string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  const profileKey =
    !normalized || normalized === LEGACY_RUNTIME_PROFILE ? DEFAULT_RUNTIME_PROFILE : normalized;
  if (profileKey === DEFAULT_RUNTIME_PROFILE) {
    return `${DEFAULT_RUNTIME_PROFILE} / ${DEFAULT_RUNTIME_FAMILY}`;
  }
  return profileKey;
};

const formatNumber = (value?: number | null, digits = 2): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
};

const formatInteger = (value?: number | null): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
};

const formatRatio = (value?: number | null): string => {
  if (value == null || Number.isNaN(value)) {
    return '—';
  }
  return `${(value * 100).toFixed(1)}%`;
};

const compactJson = (value: unknown): string => {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const describePayloadValue = (value: unknown): string => {
  if (value == null) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return compactJson(value);
};

const buildEventSummary = (event: SpecRuntimeEventSummary): string => {
  const payload = isRecord(event.payload) ? event.payload : {};
  if (event.eventType === 'subscription') {
    const symbol = describePayloadValue(payload.symbol) || '—';
    const stream = describePayloadValue(payload.stream) || 'unknown';
    const timeframe = describePayloadValue(payload.timeframe);
    return [symbol, stream, timeframe].filter(Boolean).join(' · ');
  }
  if (event.eventType === 'signal') {
    const symbol = describePayloadValue(payload.symbol) || '—';
    const action = describePayloadValue(payload.action ?? payload.side);
    const timeframe = describePayloadValue(payload.timeframe);
    return [symbol, action, timeframe].filter(Boolean).join(' · ');
  }
  if (event.eventType === 'risk') {
    const decision =
      describePayloadValue(payload.riskDecision) || describePayloadValue(payload.status) || '—';
    const symbol = describePayloadValue(payload.symbol);
    const side = describePayloadValue(payload.side);
    return [decision, symbol, side].filter(Boolean).join(' · ');
  }
  if (event.eventType === 'order') {
    const symbol = describePayloadValue(payload.symbol) || '—';
    const side = describePayloadValue(payload.side);
    const status = describePayloadValue(payload.status);
    const intentType = describePayloadValue(payload.intentType);
    return [symbol, side, status, intentType].filter(Boolean).join(' · ');
  }
  const status = describePayloadValue(payload.status);
  const reason = describePayloadValue(payload.reason);
  return [status, reason].filter(Boolean).join(' · ') || event.eventName;
};

const buildEventMeta = (event: SpecRuntimeEventSummary): string => {
  const parts = [`${event.eventScope} / ${event.eventType}`];
  if (event.nodeId) {
    parts.push(`node ${event.nodeId}`);
  }
  if (event.orderId) {
    parts.push(`order #${event.orderId}`);
  }
  if (event.positionGroupId) {
    parts.push(`pg #${event.positionGroupId}`);
  }
  if (event.traceId) {
    parts.push(event.traceId);
  }
  return parts.join(' · ');
};

const buildEventExtra = (event: SpecRuntimeEventSummary): string | null => {
  const payload = isRecord(event.payload) ? event.payload : {};
  const candidates: string[] = [];
  const reason = describePayloadValue(payload.reason);
  const topic = describePayloadValue(payload.topic);
  const quantity = describePayloadValue(payload.quantity);
  const ruleId = describePayloadValue(payload.ruleId);
  const subscriptionId = describePayloadValue(payload.subscriptionId);
  const correlationId = event.correlationId?.trim() ?? '';
  if (subscriptionId) {
    candidates.push(`sub ${subscriptionId}`);
  }
  if (quantity) {
    candidates.push(`qty ${quantity}`);
  }
  if (ruleId) {
    candidates.push(`rule ${ruleId}`);
  }
  if (topic) {
    candidates.push(topic);
  }
  if (reason) {
    candidates.push(reason);
  }
  if (correlationId) {
    candidates.push(`corr ${correlationId}`);
  }
  return candidates.length ? candidates.join(' · ') : null;
};

const createEmptyRuntimeLogGroups = (): RuntimeLogGroups => ({
  subscription: [],
  processing: [],
  signal: [],
  risk: [],
  order: []
});

const fetchRuntimeLogGroups = async (
  token: string,
  deploymentId: number
): Promise<RuntimeLogGroups> => fetchSpecRuntimeLogGroups(token, deploymentId, LOG_GROUP_LIMIT);

function SpecStrategyDetailModal({
  open,
  strategy,
  dailyStats,
  onClose,
  onRefresh,
  onDeploymentUpdated
}: SpecStrategyDetailModalProps) {
  const token = useAppSelector((state) => state.auth.token);
  const [deploymentDetail, setDeploymentDetail] = useState<SpecDeploymentSummary | null>(null);
  const [runtimeLogGroups, setRuntimeLogGroups] = useState<RuntimeLogGroups>(createEmptyRuntimeLogGroups);
  const [performance, setPerformance] = useState<SpecPerformanceDetailResponse | null>(null);
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [symbolDraft, setSymbolDraft] = useState('');
  const [runtimeProfileDraft, setRuntimeProfileDraft] = useState('');
  const [amountDraft, setAmountDraft] = useState('');
  const [runtimeOverrideDraft, setRuntimeOverrideDraft] = useState('{}');
  const [specYamlDraft, setSpecYamlDraft] = useState('');
  const [specYamlEditorOpen, setSpecYamlEditorOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deployment = deploymentDetail ?? strategy?.deployment ?? null;
  const deploymentId = deployment?.deploymentId ?? null;

  useEffect(() => {
    if (!open || !token || !strategy) {
      return;
    }
    let active = true;
    void Promise.all([
      fetchSpecDeployment(token, strategy.deployment.deploymentId),
      fetchRuntimeLogGroups(token, strategy.deployment.deploymentId),
      fetchSpecDeploymentPerformance(token, strategy.deployment.deploymentId),
      fetchSpecVersionBundle(token, strategy.deployment.versionId)
    ])
      .then(([detail, logGroups, perf, bundleResponse]) => {
        if (!active) {
          return;
        }
        const mergedRuntimeOverride = resolveRuntimeOverrideDefaults(
          bundleResponse.bundle,
          detail.runtimeOverride ?? {}
        );
        setDeploymentDetail(detail);
        setRuntimeLogGroups(logGroups);
        setPerformance(perf);
        setSymbolDraft(detail.symbolOverride ?? '');
        setRuntimeProfileDraft(detail.runtimeProfileKey);
        setAmountDraft(
          (() => {
            const runtimeOverride = mergedRuntimeOverride;
            const raw = runtimeOverride.quantity;
            return raw == null ? '' : String(raw);
          })()
        );
        setRuntimeOverrideDraft(JSON.stringify(mergedRuntimeOverride, null, 2));
        setError(null);
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 SPEC 详情失败');
      });
    return () => {
      active = false;
    };
  }, [open, strategy, token]);

  useEffect(() => {
    if (!open || !token || deploymentId == null) {
      return;
    }
    let active = true;
    const topic = 'strategy_spec.runtime';
    let subscribed = false;
    const subscription = subscribeWebSocket({
      name: `spec-runtime-${deploymentId}`,
      path: '/ws/events',
      tokenProvider: () => token,
      onOpen: () => {
        subscribed = false;
        if (subscription.send({ action: 'subscribe', topics: [topic] })) {
          subscribed = true;
        }
      },
      onMessage: (raw) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return;
        }
        const envelope = parsed as Record<string, unknown>;
        if (envelope.type !== 'event' || envelope.event !== topic) {
          return;
        }
        const payload =
          envelope.payload && typeof envelope.payload === 'object' && !Array.isArray(envelope.payload)
            ? (envelope.payload as Record<string, unknown>)
            : null;
        if (!payload || Number(payload.deploymentId) !== deploymentId) {
          return;
        }
        void Promise.all([
          fetchSpecDeployment(token, deploymentId),
          fetchRuntimeLogGroups(token, deploymentId),
          fetchSpecDeploymentPerformance(token, deploymentId)
        ])
          .then(([detail, logGroups, perf]) => {
            if (!active) {
              return;
            }
            setDeploymentDetail(detail);
            setRuntimeLogGroups(logGroups);
            setPerformance(perf);
            setError(null);
          })
          .catch((nextError) => {
            if (!active) {
              return;
            }
            setError(nextError instanceof Error ? nextError.message : '刷新 SPEC 详情失败');
          });
      }
    });
    return () => {
      active = false;
      if (subscribed) {
        subscription.send({ action: 'unsubscribe', topics: [topic] });
      }
      subscription.dispose();
    };
  }, [deploymentId, open, token]);

  useEffect(() => {
    if (!open) {
      setEditingField(null);
      setError(null);
      setBusy(null);
      setSpecYamlEditorOpen(false);
    }
  }, [open]);

  const handleSaveField = async (field: EditableField) => {
    if (!token || !deployment) {
      return;
    }
    setBusy(`save-${field}`);
    setError(null);
    try {
      const runtimeOverride =
        (() => {
          if (field === 'runtimeOverride') {
            return JSON.parse(runtimeOverrideDraft || '{}') as Record<string, unknown>;
          }
          const nextRuntimeOverride = {
            ...((deployment.runtimeOverride ?? {}) as Record<string, unknown>)
          };
          if (field === 'quantity') {
            const trimmed = amountDraft.trim();
            if (!trimmed) {
              delete nextRuntimeOverride.quantity;
            } else {
              const parsed = Number(trimmed);
              if (!Number.isFinite(parsed) || parsed <= 0) {
                throw new Error('交易数量必须是大于 0 的数字');
              }
              nextRuntimeOverride.quantity = parsed;
            }
          }
          return nextRuntimeOverride;
        })();
      const updated = await updateSpecDeployment(token, deployment.deploymentId, {
        symbolOverride: field === 'symbol' ? symbolDraft.trim() || null : deployment.symbolOverride ?? null,
        runtimeProfileKey:
          field === 'runtimeProfile' ? runtimeProfileDraft.trim() : deployment.runtimeProfileKey,
        runtimeOverride
      });
      setDeploymentDetail(updated);
      setSymbolDraft(updated.symbolOverride ?? '');
      setRuntimeProfileDraft(updated.runtimeProfileKey);
        setAmountDraft(
          (() => {
            const raw = updated.runtimeOverride?.quantity;
            return raw == null ? '' : String(raw);
          })()
        );
      setRuntimeOverrideDraft(
        JSON.stringify(
          {
            ...JSON.parse(runtimeOverrideDraft || '{}'),
            ...(updated.runtimeOverride ?? runtimeOverride)
          },
          null,
          2
        )
      );
      setEditingField(null);
      onDeploymentUpdated(updated);
      const [events, perf] = await Promise.all([
        fetchRuntimeLogGroups(token, updated.deploymentId),
        fetchSpecDeploymentPerformance(token, updated.deploymentId)
      ]);
      setRuntimeLogGroups(events);
      setPerformance(perf);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 SPEC 设置失败');
    } finally {
      setBusy(null);
    }
  };

  const handleFieldKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    field: EditableField
  ) => {
    if (event.key === 'Enter' && !(event.currentTarget instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      void handleSaveField(field);
    }
    if (event.key === 'Escape') {
      setEditingField(null);
    }
  };

  const handleToggle = async () => {
    if (!token || !deployment) {
      return;
    }
    setBusy('toggle');
    setError(null);
    try {
      const updated =
        deployment.status === 'running'
          ? await stopSpecDeployment(token, deployment.deploymentId)
          : await startSpecDeployment(token, deployment.deploymentId);
      setDeploymentDetail(updated);
      onDeploymentUpdated(updated);
      const [events, perf] = await Promise.all([
        fetchRuntimeLogGroups(token, deployment.deploymentId),
        fetchSpecDeploymentPerformance(token, deployment.deploymentId)
      ]);
      setRuntimeLogGroups(events);
      setPerformance(perf);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '更新运行状态失败');
    } finally {
      setBusy(null);
    }
  };

  const handleOpenSpecYamlEditor = async () => {
    if (!token || !deployment) {
      return;
    }
    setBusy('load-spec-yaml');
    setError(null);
    try {
      const response = await fetchSpecVersionBundle(token, deployment.versionId);
      setSpecYamlDraft(dumpYaml(response.bundle.normalizedSpec, { noRefs: true, lineWidth: 120 }).trim());
      setSpecYamlEditorOpen(true);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '加载 SPEC YAML 失败');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSpecYaml = async () => {
    if (!token || !deployment) {
      return;
    }
    setBusy('save-spec-yaml');
    setError(null);
    try {
      const parsed = loadYaml(specYamlDraft);
      if (!isSpecStrategyDocument(parsed)) {
        throw new Error('SPEC YAML 必须解析为合法的 StrategySpec 对象');
      }
      const response = await fetchSpecVersionBundle(token, deployment.versionId);
      await saveSpecVersionBundle(token, deployment.versionId, {
        ...response.bundle,
        normalizedSpec: parsed
      });
      setSpecYamlEditorOpen(false);
      await onRefresh();
      const refreshed = await fetchSpecDeployment(token, deployment.deploymentId);
      setDeploymentDetail(refreshed);
      onDeploymentUpdated(refreshed);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 SPEC YAML 失败');
    } finally {
      setBusy(null);
    }
  };

  const runtimeMeta = useMemo(() => {
    const runtimeState = deployment?.runtimeState ?? {};
    const signalNodeIds = Array.isArray(runtimeState.signalNodeIds) ? runtimeState.signalNodeIds : [];
    return {
      signalNodeCount: signalNodeIds.length,
      stageNodeCount:
        typeof runtimeState.stageNodeCount === 'number' ? runtimeState.stageNodeCount : null,
      subscriptionBindingCount:
        typeof runtimeState.subscriptionBindingCount === 'number'
          ? runtimeState.subscriptionBindingCount
          : deployment?.subscriptionBindings?.length ?? 0,
      riskRuleCount:
        typeof runtimeState.riskRuleCount === 'number' ? runtimeState.riskRuleCount : null
    };
  }, [deployment]);

  const overviewRows = useMemo<OverviewRow[]>(
    () =>
      deployment
        ? [
            {
              label: '标的',
              field: 'symbol',
              value: deployment.symbolOverride?.trim() || strategy?.symbol || '—'
            },
            {
              label: 'Runtime',
              field: 'runtimeProfile',
              value: formatRuntimeProfileLabel(deployment.runtimeProfileKey)
            },
            {
              label: '交易数量',
              field: 'quantity',
              value: amountDraft.trim() || '—'
            },
            { label: '状态', value: deployment.status || '—' },
            { label: '版本', value: deployment.versionLabel },
            { label: 'Deployment', value: `#${deployment.deploymentId}` },
            { label: 'Run ID', value: deployment.runId || '—' },
            { label: '启动时间', value: formatTimestamp(deployment.startedAt) },
            { label: '最近心跳', value: formatTimestamp(deployment.lastHeartbeatAt) }
          ]
        : [],
    [amountDraft, deployment, strategy?.symbol]
  );

  const performanceStats = useMemo(
    () => [
      { label: '日内 PnL', value: formatNumber(dailyStats.dailyPnl) },
      { label: '日内交易', value: formatInteger(dailyStats.dailyTrades) },
      { label: '累计净值', value: formatNumber(performance?.netPnl ?? null) },
      { label: 'Realized', value: formatNumber(performance?.realizedPnl ?? null) },
      { label: 'Unrealized', value: formatNumber(performance?.unrealizedPnl ?? null) },
      { label: 'Commission', value: formatNumber(performance?.commission ?? null) },
      { label: 'Trades', value: formatInteger(performance?.tradeCount ?? null) },
      { label: 'Filled', value: formatInteger(performance?.filledOrderCount ?? null) },
      { label: 'Win Rate', value: formatRatio(performance?.winRate) },
      {
        label: 'Profit Factor',
        value:
          performance?.profitFactor == null
            ? '—'
            : Number.isFinite(performance.profitFactor)
              ? formatNumber(performance.profitFactor, 2)
              : '∞'
      },
      { label: 'Max DD', value: formatNumber(performance?.maxDrawdown ?? null) },
      {
        label: '仓位组',
        value: performance
          ? `open ${performance.openPositionGroupCount} / closed ${performance.closedPositionGroupCount}`
          : '—'
      }
    ],
    [dailyStats.dailyPnl, dailyStats.dailyTrades, performance]
  );

  const subscriptionBindings = useMemo(
    () => (Array.isArray(deployment?.subscriptionBindings) ? deployment.subscriptionBindings : []),
    [deployment?.subscriptionBindings]
  );

  const logGroups = useMemo<LogGroup[]>(() => {
    return [
      {
        key: 'subscription',
        title: '数据订阅状态',
        empty: '暂无订阅日志',
        events: runtimeLogGroups.subscription
      },
      {
        key: 'processing',
        title: '运行状态 / 数据处理',
        empty: '暂无运行状态日志',
        events: runtimeLogGroups.processing
      },
      {
        key: 'signal',
        title: '交易信号',
        empty: '暂无交易信号',
        events: runtimeLogGroups.signal
      },
      {
        key: 'risk',
        title: '风控日志',
        empty: '暂无风控日志',
        events: runtimeLogGroups.risk
      },
      {
        key: 'order',
        title: '订单日志',
        empty: '暂无订单日志',
        events: runtimeLogGroups.order
      }
    ];
  }, [runtimeLogGroups]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={strategy ? `${strategy.displayName} - ${strategy.symbol}` : 'SPEC 策略详情'}
      subtitle={deployment ? `Deployment #${deployment.deploymentId} · ${deployment.versionLabel}` : 'SPEC 策略详情'}
      size="xl"
      headerActions={
        <div className={styles.headerActions}>
          <button type="button" className={styles.headerButton} onClick={() => void onRefresh()}>
            刷新
          </button>
          <button
            type="button"
            className={styles.headerButton}
            onClick={() => void handleOpenSpecYamlEditor()}
            disabled={!deployment || busy === 'load-spec-yaml' || busy === 'save-spec-yaml'}
          >
            {busy === 'load-spec-yaml' ? '加载 YAML...' : '编辑 SPEC YAML'}
          </button>
          <button
            type="button"
            className={styles.headerButtonPrimary}
            onClick={() => void handleToggle()}
            disabled={!deployment || busy === 'toggle'}
          >
            {busy === 'toggle' ? '处理中...' : deployment?.status === 'running' ? '停止' : '启动'}
          </button>
        </div>
      }
    >
      {error ? <div className={styles.errorBanner}>{error}</div> : null}
      <div className={styles.layout}>
        <section className={styles.primaryColumn}>
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>运行概览</h3>
              <span>对齐普通策略详情，使用紧凑信息表展示运行状态与绩效统计。</span>
            </div>
            <div className={styles.infoGrid}>
              <div className={styles.infoBlock}>
                <div className={styles.blockTitle}>基础信息</div>
                <div className={styles.infoTable}>
                  {overviewRows.map((row) => (
                    <div key={row.label} className={styles.infoRow}>
                      <div className={styles.infoLabel}>{row.label}</div>
                      <div className={styles.infoValue}>
                        {row.field ? (
                          editingField === row.field ? (
                            row.field === 'runtimeProfile' ? (
                              <select
                                className={styles.inlineInput}
                                value={runtimeProfileDraft}
                                autoFocus
                                onChange={(event) => setRuntimeProfileDraft(event.target.value)}
                                onBlur={() => void handleSaveField('runtimeProfile')}
                              >
                                {SPEC_RUNTIME_PROFILE_OPTIONS.map((option) => (
                                  <option key={option} value={option}>
                                    {formatRuntimeProfileLabel(option)}
                                  </option>
                                ))}
                              </select>
                            ) : row.field === 'quantity' ? (
                              <input
                                className={styles.inlineInput}
                                type="number"
                                min="0"
                                step="1"
                                value={amountDraft}
                                autoFocus
                                onChange={(event) => setAmountDraft(event.target.value)}
                                onBlur={() => void handleSaveField('quantity')}
                                onKeyDown={(event) => handleFieldKeyDown(event, 'quantity')}
                              />
                            ) : (
                              <input
                                className={styles.inlineInput}
                                value={symbolDraft}
                                autoFocus
                                onChange={(event) => setSymbolDraft(event.target.value)}
                                onBlur={() => void handleSaveField('symbol')}
                                onKeyDown={(event) => handleFieldKeyDown(event, 'symbol')}
                              />
                            )
                          ) : (
                            <button
                              type="button"
                              className={styles.inlineValueButton}
                              onDoubleClick={() => setEditingField(row.field ?? null)}
                            >
                              {row.value}
                            </button>
                          )
                        ) : (
                          row.value
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className={styles.infoBlock}>
                <div className={styles.blockTitle}>绩效统计</div>
                <div className={styles.infoTable}>
                  {performanceStats.map((item) => (
                    <div key={item.label} className={styles.infoRow}>
                      <div className={styles.infoLabel}>{item.label}</div>
                      <div className={styles.infoValue}>{item.value}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className={styles.metaStrip}>
              <span>订阅绑定：{runtimeMeta.subscriptionBindingCount}</span>
              <span>阶段节点：{runtimeMeta.stageNodeCount ?? '—'}</span>
              <span>信号节点：{runtimeMeta.signalNodeCount}</span>
              <span>风控规则：{runtimeMeta.riskRuleCount ?? '—'}</span>
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>数据订阅</h3>
              <span>直接展示当前 deployment 的订阅绑定状态，避免只看 heartbeat。</span>
            </div>
            {subscriptionBindings.length > 0 ? (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Subscription</th>
                      <th>Symbol</th>
                      <th>Stream</th>
                      <th>Timeframe</th>
                      <th>Realtime</th>
                      <th>Topic</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscriptionBindings.map((binding, index) => (
                      <tr key={`${String(binding.subscriptionId ?? index)}`}>
                        <td>{String(binding.subscriptionId ?? '—')}</td>
                        <td>{String(binding.symbol ?? '—')}</td>
                        <td>{String(binding.stream ?? '—')}</td>
                        <td>{String(binding.timeframe ?? '—')}</td>
                        <td>{binding.realtimeRequired === true ? '是' : binding.realtimeRequired === false ? '否' : '—'}</td>
                        <td className={styles.topicCell}>{String(binding.topic ?? '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.empty}>当前 deployment 暂无订阅绑定。</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>Runtime 日志</h3>
              <span>按普通策略的思路分组展示，只保留最新且有意义的日志。</span>
            </div>
            <div className={styles.logGroupGrid}>
              {logGroups.slice(0, 3).map((group) => (
                <div key={group.key} className={styles.logGroupCard}>
                  <div className={styles.logGroupHeader}>
                    <strong>{group.title}</strong>
                    <span>最新 {LOG_GROUP_LIMIT} 条</span>
                  </div>
                  {group.events.length > 0 ? (
                    <ul className={styles.logList}>
                      {group.events.map((item) => (
                        <li key={item.id} className={styles.logItem}>
                          <div className={styles.logTopRow}>
                            <span className={styles.logName}>{item.eventName}</span>
                            <span className={styles.logSeverity}>{item.severity}</span>
                          </div>
                          <div className={styles.logSummary}>{buildEventSummary(item)}</div>
                          <div className={styles.logMeta}>{buildEventMeta(item)}</div>
                          <div className={styles.logMeta}>{formatTimestamp(item.occurredAt)}</div>
                          {buildEventExtra(item) ? (
                            <div className={styles.logExtra}>{buildEventExtra(item)}</div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className={styles.emptyCompact}>{group.empty}</div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </section>

        <section className={styles.sideColumn}>
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>风控日志</h3>
              <span>与普通策略一致单独成组，过滤掉无意义心跳。</span>
            </div>
            {logGroups.find((item) => item.key === 'risk')?.events.length ? (
              <ul className={styles.logList}>
                {logGroups
                  .find((item) => item.key === 'risk')
                  ?.events.map((item) => (
                    <li key={item.id} className={styles.logItem}>
                      <div className={styles.logTopRow}>
                        <span className={styles.logName}>{item.eventName}</span>
                        <span className={styles.logSeverity}>{item.severity}</span>
                      </div>
                      <div className={styles.logSummary}>{buildEventSummary(item)}</div>
                      <div className={styles.logMeta}>{buildEventMeta(item)}</div>
                      <div className={styles.logMeta}>{formatTimestamp(item.occurredAt)}</div>
                      {buildEventExtra(item) ? (
                        <div className={styles.logExtra}>{buildEventExtra(item)}</div>
                      ) : null}
                    </li>
                  ))}
              </ul>
            ) : (
              <div className={styles.empty}>暂无风控日志。</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>订单列表</h3>
              <span>保留真实关联订单，样式改为紧凑表格。</span>
            </div>
            {performance && performance.recentOrders.length > 0 ? (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th>Status</th>
                      <th>Qty</th>
                      <th>Avg Px</th>
                      <th>PnL</th>
                      <th>Executed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {performance.recentOrders.slice(0, ORDER_ROW_LIMIT).map((order) => (
                      <tr key={order.orderId}>
                        <td>{order.orderId}</td>
                        <td>{order.symbol}</td>
                        <td>{order.side ?? '—'}</td>
                        <td>{order.status ?? '—'}</td>
                        <td>{formatInteger(order.filledQuantity ?? order.quantity ?? null)}</td>
                        <td>{formatNumber(order.avgFillPrice ?? null)}</td>
                        <td>{formatNumber(order.realizedPnl ?? order.unrealizedPnl ?? null)}</td>
                        <td>{formatTimestamp(order.executedAt ?? order.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.empty}>当前 deployment 还没有关联订单。</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>订单日志</h3>
              <span>展示最新订单事件，不与 runtime 心跳混在一起。</span>
            </div>
            {logGroups.find((item) => item.key === 'order')?.events.length ? (
              <ul className={styles.logList}>
                {logGroups
                  .find((item) => item.key === 'order')
                  ?.events.map((item) => (
                    <li key={item.id} className={styles.logItem}>
                      <div className={styles.logTopRow}>
                        <span className={styles.logName}>{item.eventName}</span>
                        <span className={styles.logSeverity}>{item.severity}</span>
                      </div>
                      <div className={styles.logSummary}>{buildEventSummary(item)}</div>
                      <div className={styles.logMeta}>{buildEventMeta(item)}</div>
                      <div className={styles.logMeta}>{formatTimestamp(item.occurredAt)}</div>
                      {buildEventExtra(item) ? (
                        <div className={styles.logExtra}>{buildEventExtra(item)}</div>
                      ) : null}
                    </li>
                  ))}
              </ul>
            ) : (
              <div className={styles.empty}>暂无订单日志。</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>按日绩效</h3>
              <span>补回普通策略详情里应有的绩效视角。</span>
            </div>
            {performance?.byDay.length ? (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Trades</th>
                      <th>Net PnL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {performance.byDay
                      .slice(-DAY_ROW_LIMIT)
                      .reverse()
                      .map((day) => (
                        <tr key={day.date}>
                          <td>{day.date}</td>
                          <td>{day.tradeCount}</td>
                          <td>{formatNumber(day.netPnl)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.empty}>暂无按日绩效。</div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>Runtime Override</h3>
              <span>双击编辑 runtime 参数。</span>
            </div>
            <div className={styles.editorCard}>
              {editingField === 'runtimeOverride' ? (
                <textarea
                  className={styles.textarea}
                  value={runtimeOverrideDraft}
                  autoFocus
                  onChange={(event) => setRuntimeOverrideDraft(event.target.value)}
                  onBlur={() => void handleSaveField('runtimeOverride')}
                  onKeyDown={(event) => handleFieldKeyDown(event, 'runtimeOverride')}
                />
              ) : (
                <pre className={styles.pre} onDoubleClick={() => setEditingField('runtimeOverride')}>
                  {runtimeOverrideDraft}
                </pre>
              )}
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3>SPEC YAML</h3>
              <span>本地直接编辑 normalized spec；保存后会更新当前 version。</span>
            </div>
            {specYamlEditorOpen ? (
              <div className={styles.editorCard}>
                <textarea
                  className={styles.textarea}
                  value={specYamlDraft}
                  onChange={(event) => setSpecYamlDraft(event.target.value)}
                />
                <div className={styles.headerActions}>
                  <button
                    type="button"
                    className={styles.headerButton}
                    onClick={() => setSpecYamlEditorOpen(false)}
                    disabled={busy === 'save-spec-yaml'}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className={styles.headerButtonPrimary}
                    onClick={() => void handleSaveSpecYaml()}
                    disabled={busy === 'save-spec-yaml' || !specYamlDraft.trim()}
                  >
                    {busy === 'save-spec-yaml' ? '保存中...' : '保存 YAML'}
                  </button>
                </div>
              </div>
            ) : (
              <div className={styles.empty}>点击顶部“编辑 SPEC YAML”即可在本地修改 symbol、时间范围和节点配置。</div>
            )}
          </section>
        </section>
      </div>
    </Modal>
  );
}

export default SpecStrategyDetailModal;
