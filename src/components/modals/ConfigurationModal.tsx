import { useEffect, useState } from 'react';
import Modal from './Modal';
import styles from './ConfigurationModal.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadServiceStatuses, loadSystemInfo } from '@store/thunks/system';
import { useTranslation } from '@i18n';
import type { GlobalRiskSettingsPayload } from '@services/riskApi';
import { fetchGlobalRiskSettings, saveGlobalRiskSettings } from '@services/riskApi';
import {
  fetchRuntimeStatus,
  shutdownRuntime,
  startIbGateway,
  stopIbGateway
} from '@services/systemApi';
import {
  fetchLlmConfig,
  fetchLlmTemplates,
  saveLlmConfig,
  saveLlmTemplates,
  type LlmProviderConfig,
  type LlmPromptTemplate
} from '@services/llmApi';
import {
  fetchDomGuardrailsConfig,
  saveDomGuardrailsConfig,
  type DomGuardrailsConfig
} from '@services/guardrailsApi';

interface ConfigurationModalProps {
  open: boolean;
  onClose: () => void;
}

const DEFAULT_LLM_CONFIG: LlmProviderConfig = {
  url: '',
  token: '',
  model: 'gpt-4o-mini',
  timeout_seconds: 90,
  is_new_session: true
};

const DEFAULT_DOM_GUARDRAILS_CONFIG: DomGuardrailsConfig = {
  dom_guardrails_dom_enabled: true,
  dom_guardrails_candle_enabled: false,
  dom_guardrails_entry_enabled: true,
  dom_guardrails_entry_timezone: 'America/New_York',
  dom_guardrails_entry_windows: ['07:00-16:00'],
  dom_guardrails_min_entry_vol_ticks: 0.8,
  dom_guardrails_max_spread_ticks: 2.0,
  dom_guardrails_min_total_depth: 0,
  dom_guardrails_manual_enabled: true,
  dom_guardrails_manual_cooldown_seconds: 300,
  dom_guardrails_post_exit_cooldown_seconds: 30,
  dom_guardrails_data_quality_enabled: true,
  dom_guardrails_block_on_dq_red: true,
  dom_guardrails_adaptive_sltp_enabled: true,
  dom_guardrails_adaptive_sltp_k_sl: 2.0,
  dom_guardrails_adaptive_sltp_min_sl_ticks: 4.0,
  dom_guardrails_adaptive_sltp_max_sl_ticks: 40.0,
  dom_guardrails_adaptive_rr: 2.0,
  dom_guardrails_progress_enabled: true,
  dom_guardrails_progress_min_hold_seconds: 120,
  dom_guardrails_progress_grace_seconds: 30,
  dom_guardrails_progress_min_ticks: 2,
  dom_guardrails_progress_max_hold_seconds: 300,
  dom_guardrails_partial_tp_enabled: true,
  dom_guardrails_partial_tp_levels_r: [1.0, 2.0],
  dom_guardrails_partial_tp_fractions: [0.5, 0.5],
  dom_guardrails_intent_enabled: true
};

const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
};

// 已移除服务状态面板，状态文案函数不再需要

