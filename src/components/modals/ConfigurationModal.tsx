import { useEffect, useState } from 'react';
import GlobalExecutionSettingsSection from './GlobalExecutionSettingsSection';
import Modal from './Modal';
import styles from './ConfigurationModal.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import { loadServiceStatuses, loadSystemInfo } from '@store/thunks/system';
import { loadBrokerRuntime } from '@store/thunks/brokerRuntime';
import { useTranslation } from '@i18n';
import {
  fetchRuntimeStatus,
  restartIbGateway,
  restartRuntime,
  shutdownRuntime,
  startIbGateway,
  stopIbGateway
} from '@services/systemApi';
import { buildDemoModeToast } from '@utils/demoMode';

interface ConfigurationModalProps {
  open: boolean;
  onClose: () => void;
}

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

  const [section, setSection] = useState<'execution' | 'runtime'>('execution');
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
    if (infoStatus === 'idle') {
      void dispatch(loadSystemInfo());
    }
    if (section === 'runtime' && servicesStatus === 'idle') {
      void dispatch(loadServiceStatuses());
    }
    if (section === 'runtime' && brokerRuntime.loadStatus === 'idle') {
      void dispatch(loadBrokerRuntime());
    }
  }, [brokerRuntime.loadStatus, dispatch, infoStatus, servicesStatus, open, token, section]);

  useEffect(() => {
    if (!open || section !== 'runtime') return;
    let active = true;
    setRuntimeLoading(true);
    void fetchRuntimeStatus().then(status => {if(active) setRuntimeStatus({app:{running:status.app.running},ibGateway:{running:status.ibGateway.running}});}).catch(() => {if(active) setRuntimeStatus(null);}).finally(() => {if(active) setRuntimeLoading(false);});
    return () => {active = false;};
  }, [open, section]);

  const infoItems = [
    { label: t('settings.info.name'), value: info?.name ?? '—' },
    { label: t('settings.info.version'), value: info?.version ?? '—' },
    { label: t('settings.info.last_updated'), value: formatTimestamp(infoUpdatedAt ?? info?.timestamp ?? null) }
  ];

  const blockDemoOperation = () => {
    dispatch(addToast(buildDemoModeToast()));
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
    const detail = result.succeeded && result.statusCode === 304
      ? l('IB Gateway is already in the requested state', 'IB Gateway 已处于目标状态，无需重复操作')
      : result.detail;
    const message = detail ? `${baseMessage}：${detail}` : baseMessage;
    dispatch(
      addToast({
        message,
        variant: result.succeeded ? 'success' : 'error',
        statusCode: result.succeeded ? undefined : result.statusCode ?? undefined,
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
      size="default"
      footer={<button type="button" className={styles.actionButton} onClick={onClose}>{l("Close", "关闭")}</button>}
    >
      <div className={styles.sectionTabs} role="tablist"><button type="button" role="tab" aria-selected={section === 'execution'} onClick={() => setSection('execution')}>{l("Execution settings", "执行设置")}</button><button type="button" role="tab" aria-selected={section === 'runtime'} onClick={() => setSection('runtime')}>{l("System runtime", "系统运行")}</button></div>
      <div className={styles.container}>
        {open && token && section === 'execution' ? <GlobalExecutionSettingsSection token={token} demoMode={Boolean(info?.demoMode)} /> : null}
        {section === 'runtime' ? <div className={styles.section}>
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
        </div> : null}

      </div>
    </Modal>
  );
}

export default ConfigurationModal;
