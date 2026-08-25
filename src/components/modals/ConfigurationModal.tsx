import { useEffect, useState } from 'react';
import Modal from './Modal';
import styles from './ConfigurationModal.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import { loadServiceStatuses, loadSystemInfo } from '@store/thunks/system';
import { loadBrokerRuntime } from '@store/thunks/brokerRuntime';
import { useTranslation } from '@i18n';
import type { GlobalRiskSettingsPayload } from '@services/riskApi';
import { fetchGlobalRiskSettings, saveGlobalRiskSettings } from '@services/riskApi';
import {
  fetchRuntimeStatus,
  restartIbGateway,
  restartRuntime,
  shutdownRuntime,
  startIbGateway,
  stopIbGateway
} from '@services/systemApi';
import {
  fetchDomGuardrailsConfig,
  saveDomGuardrailsConfig,
  type DomGuardrailsConfig
} from '@services/guardrailsApi';
import { buildDemoModeToast } from '@utils/demoMode';

interface ConfigurationModalProps {
  open: boolean;
  onClose: () => void;
}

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
  dom_guardrails_data_quality_enabled: true,
  dom_guardrails_block_on_dq_red: true,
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
  const brokerRuntime = useAppSelector((s) => s.brokerRuntime);
  const { t, i18n } = useTranslation();
  const isEnglish = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (english: string, chinese: string) => isEnglish ? english : chinese;

  const [globalRiskLoading, setGlobalRiskLoading] = useState(false);
  const [globalRiskSaving, setGlobalRiskSaving] = useState(false);
  const [riskAdapterId, setRiskAdapterId] = useState('');
  const [globalRiskForm, setGlobalRiskForm] = useState<GlobalRiskSettingsPayload>({
    max_drawdown_ratio: 0.05,
    max_loss_streak_trades: 3,
    consecutive_loss_days_threshold: 2,
    halt_duration_days: 1
  });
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
    if (brokerRuntime.loadStatus === 'idle') {
      void dispatch(loadBrokerRuntime());
    }
    if (token) {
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
    }
  }, [brokerRuntime.loadStatus, dispatch, infoStatus, servicesStatus, open, token]);

  useEffect(() => {
    if (!open || !brokerRuntime.profiles.length) return;
    setRiskAdapterId((current) => current || brokerRuntime.activeProfileId || brokerRuntime.profiles[0].profileId);
  }, [brokerRuntime.activeProfileId, brokerRuntime.profiles, open]);

  useEffect(() => {
    if (!open || !token || !riskAdapterId) return;
    let current = true;
    setGlobalRiskLoading(true);
    fetchGlobalRiskSettings(token, riskAdapterId)
      .then((settings) => {
        if (current) setGlobalRiskForm(settings);
      })
      .catch(() => {})
      .finally(() => {
        if (current) setGlobalRiskLoading(false);
      });
    return () => {
      current = false;
    };
  }, [open, riskAdapterId, token]);

  // 左侧操作与服务状态面板已移除，此处无需刷新按钮状态

  const infoItems = [
    { label: t('settings.info.name'), value: info?.name ?? '—' },
    { label: t('settings.info.version'), value: info?.version ?? '—' },
    { label: t('settings.info.last_updated'), value: formatTimestamp(infoUpdatedAt ?? info?.timestamp ?? null) }
  ];

  const updateGlobalRisk = (patch: Partial<GlobalRiskSettingsPayload>) => {
    setGlobalRiskForm((prev) => ({ ...prev, ...patch }));
  };

  const blockDemoOperation = () => {
    dispatch(addToast(buildDemoModeToast()));
  };

  const saveGlobalRisk = async () => {
    if (info?.demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token) return;
    setGlobalRiskSaving(true);
    try {
      if (!riskAdapterId) return;
      const saved = await saveGlobalRiskSettings(token, riskAdapterId, globalRiskForm);
      setGlobalRiskForm(saved);
    } finally {
      setGlobalRiskSaving(false);
    }
  };

  const updateGuardrails = (patch: Partial<DomGuardrailsConfig>) => {
    setGuardrailsForm((prev) => ({ ...prev, ...patch }));
  };

  const saveGuardrails = async () => {
    if (info?.demoMode) {
      blockDemoOperation();
      return;
    }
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

  const getErrorMessage = (error: unknown): string => {
    if (error instanceof Error && error.message) {
      return error.message;
    }
    return l('Request failed', '请求失败');
  };

  const notifyRuntimeAction = (
    actionName: string,
    result: { succeeded: boolean; detail: string | null; statusCode: number | null }
  ) => {
    const baseMessage = result.succeeded ? `${actionName} ${l('succeeded', '成功')}` : `${actionName} ${l('failed', '失败')}`;
    const message = result.detail ? `${baseMessage}：${result.detail}` : baseMessage;
    dispatch(
      addToast({
        message,
        variant: result.succeeded ? 'success' : 'error',
        statusCode: result.statusCode ?? undefined,
        preventDuplicates: true
      })
    );
  };

  const toggleIbGateway = async () => {
    if (info?.demoMode) {
      blockDemoOperation();
      return;
    }
    if (runtimeActionLoading) return;
    setRuntimeActionLoading(true);
    try {
      if (runtimeStatus?.ibGateway?.running) {
        const result = await stopIbGateway();
        notifyRuntimeAction(l('Stop IB Gateway', '关闭 IB Gateway'), result);
      } else {
        const result = await startIbGateway();
        notifyRuntimeAction(l('Start IB Gateway', '开启 IB Gateway'), result);
      }
    } catch (error) {
      dispatch(
        addToast({
          message: `${l('IB Gateway operation failed:', 'IB Gateway 操作失败：')} ${getErrorMessage(error)}`,
          variant: 'error',
          preventDuplicates: true
        })
      );
    } finally {
      setRuntimeActionLoading(false);
      void refreshRuntimeStatus();
    }
  };

  const handleShutdown = async () => {
    if (info?.demoMode) {
      blockDemoOperation();
      return;
    }
    if (runtimeActionLoading) return;
    setRuntimeActionLoading(true);
    try {
      const result = await shutdownRuntime();
      const failedSteps = result.steps.filter((step) => !step.succeeded);
      const failedStepNames = failedSteps
        .map((step) => step.step || step.container || 'unknown')
        .join(', ');
      const failedDetail = failedSteps.map((step) => step.detail).filter(Boolean).join('；');
      const message = result.succeeded
        ? l('Shutdown succeeded', '关机成功')
        : `${l('Shutdown failed:', '关机失败：')} ${failedStepNames || l('one or more steps failed', '存在失败步骤')}${failedDetail ? ` (${failedDetail})` : ''}`;
      dispatch(
        addToast({
          message,
          variant: result.succeeded ? 'success' : 'error',
          preventDuplicates: true
        })
      );
    } catch (error) {
      dispatch(
        addToast({
          message: `${l('Shutdown failed:', '关机失败：')} ${getErrorMessage(error)}`,
          variant: 'error',
          preventDuplicates: true
        })
      );
    } finally {
      setRuntimeActionLoading(false);
      void refreshRuntimeStatus();
    }
  };

  const handleRestartIbGateway = async () => {
    if (info?.demoMode) {
      blockDemoOperation();
      return;
    }
    if (runtimeActionLoading) return;
    setRuntimeActionLoading(true);
    try {
      const result = await restartIbGateway();
      notifyRuntimeAction(l('Restart IB Gateway', '重启 IB Gateway'), result);
    } catch (error) {
      dispatch(
        addToast({
          message: `${l('Failed to restart IB Gateway:', '重启 IB Gateway 失败：')} ${getErrorMessage(error)}`,
          variant: 'error',
          preventDuplicates: true
        })
      );
    } finally {
      setRuntimeActionLoading(false);
      void refreshRuntimeStatus();
    }
  };

  const handleRestartRuntime = async () => {
    if (info?.demoMode) {
      blockDemoOperation();
      return;
    }
    if (runtimeActionLoading) return;
    setRuntimeActionLoading(true);
    try {
      const result = await restartRuntime();
      notifyRuntimeAction(l('Restart System', '重启系统'), result);
    } catch (error) {
      dispatch(
        addToast({
          message: `${l('Failed to restart system:', '重启系统失败：')} ${getErrorMessage(error)}`,
          variant: 'error',
          preventDuplicates: true
        })
      );
    } finally {
      setRuntimeActionLoading(false);
      void refreshRuntimeStatus();
    }
  };

  const appRunning = runtimeStatus?.app?.running;
  const showRuntimeActions = appRunning !== false;
  const showIbGatewayActions =
    info?.brokerAdapter.kind === 'ibkr_paper' || info?.brokerAdapter.kind === 'ib';
  const ibGatewayRunning =
    typeof runtimeStatus?.ibGateway?.running === 'boolean'
      ? runtimeStatus.ibGateway.running
      : null;
  const ibGatewayReady = ibGatewayRunning !== null;
  const ibGatewayLabel = runtimeLoading
    ? l('Loading…', '加载中…')
    : ibGatewayReady
      ? ibGatewayRunning
        ? l('Stop IB Gateway', '关闭 IB Gateway')
        : l('Start IB Gateway', '开启 IB Gateway')
      : l('IB Gateway status unknown', 'IB Gateway 状态未知');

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
              {showIbGatewayActions ? (
                <>
                  <button
                    type="button"
                    className={styles.actionButton}
                    disabled={runtimeLoading || runtimeActionLoading || !ibGatewayReady}
                    onClick={toggleIbGateway}
                  >
                    {ibGatewayLabel}
                  </button>
                  <button
                    type="button"
                    className={styles.actionButton}
                    disabled={runtimeLoading || runtimeActionLoading || !ibGatewayReady}
                    onClick={handleRestartIbGateway}
                  >
                    {runtimeActionLoading ? l('Working…', '执行中…') : l('Restart IB Gateway', '重启 IB Gateway')}
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className={styles.actionButton}
                disabled={runtimeLoading || runtimeActionLoading}
                onClick={handleRestartRuntime}
              >
                {runtimeActionLoading ? l('Working…', '执行中…') : l('Restart System', '重启系统')}
              </button>
              <button
                type="button"
                className={`${styles.actionButton} ${styles.dangerButton}`}
                disabled={runtimeLoading || runtimeActionLoading}
                onClick={handleShutdown}
              >
                {runtimeActionLoading ? l('Working…', '执行中…') : l('Shut Down', '关机')}
              </button>
            </div>
          ) : null}
        </div>
        <div className={styles.section}>
          <div className={styles.sectionTitle}>{l('Account Risk Settings', '账户风控设置')}</div>
          <div className={styles.sectionSubtitle}>{l('Account risk is stored and enforced independently for each broker adapter.', '账户风控按 Broker Adapter 独立保存和执行。')}</div>
          <div className={styles.infoGrid}>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Broker Adapter / Account', 'Broker Adapter / 交易账户')}</span>
              <select
                disabled={globalRiskLoading || globalRiskSaving || !brokerRuntime.profiles.length}
                value={riskAdapterId}
                onChange={(event) => setRiskAdapterId(event.target.value)}
              >
                {brokerRuntime.profiles.map((profile) => (
                  <option key={profile.profileId} value={profile.profileId}>
                    {profile.displayName}{profile.active ? l(' (Active)', '（当前）') : ''} · {profile.environment}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Maximum Intraday Equity Drawdown (%)', '日内账户净值最大回撤比例 (%)')}</span>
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
              <span className={styles.infoLabel}>{l('Consecutive Losing Trades', '连续亏损数量 (笔)')}</span>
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
              <span className={styles.infoLabel}>{l('Consecutive Losing Days', '连续亏损天数 (天)')}</span>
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
              <span className={styles.infoLabel}>{l('Trading Halt Duration (days)', '停止交易时长 (天)')}</span>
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
              <span className={styles.infoLabel}>{l('Maximum Loss per Trade (Hard Cap)', '单笔最大允许亏损 (Hard Cap)')}</span>
              <input
                type="number"
                min={0}
                step={1}
                placeholder={l('Unlimited', '不限制')}
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.single_trade_max_loss ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  updateGlobalRisk({ single_trade_max_loss: val ? Number(val) : null });
                }}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Daily Maximum Loss Halt (amount)', '日内最大亏损停手 (金额)')}</span>
              <input
                type="number"
                min={0}
                step={1}
                placeholder={l('Unlimited', '不限制')}
                disabled={globalRiskLoading || globalRiskSaving}
                value={globalRiskForm.daily_max_loss ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  updateGlobalRisk({ daily_max_loss: val ? Number(val) : null });
                }}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Force Close Before Weekend / Scheduled Halt', '周末/例行停盘前强制平仓')}</span>
              <input
                type="checkbox"
                disabled={globalRiskLoading || globalRiskSaving}
                checked={globalRiskForm.weekend_force_close ?? false}
                onChange={(e) => updateGlobalRisk({ weekend_force_close: e.target.checked })}
              />
            </div>
          </div>
          <div className={styles.actions}>
            <button className={styles.actionButton} disabled={globalRiskSaving || globalRiskLoading || !riskAdapterId} onClick={saveGlobalRisk}>{l('Save for this adapter', '保存到该 Adapter')}</button>
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionTitle}>{l('Entry Guardrails (System-wide)', '开仓 Guardrail（系统级）')}</div>
          <div className={styles.sectionSubtitle}>
            {l('DOM/Candle entry constraints. Last updated:', 'DOM/Candle 开仓限制参数。上次更新：')} {formatTimestamp(guardrailsUpdatedAt)}
          </div>
          <div className={styles.infoGrid}>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('DOM Strategy Guardrail', 'DOM 策略 Guardrail 开关')}</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_dom_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_dom_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Candle Strategy Guardrail', 'Candle 策略 Guardrail 开关')}</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_candle_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_candle_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Entry Blocking', '开仓拦截开关')}</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_entry_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_entry_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Timezone', '时区')}</span>
              <input
                className={styles.input}
                value={guardrailsForm.dom_guardrails_entry_timezone}
                disabled={guardrailsLoading || guardrailsSaving}
                onChange={(e) => updateGuardrails({ dom_guardrails_entry_timezone: e.target.value })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Allowed Time Windows (comma-separated)', '允许时间窗（逗号分隔）')}</span>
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
              <span className={styles.infoLabel}>{l('Minimum Volatility (ticks)', '最小波动阈值（ticks）')}</span>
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
              <span className={styles.infoLabel}>{l('Maximum Spread (ticks)', '最大点差（ticks）')}</span>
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
              <span className={styles.infoLabel}>{l('Minimum Total Depth', '最小总深度')}</span>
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
              <span className={styles.infoLabel}>{l('Manual Intervention Lock', '人工干预锁定开关')}</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_manual_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_manual_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Manual Cooldown (seconds)', '人工冷却秒数')}</span>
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
              <span className={styles.infoLabel}>{l('Data Quality Blocking', '数据质量拦截开关')}</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_data_quality_enabled}
                onChange={(e) => updateGuardrails({ dom_guardrails_data_quality_enabled: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Block When DQ=RED', 'DQ=RED 时拦截')}</span>
              <input
                type="checkbox"
                disabled={guardrailsLoading || guardrailsSaving}
                checked={guardrailsForm.dom_guardrails_block_on_dq_red}
                onChange={(e) => updateGuardrails({ dom_guardrails_block_on_dq_red: e.target.checked })}
              />
            </div>
            <div className={styles.infoCard}>
              <span className={styles.infoLabel}>{l('Intent Command', 'Intent Command 开关')}</span>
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
              {guardrailsSaving ? l('Saving…', '保存中…') : l('Save', '保存')}
            </button>
          </div>
        </div>

      </div>
    </Modal>
  );
}

export default ConfigurationModal;