function ConfigurationModal({ open, onClose }: ConfigurationModalProps) {
  const dispatch = useAppDispatch();
  const systemState = useAppSelector((state) => state.system);
  const { info, infoStatus, servicesStatus, infoUpdatedAt, servicesUpdatedAt } = systemState;
  const token = useAppSelector((s) => s.auth.token);
  const { t } = useTranslation();

  const [globalRiskLoading, setGlobalRiskLoading] = useState(false);
  const [globalRiskSaving, setGlobalRiskSaving] = useState(false);
  const [globalRiskForm, setGlobalRiskForm] = useState<GlobalRiskSettingsPayload>({
    max_drawdown_ratio: 0.05,
    max_loss_streak_trades: 3,
    consecutive_loss_days_threshold: 2,
    halt_duration_days: 1
  });
  const [llmLoading, setLlmLoading] = useState(false);
  const [llmSaving, setLlmSaving] = useState(false);
  const [llmConfigForm, setLlmConfigForm] = useState<LlmProviderConfig>(
    DEFAULT_LLM_CONFIG
  );
  const [llmUpdatedAt, setLlmUpdatedAt] = useState<string | null>(null);
  const [llmTemplates, setLlmTemplates] = useState<LlmPromptTemplate[]>([]);
  const [guardrailsLoading, setGuardrailsLoading] = useState(false);
  const [guardrailsSaving, setGuardrailsSaving] = useState(false);
  const [guardrailsUpdatedAt, setGuardrailsUpdatedAt] = useState<string | null>(null);
  const [guardrailsForm, setGuardrailsForm] = useState<DomGuardrailsConfig>(
    DEFAULT_DOM_GUARDRAILS_CONFIG
  );
  const [runtimeLoading, setRuntimeLoading] = useState(false);
  const [runtimeActionLoading, setRuntimeActionLoading] = useState(false);
  const [runtimeStatus, setRuntimeStatus] = useState<{
    app: { running: boolean | null } | null;
    ibGateway: { running: boolean | null } | null;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setRuntimeLoading(true);
    fetchRuntimeStatus()
      .then((status) => {
        setRuntimeStatus({
          app: { running: status.app.running },
          ibGateway: { running: status.ibGateway.running }
        });
      })
      .catch(() => {
        setRuntimeStatus(null);
      })
      .finally(() => setRuntimeLoading(false));
    if (infoStatus === 'idle') {
      void dispatch(loadSystemInfo());
    }
    if (servicesStatus === 'idle') {
      void dispatch(loadServiceStatuses());
    }
    if (token) {
      setGlobalRiskLoading(true);
      fetchGlobalRiskSettings(token)
        .then((settings) => setGlobalRiskForm(settings))
        .catch(() => {})
        .finally(() => setGlobalRiskLoading(false));

      setGuardrailsLoading(true);
      fetchDomGuardrailsConfig(token)
        .then((response) => {
          setGuardrailsForm({ ...DEFAULT_DOM_GUARDRAILS_CONFIG, ...(response.config ?? {}) });
          setGuardrailsUpdatedAt(response.updated_at ?? null);
        })
        .catch(() => {
          setGuardrailsForm(DEFAULT_DOM_GUARDRAILS_CONFIG);
          setGuardrailsUpdatedAt(null);
        })
        .finally(() => setGuardrailsLoading(false));

      setLlmLoading(true);
      Promise.all([fetchLlmConfig(token), fetchLlmTemplates(token)])
        .then(([configResponse, templatesResponse]) => {
          setLlmConfigForm({
            ...DEFAULT_LLM_CONFIG,
            ...(configResponse.config ?? {})
          });
          setLlmTemplates(templatesResponse.templates ?? []);
          setLlmUpdatedAt(configResponse.updated_at ?? templatesResponse.updated_at ?? null);
        })
        .catch(() => {
          setLlmConfigForm(DEFAULT_LLM_CONFIG);
          setLlmTemplates([]);
          setLlmUpdatedAt(null);
        })
        .finally(() => setLlmLoading(false));
    }
  }, [dispatch, infoStatus, servicesStatus, open, token]);

  // 左侧操作与服务状态面板已移除，此处无需刷新按钮状态

  const infoItems = [
    { label: t('settings.info.name'), value: info?.name ?? '—' },
    { label: t('settings.info.version'), value: info?.version ?? '—' },
    { label: t('settings.info.debug'), value: info?.debug ? t('common.on') : t('common.off') },
    {
      label: t('settings.info.openapi'),
      value: info?.openapiUrl ? (
        <a className={styles.link} href={info.openapiUrl} target="_blank" rel="noreferrer">
          {info.openapiUrl}
        </a>
      ) : (
        '—'
      )
    },
    {
      label: t('settings.info.swagger'),
      value: info?.docsUrl ? (
        <a className={styles.link} href={info.docsUrl} target="_blank" rel="noreferrer">
          {info.docsUrl}
        </a>
      ) : (
        '—'
      )
    },
    {
      label: t('settings.info.redoc'),
      value: info?.redocUrl ? (
        <a className={styles.link} href={info.redocUrl} target="_blank" rel="noreferrer">
          {info.redocUrl}
        </a>
      ) : (
        '—'
      )
    },
    { label: t('settings.info.last_updated'), value: formatTimestamp(infoUpdatedAt ?? info?.timestamp ?? null) }
  ];

  const updateGlobalRisk = (patch: Partial<GlobalRiskSettingsPayload>) => {
    setGlobalRiskForm((prev) => ({ ...prev, ...patch }));
  };

  const saveGlobalRisk = async () => {
    if (!token) return;
    setGlobalRiskSaving(true);
    try {
      const saved = await saveGlobalRiskSettings(token, globalRiskForm);
      setGlobalRiskForm(saved);
    } finally {
      setGlobalRiskSaving(false);
    }
  };

  const updateLlmConfig = (patch: Partial<LlmProviderConfig>) => {
    setLlmConfigForm((prev) => ({ ...prev, ...patch }));
  };

  const updateGuardrails = (patch: Partial<DomGuardrailsConfig>) => {
    setGuardrailsForm((prev) => ({ ...prev, ...patch }));
  };

  const saveGuardrails = async () => {
    if (!token) return;
    setGuardrailsSaving(true);
    try {
      const response = await saveDomGuardrailsConfig(token, guardrailsForm);
      setGuardrailsForm({ ...DEFAULT_DOM_GUARDRAILS_CONFIG, ...(response.config ?? {}) });
      setGuardrailsUpdatedAt(response.updated_at ?? null);
    } finally {
      setGuardrailsSaving(false);
    }
  };

  const refreshRuntimeStatus = async () => {
    setRuntimeLoading(true);
    try {
      const status = await fetchRuntimeStatus();
      setRuntimeStatus({
        app: { running: status.app.running },
        ibGateway: { running: status.ibGateway.running }
      });
    } catch (_error) {
      setRuntimeStatus(null);
    } finally {
      setRuntimeLoading(false);
    }
  };

  const toggleIbGateway = async () => {
    if (runtimeActionLoading) return;
    setRuntimeActionLoading(true);
    try {
      if (runtimeStatus?.ibGateway?.running) {
        await stopIbGateway();
      } else {
        await startIbGateway();
      }
    } finally {
      setRuntimeActionLoading(false);
      void refreshRuntimeStatus();
    }
  };

  const handleShutdown = async () => {
    if (runtimeActionLoading) return;
    setRuntimeActionLoading(true);
    try {
      await shutdownRuntime();
    } finally {
      setRuntimeActionLoading(false);
      void refreshRuntimeStatus();
    }
  };

  const saveLlm = async () => {
    if (!token) return;
    setLlmSaving(true);
    try {
      const [configResponse, templateResponse] = await Promise.all([
        saveLlmConfig(token, llmConfigForm),
        saveLlmTemplates(token, llmTemplates)
      ]);
      setLlmConfigForm({
        ...DEFAULT_LLM_CONFIG,
        ...(configResponse.config ?? llmConfigForm)
      });
      setLlmTemplates(templateResponse.templates ?? llmTemplates);
      setLlmUpdatedAt(configResponse.updated_at ?? templateResponse.updated_at ?? null);
    } finally {
      setLlmSaving(false);
    }
  };

  const appRunning = runtimeStatus?.app?.running;
  const showRuntimeActions = appRunning !== false;
  const ibGatewayRunning =
    typeof runtimeStatus?.ibGateway?.running === 'boolean'
      ? runtimeStatus.ibGateway.running
      : null;
  const ibGatewayReady = ibGatewayRunning !== null;
  const ibGatewayLabel = runtimeLoading
    ? '加载中…'
    : ibGatewayReady
      ? ibGatewayRunning
        ? '关闭 IB Gateway'
        : '开启 IB Gateway'
      : 'IB Gateway 状态未知';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('modals.configuration.title')}
      subtitle={t('modals.configuration.subtitle')}
      size="lg"
    >
      <div className={styles.container}>
        <div className={styles.section}>
          <div className={styles.sectionTitle}>{t('modals.configuration.system.title')}</div>
          <div className={styles.sectionSubtitle}>
            {t('modals.configuration.system.last_refresh_prefix')}{formatTimestamp(infoUpdatedAt ?? null)} · {t('modals.configuration.system.services_refresh_prefix')}{formatTimestamp(servicesUpdatedAt ?? null)}
          </div>
          <div className={styles.infoGrid}>
            {infoItems.map((item) => (
              <div key={item.label} className={styles.infoCard}>
                <span className={styles.infoLabel}>{item.label}</span>
                <span>{item.value}</span>
              </div>
            ))}
          </div>
          {showRuntimeActions ? (
            <div className={styles.actions}>
              <button
                className={styles.actionButton}
                disabled={runtimeLoading || runtimeActionLoading || !ibGatewayReady}
                onClick={toggleIbGateway}
              >
                {ibGatewayLabel}
              </button>
              <button
                className={`${styles.actionButton} ${styles.dangerButton}`}
                disabled={runtimeLoading || runtimeActionLoading}
                onClick={handleShutdown}
              >
                {runtimeActionLoading ? '执行中…' : '关机'}
              </button>
            </div>
          ) : null}
        </div>
        <div className={styles.section}>
          <div className={styles.sectionTitle}>全局风控设置</div>
          <div className={styles.sectionSubtitle}>账户级交易熔断配置（当日停止与全局暂停）</div>
          <div className={styles.infoGrid}>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>账户最大回撤比例 (%)</span>
              <input
                type="number"
                min={0}
                step={0.01}
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.max_drawdown_ratio * 100}
                onChange={(e) => updateGlobalRisk({ max_drawdown_ratio: Math.max(0, Number(e.target.value)) / 100 })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>连续亏损数量 (笔)</span>
              <input
                type="number"
                min={1}
                step={1}
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.max_loss_streak_trades}
                onChange={(e) => updateGlobalRisk({ max_loss_streak_trades: Math.max(1, Math.floor(Number(e.target.value))) })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>连续亏损天数 (天)</span>
              <input
                type="number"
                min={1}
                step={1}
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.consecutive_loss_days_threshold}
                onChange={(e) => updateGlobalRisk({ consecutive_loss_days_threshold: Math.max(1, Math.floor(Number(e.target.value))) })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>停止交易时长 (天)</span>
              <input
                type="number"
                min={1}
                step={1}
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.halt_duration_days}
                onChange={(e) => updateGlobalRisk({ halt_duration_days: Math.max(1, Math.floor(Number(e.target.value))) })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>单笔最大允许亏损 (Hard Cap)</span>
              <input
                type="number"
                min={0}
                step={1}
                placeholder="不限制"
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.single_trade_max_loss ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  updateGlobalRisk({ single_trade_max_loss: val ? Number(val) : null });
                }}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>日内最大亏损停手 (金额)</span>
              <input
                type="number"
                min={0}
                step={1}
                placeholder="不限制"
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.daily_max_loss ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  updateGlobalRisk({ daily_max_loss: val ? Number(val) : null });
                }}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>周末/例行停盘前强制平仓</span>
              <input
                type="checkbox"
                disabled={globalRiskLoading || globalRiskSaving}
                checked={globalRiskForm.weekend_force_close ?? false}
                onChange={(e) => updateGlobalRisk({ weekend_force_close: e.target.checked })}
              />
            </div>
          </div>
          <div className={styles.actions}>
            <button className={styles.actionButton} disabled={globalRiskSaving} onClick={saveGlobalRisk}>保存</button>
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionTitle}>开仓 Guardrail（系统级）</div>
          <div className={styles.sectionSubtitle}>
            DOM/Candle 开仓限制参数。上次更新：{formatTimestamp(guardrailsUpdatedAt)}
          </div>
          <div className={styles.infoGrid}>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>DOM 策略 Guardrail 开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_dom_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_dom_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Candle 策略 Guardrail 开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_candle_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_candle_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>开仓拦截开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_entry_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_entry_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>时区</span>
              <input
                className={styles.input}
                value={guardrailsForm.dom_guardrails_entry_timezone}
                disabled={guardrailsLoading || guardrailsSaving}
                onChange={(e) => updateGuardrails({ dom_guardrails_entry_timezone: e.target.value })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>允许时间窗（逗号分隔）</span>
              <input
                className={styles.input}
                value={guardrailsForm.dom_guardrails_entry_windows.join(',')}
                disabled={guardrailsLoading || guardrailsSaving}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_entry_windows: e.target.value
                      .split(',')
                      .map((item) => item.trim())
                      .filter(Boolean)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>最小波动阈值（ticks）</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_min_entry_vol_ticks}
                onChange={(e) =>
                  updateGuardrails({ dom_guardrails_min_entry_vol_ticks: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>最大点差（ticks）</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_max_spread_ticks}
                onChange={(e) =>
                  updateGuardrails({ dom_guardrails_max_spread_ticks: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>最小总深度</span>
              <input
                type="number"
                min={0}
                step={1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_min_total_depth}
                onChange={(e) =>
                  updateGuardrails({ dom_guardrails_min_total_depth: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>人工干预锁定开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_manual_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_manual_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>人工冷却秒数</span>
              <input
                type="number"
                min={0}
                step={1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_manual_cooldown_seconds}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_manual_cooldown_seconds: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>退出后冷却秒数</span>
              <input
                type="number"
                min={0}
                step={1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_post_exit_cooldown_seconds}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_post_exit_cooldown_seconds: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>数据质量拦截开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_data_quality_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_data_quality_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>DQ=RED 时拦截</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_block_on_dq_red}
                onChange={(e) => updateGuardrails({ dom_guardrails_block_on_dq_red: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Adaptive SLTP 开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_adaptive_sltp_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_adaptive_sltp_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Adaptive K_SL</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_adaptive_sltp_k_sl}
                onChange={(e) =>
                  updateGuardrails({ dom_guardrails_adaptive_sltp_k_sl: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Adaptive 最小 SL ticks</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_adaptive_sltp_min_sl_ticks}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_adaptive_sltp_min_sl_ticks: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Adaptive 最大 SL ticks</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_adaptive_sltp_max_sl_ticks}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_adaptive_sltp_max_sl_ticks: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Adaptive RR</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_adaptive_rr}
                onChange={(e) =>
                  updateGuardrails({ dom_guardrails_adaptive_rr: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Progress 开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_progress_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_progress_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Progress 最小持仓秒数</span>
              <input
                type="number"
                min={0}
                step={1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_progress_min_hold_seconds}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_progress_min_hold_seconds: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Progress Grace 秒数</span>
              <input
                type="number"
                min={0}
                step={1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_progress_grace_seconds}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_progress_grace_seconds: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Progress 最小 ticks</span>
              <input
                type="number"
                min={0}
                step={0.1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_progress_min_ticks}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_progress_min_ticks: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Progress 最大持仓秒数</span>
              <input
                type="number"
                min={0}
                step={1}
                disabled={guardrailsLoading || guardrailsSaving}
                value={guardrailsForm.dom_guardrails_progress_max_hold_seconds}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_progress_max_hold_seconds: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Partial TP 开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_partial_tp_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_partial_tp_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Partial TP Levels R（逗号分隔）</span>
              <input
                className={styles.input}
                value={guardrailsForm.dom_guardrails_partial_tp_levels_r.join(',')}
                disabled={guardrailsLoading || guardrailsSaving}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_partial_tp_levels_r: e.target.value
                      .split(',')
                      .map((item) => Number(item.trim()))
                      .filter((item) => Number.isFinite(item))
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Partial TP Fractions（逗号分隔）</span>
              <input
                className={styles.input}
                value={guardrailsForm.dom_guardrails_partial_tp_fractions.join(',')}
                disabled={guardrailsLoading || guardrailsSaving}
                onChange={(e) =>
                  updateGuardrails({
                    dom_guardrails_partial_tp_fractions: e.target.value
                      .split(',')
                      .map((item) => Number(item.trim()))
                      .filter((item) => Number.isFinite(item))
                  })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Intent Command 开关</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_intent_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_intent_enabled: e.target.checked })}
              />
            </div>
          </div>
          <div className={styles.actions}>
            <button className={styles.actionButton} disabled={guardrailsSaving} onClick={saveGuardrails}>
              {guardrailsSaving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionTitle}>统一 LLM 配置与模板</div>
          <div className={styles.sectionSubtitle}>
            Screener 与复盘共享该配置。上次更新：{formatTimestamp(llmUpdatedAt)}
          </div>
          <div className={styles.infoGrid}>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>API URL</span>
              <input
                className={styles.input}
                value={llmConfigForm.url}
                disabled={llmLoading || llmSaving}
                onChange={(event) => updateLlmConfig({ url: event.target.value })}
                placeholder="http://localhost:8000/chat"
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Token</span>
              <input
                className={styles.input}
                value={llmConfigForm.token}
                disabled={llmLoading || llmSaving}
                onChange={(event) => updateLlmConfig({ token: event.target.value })}
                placeholder="Bearer Token"
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>Model</span>
              <input
                className={styles.input}
                value={llmConfigForm.model}
                disabled={llmLoading || llmSaving}
                onChange={(event) => updateLlmConfig({ model: event.target.value })}
                placeholder="gpt-4o-mini"
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>超时（秒）</span>
              <input
                type="number"
                min={1}
                max={600}
                className={styles.input}
                value={llmConfigForm.timeout_seconds}
                disabled={llmLoading || llmSaving}
                onChange={(event) =>
                  updateLlmConfig({ timeout_seconds: Math.max(1, Number(event.target.value) || 90) })
                }
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>每次新会话</span>
              <input
                type="checkbox"
                checked={llmConfigForm.is_new_session}
                disabled={llmLoading || llmSaving}
                onChange={(event) => updateLlmConfig({ is_new_session: event.target.checked })}
              />
            </div>
          </div>
          <div className={styles.infoGrid}>
            {llmTemplates.map((item, index) => (
              <div className={styles.infoCard} key={`${item.id}-${index}`}>
                <span className={styles.infoLabel}>模板 {item.id}</span>
                <input
                  className={styles.input}
                  value={item.module}
                  disabled={llmLoading || llmSaving}
                  onChange={(event) =>
                    setLlmTemplates((prev) =>
                      prev.map((entry, idx) =>
                        idx === index ? { ...entry, module: event.target.value } : entry
                      )
                    )
                  }
                  placeholder="module"
                />
                <input
                  className={styles.input}
                  value={item.name}
                  disabled={llmLoading || llmSaving}
                  onChange={(event) =>
                    setLlmTemplates((prev) =>
                      prev.map((entry, idx) =>
                        idx === index ? { ...entry, name: event.target.value } : entry
                      )
                    )
                  }
                  placeholder="模板名称"
                />
                <textarea
                  className={styles.input}
                  value={item.template}
                  disabled={llmLoading || llmSaving}
                  onChange={(event) =>
                    setLlmTemplates((prev) =>
                      prev.map((entry, idx) =>
                        idx === index ? { ...entry, template: event.target.value } : entry
                      )
                    )
                  }
                  placeholder="Prompt 模板"
                  rows={6}
                />
              </div>
            ))}
          </div>
          <div className={styles.actions}>
            <button className={styles.actionButton} disabled={llmSaving} onClick={saveLlm}>
              {llmSaving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default ConfigurationModal;
