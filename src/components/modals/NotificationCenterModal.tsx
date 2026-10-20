import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import NotificationSettingsModal from './NotificationSettingsModal';
import AccountRiskReadiness from './AccountRiskReadiness';
import styles from './NotificationCenterModal.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  acknowledgeAllNotifications,
  acknowledgeNotificationById,
  deleteNotificationById,
  fetchNotifications
} from '@store/thunks/notifications';
import {
  markNotificationRead,
  setNotificationSeverity,
  setNotificationUnreadOnly
} from '@store/slices/notificationsSlice';
import { addToast } from '@store/slices/toastSlice';
import { acknowledgeLegacyGlobalHalt, fetchGlobalHaltDiagnostics, RiskApiError } from '@services/riskApi';
import { buildDemoModeToast } from '@utils/demoMode';
import i18n, { useTranslation } from '@i18n';
import { resolveNotificationContent } from '@utils/notificationLocalization';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface NotificationCenterModalProps {
  open: boolean;
  onClose: () => void;
}

const formatTime = (timestamp: string | null | undefined): string => {
  if (!timestamp) {
    return '—';
  }
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) {
    return timestamp;
  }
  return `${parsed.toLocaleDateString()} ${parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
};

const severityKeys = ['all', 'info', 'warning', 'error'] as const;

const formatNumber = (value: number | null | undefined, digits = 2): string => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '—';
  }
  return value.toFixed(digits);
};

const resolveHaltStatusLabel = (
  diagnostics: Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>>
): string => {
  return diagnostics.halt_active ?? diagnostics.daily_halt ? l('Triggered', '已触发') : l('Not Triggered', '未触发');
};

const resolveHaltReasonSummary = (
  diagnostics: Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>>
): string => {
  if (diagnostics.halt_reason_summary) {
    return diagnostics.halt_reason_summary;
  }
  if (diagnostics.active_reasons?.length) {
    return diagnostics.active_reasons.join('；');
  }
  if (diagnostics.halt_active ?? diagnostics.daily_halt) {
    return diagnostics.trigger_snapshot
      ? l('The global trading halt window remains active', '全局停交易窗口仍在生效')
      : l('The global trading halt window remains active (historical trigger snapshot missing)', '全局停交易窗口仍在生效（历史触发快照缺失）');
  }
  return '—';
};

const resolveSnapshotReasonSummary = (
  diagnostics: Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>>
): string => {
  const snapshot = diagnostics.trigger_snapshot;
  if (snapshot?.halt_reason_summary) {
    return snapshot.halt_reason_summary;
  }
  if (snapshot?.active_reasons?.length) {
    return snapshot.active_reasons.join('；');
  }
  return resolveHaltReasonSummary(diagnostics);
};

function NotificationCenterModal({ open, onClose }: NotificationCenterModalProps) {
  useTranslation();
  const dispatch = useAppDispatch();
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const token = useAppSelector((state) => state.auth.token);
  const activeProfileId = useAppSelector((state) => state.brokerRuntime.activeProfileId);
  const activeAccountId = useAppSelector((state) =>
    state.brokerRuntime.profiles.find(
      (profile) => profile.profileId === state.brokerRuntime.activeProfileId
    )?.brokerAccountId ?? null
  );
  const notificationsState = useAppSelector((state) => state.notifications);
  const {
    items,
    unreadCount,
    status,
    total,
    acknowledgingIds,
    deletingIds,
    lastFetchedAt,
    filters
  } = notificationsState;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [haltDiagnosticsOpen, setHaltDiagnosticsOpen] = useState(false);
  const [haltDiagnosticsLoading, setHaltDiagnosticsLoading] = useState(false);
  const [haltDiagnosticsError, setHaltDiagnosticsError] = useState<string | null>(null);
  const [haltDiagnostics, setHaltDiagnostics] = useState<Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>> | null>(
    null
  );
  const [haltDiagnosticsTitle, setHaltDiagnosticsTitle] = useState<string>(() => l('Global Halt Details', '全局停牌详情'));
  const [diagnosticsContext, setDiagnosticsContext] = useState<string | null>(null);
  const [legacyConfirmation, setLegacyConfirmation] = useState<{
    token: string; accountId: string; scopeHash: string; context: string;
  } | null>(null);
  const [legacyRecoveryLoading, setLegacyRecoveryLoading] = useState(false);
  const [legacyRecoveryMessage, setLegacyRecoveryMessage] = useState<string | null>(null);
  const diagnosticsRequest = useRef(0);
  const recoveryInFlight = useRef(false);
  const context = JSON.stringify([token, activeProfileId, activeAccountId]);
  const currentContext = useRef({ context, open });
  currentContext.current = { context, open };

  useEffect(() => {
    // A confirmation and its diagnostics belong to one authenticated account
    // selection and one open session. Neither may survive a selection change.
    diagnosticsRequest.current += 1;
    setHaltDiagnosticsOpen(false);
    setHaltDiagnostics(null);
    setDiagnosticsContext(null);
    setLegacyConfirmation(null);
    setLegacyRecoveryMessage(null);
    return () => { diagnosticsRequest.current += 1; };
  }, [context, open]);

  const closeHaltDiagnostics = () => {
    diagnosticsRequest.current += 1;
    setHaltDiagnosticsOpen(false);
    setLegacyConfirmation(null);
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    void dispatch(fetchNotifications({ limit: 15, unreadOnly: filters.unreadOnly || undefined }));
  }, [dispatch, filters.unreadOnly, open]);

  const unreadFilteredItems = useMemo(
    () => (filters.unreadOnly ? items.filter((item) => !item.read) : items),
    [filters.unreadOnly, items]
  );

  const severityBreakdown = useMemo(
    () => unreadFilteredItems.reduce(
      (counts, item) => ({ ...counts, [item.severity]: counts[item.severity] + 1 }),
      { info: 0, warning: 0, error: 0 }
    ),
    [unreadFilteredItems]
  );

  const filteredItems = useMemo(
    () => filters.severity === 'all'
      ? unreadFilteredItems
      : unreadFilteredItems.filter((item) => item.severity === filters.severity),
    [filters.severity, unreadFilteredItems]
  );

  const filteredUnreadCount = useMemo(
    () => filteredItems.filter((item) => !item.read).length,
    [filteredItems]
  );

  const handleRefresh = () => {
    void dispatch(
      fetchNotifications({ limit: 15, unreadOnly: filters.unreadOnly ? true : undefined })
    );
  };

  const handleMarkAllRead = () => {
    void dispatch(acknowledgeAllNotifications());
  };

  const handleMarkRead = (id: string) => {
    const item = items.find((entry) => entry.id === id);
    if (item?.channel === 'risk.alert' || item?.event === 'GLOBAL_TRADING_HALTED') {
      dispatch(markNotificationRead(id));
      return;
    }
    void dispatch(acknowledgeNotificationById(id));
  };

  const handleDelete = (id: string) => {
    if (demoMode) {
      dispatch(addToast(buildDemoModeToast()));
      return;
    }
    void dispatch(deleteNotificationById(id));
  };

  const loading = status === 'loading';

  const handleUnreadOnlyChange = (event: ChangeEvent<HTMLInputElement>) => {
    const unreadOnly = event.target.checked;
    dispatch(setNotificationUnreadOnly(unreadOnly));
  };

  const handleSeveritySelect = (severity: typeof severityKeys[number]) => {
    dispatch(setNotificationSeverity(severity));
  };

  const isGlobalHaltItem = useCallback((message: string | null | undefined, event: string | null | undefined) => {
    if (event === 'GLOBAL_TRADING_HALTED') {
      return true;
    }
    if (!message) {
      return false;
    }
    return message.toLowerCase().includes('global trading halted');
  }, []);

  const handleOpenHaltDiagnostics = useCallback(
    async (title: string) => {
      const request = ++diagnosticsRequest.current;
      const isCurrent = () => diagnosticsRequest.current === request &&
        currentContext.current.context === context && currentContext.current.open;
      setHaltDiagnosticsTitle(title);
      setHaltDiagnostics(null);
      setDiagnosticsContext(null);
      setLegacyConfirmation(null);
      setLegacyRecoveryMessage(null);
      if (!token || !activeAccountId) {
        setHaltDiagnosticsLoading(false);
        setHaltDiagnosticsError(!token
          ? l('Unable to load details: authentication is missing', '无法获取详情：缺少认证信息')
          : l('Unable to load details: no broker account is selected', '无法获取详情：未选择券商账户'));
        setHaltDiagnostics(null);
        setHaltDiagnosticsOpen(true);
        return;
      }
      setHaltDiagnosticsLoading(true);
      setHaltDiagnosticsError(null);
      setHaltDiagnosticsOpen(true);
      try {
        const payload = await fetchGlobalHaltDiagnostics(token, activeAccountId);
        if (isCurrent()) { setHaltDiagnostics(payload); setDiagnosticsContext(context); }
      } catch (error) {
        if (!isCurrent()) return;
        if (error instanceof RiskApiError) {
          setHaltDiagnosticsError(error.message);
        } else {
          setHaltDiagnosticsError(l('Failed to load global halt details', '加载全局停牌详情失败'));
        }
      } finally {
        if (isCurrent()) setHaltDiagnosticsLoading(false);
      }
    },
    [activeAccountId, context, token]
  );

  const getLegacyRecoveryUnavailableReason = (): string | null => {
    if (demoMode) return l('Demo mode does not allow legacy hold release.', '演示模式不允许解除旧阻断。');
    if (!token) return l('Sign in before reviewing a legacy hold release.', '请先登录，再确认解除旧阻断。');
    if (!activeAccountId) return l('Select a broker account before reviewing a legacy hold release.', '请先选择券商账户，再确认解除旧阻断。');
    if (haltDiagnosticsLoading) return l('Wait for current-account diagnostics to finish loading.', '请等待当前账户诊断加载完成。');
    if (haltDiagnosticsError) return l(
      'Current-account diagnostics could not be loaded. Reopen details to retry before releasing a legacy hold.',
      '当前账户诊断加载失败。请重新打开详情重试，再确认解除旧阻断。'
    );
    if (diagnosticsContext !== context || !haltDiagnostics) return l(
      'Current-account diagnostics are unavailable. Reopen details to refresh them.', '当前账户诊断不可用，请重新打开详情刷新。'
    );
    const scopeHash = haltDiagnostics.riskIdentity?.scopeHash;
    if (typeof scopeHash !== 'string' || !scopeHash) return l(
      'The target account scope is unavailable. Reopen details to refresh it before releasing a legacy hold.',
      '目标账户范围不可用，请重新打开详情刷新后再确认解除旧阻断。'
    );
    return null;
  };

  const beginLegacyAcknowledgement = () => {
    const scopeHash = haltDiagnostics?.riskIdentity?.scopeHash;
    if (recoveryInFlight.current) return;
    const legacyRecoveryUnavailableReason = getLegacyRecoveryUnavailableReason();
    if (legacyRecoveryUnavailableReason) {
      setLegacyRecoveryMessage(legacyRecoveryUnavailableReason);
      return;
    }
    if (!token || !activeAccountId || !scopeHash) return;
    setLegacyRecoveryMessage(null);
    setLegacyConfirmation({ token, accountId: activeAccountId, scopeHash, context });
  };

  const confirmLegacyAcknowledgement = async () => {
    const confirmation = legacyConfirmation;
    if (!confirmation || confirmation.context !== currentContext.current.context ||
        !currentContext.current.open || demoMode || recoveryInFlight.current) return;
    recoveryInFlight.current = true;
    setLegacyRecoveryLoading(true);
    setLegacyConfirmation(null);
    setLegacyRecoveryMessage(null);
    const request = ++diagnosticsRequest.current;
    const isCurrent = () => diagnosticsRequest.current === request &&
      currentContext.current.context === confirmation.context && currentContext.current.open;
    try {
      const response = await acknowledgeLegacyGlobalHalt(
        confirmation.token, confirmation.accountId, confirmation.scopeHash
      );
      if (!isCurrent()) return;
      setLegacyRecoveryMessage(response.requiresLegacyAcknowledgement
        ? l('The risk identity changed. Review refreshed diagnostics and confirm again; no automatic retry was made.',
          '风控身份已变化，请查看刷新后的诊断并重新确认；未自动重试。')
        : response.legacyCleared === true && response.currentAccountRiskStillApplies === true
          ? l('Only the legacy hold was released. Current-account risk controls still apply.',
            '仅已解除旧阻断，当前账户有效风控仍执行。')
          : l('Legacy hold release was not confirmed. Review refreshed diagnostics.',
            '未确认旧阻断已解除，请查看刷新后的诊断。'));
    } catch (error) {
      if (isCurrent()) setLegacyRecoveryMessage(error instanceof RiskApiError
        ? error.status === 404
          ? l('This backend does not yet support safe legacy-hold recovery. Update the backend before trying again.',
            '当前后端尚不支持安全解除旧阻断，请升级后端后再试。')
          : error.message
        : l('Unable to release the legacy hold. Review refreshed diagnostics before trying again.',
          '无法解除旧阻断，请查看刷新后的诊断后再试。'));
    } finally {
      // Always refresh after an attempted acknowledgement, including a stale
      // identity (409). Never resubmit with a newly returned scope automatically.
      if (isCurrent()) {
        setHaltDiagnosticsLoading(true);
        setHaltDiagnostics(null);
        setHaltDiagnosticsError(null);
        try {
          const refreshed = await fetchGlobalHaltDiagnostics(confirmation.token, confirmation.accountId);
          if (isCurrent()) { setHaltDiagnostics(refreshed); setDiagnosticsContext(confirmation.context); }
        } catch (error) {
          if (isCurrent()) setHaltDiagnosticsError(error instanceof RiskApiError
            ? error.message : l('Failed to refresh global halt details', '刷新全局停牌详情失败'));
        } finally {
          if (isCurrent()) setHaltDiagnosticsLoading(false);
        }
      }
      recoveryInFlight.current = false;
      setLegacyRecoveryLoading(false);
    }
  };

  const snapshotThresholds = haltDiagnostics?.trigger_snapshot?.thresholds ?? null;
  const snapshotMetrics = haltDiagnostics?.trigger_snapshot?.metrics ?? null;
  const snapshotTriggers = haltDiagnostics?.trigger_snapshot?.triggers ?? null;
  const showTriggerSnapshot = Boolean(
    haltDiagnostics?.trigger_snapshot &&
      (snapshotMetrics || snapshotThresholds || haltDiagnostics.trigger_snapshot?.active_reasons?.length)
  );

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={l('Notification Center', '通知中心')}
        size="lg"
        headerActions={
          <div className={styles.headerButtons}>
            <button type="button" className={styles.secondaryButton} onClick={() => setSettingsOpen(true)}>
              {l('Notification Settings', '通知设置')}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleMarkAllRead}
              disabled={!unreadCount}
            >
              {l('Mark All Read', '全部已读')}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleRefresh}
              disabled={loading}
            >
              {loading ? l('Refreshing…', '刷新中…') : l('Refresh', '刷新')}
            </button>
          </div>
        }
      >
        <div className={styles.layout}>
          <div className={styles.summaryRow}>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{l('Total', '全部')}</span>
              <span className={styles.summaryValue}>{total}</span>
            </div>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{l('Unread', '未读')}</span>
              <span className={styles.summaryValue}>{unreadCount}</span>
            </div>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{l('Filtered', '筛选结果')}</span>
              <span className={styles.summaryValue}>{filteredItems.length}</span>
            </div>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{l('Filtered Unread', '筛选未读')}</span>
              <span className={styles.summaryValue}>{filteredUnreadCount}</span>
            </div>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{l('Last Refreshed', '最近刷新')}</span>
              <span className={styles.summaryValue}>{lastFetchedAt ? formatTime(lastFetchedAt) : '—'}</span>
            </div>
          </div>
          <div className={styles.filterBar}>
            <div className={styles.filterGroup}>
              <span className={styles.filterLabel}>{l('Severity', '级别')}</span>
              <div className={styles.severityTabs}>
                {severityKeys.map((severity) => {
                  const active = filters.severity === severity;
                  const count = severity === 'all' ? unreadFilteredItems.length : severityBreakdown[severity];
                  const label = severity === 'all'
                    ? l('All', '全部')
                    : severity === 'info'
                      ? l('Info', '信息')
                      : severity === 'warning'
                        ? l('Warning', '警告')
                        : l('Error', '错误');
                  return (
                    <button
                      type="button"
                      key={severity}
                      className={`${styles.severityTab} ${active ? styles.severityTabActive : ''}`.trim()}
                      aria-pressed={active}
                      onClick={() => handleSeveritySelect(severity)}
                    >
                      <span>{label}</span>
                      <span className={styles.severityCount}>{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className={styles.filterToggle}>
              <label htmlFor="notificationUnreadOnly">{l('Unread Only', '仅未读')}</label>
              <label className={styles.switch}>
                <input
                  id="notificationUnreadOnly"
                  type="checkbox"
                  checked={filters.unreadOnly}
                  onChange={handleUnreadOnlyChange}
                />
                <span className={styles.slider} />
              </label>
            </div>
          </div>
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{l('Time', '时间')}</th>
                  <th>{l('Channel', '渠道')}</th>
                  <th>{l('Event', '事件')}</th>
                  <th>{l('Message', '消息内容')}</th>
                  <th>{l('Status', '状态')}</th>
                  <th>{l('Actions', '操作')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const acknowledging = acknowledgingIds.includes(item.id);
                  const deleting = deletingIds.includes(item.id);
                  const content = resolveNotificationContent(item);
                  return (
                    <tr key={item.id} className={item.read ? '' : styles.rowUnread}>
                      <td>{formatTime(item.timestamp)}</td>
                      <td>
                        <div className={styles.channelCell}>
                          <span className={`${styles.severityBadge} ${styles[`severity-${item.severity}`]}`.trim()}>
                            {item.severity.toUpperCase()}
                          </span>
                          {item.channel || '—'}
                        </div>
                      </td>
                      <td>{item.event || content.title || '—'}</td>
                      <td>
                        <div className={styles.messageCell}>
                          <div className={styles.messageTitle}>{content.title || l('System Notification', '系统通知')}</div>
                          <div className={styles.messageBody}>{content.message || '—'}</div>
                          {isGlobalHaltItem(content.message, item.event) ? (
                            <button
                              type="button"
                              className={styles.detailButton}
                              onClick={() => handleOpenHaltDiagnostics(content.title || l('Global Trading Halt Details', '全局停牌详情'))}
                            >
                              {l('View Details', '查看详情')}
                            </button>
                          ) : null}
                          {item.errorDetail ? (
                            <div className={styles.errorText}>{l('Error:', '错误：')} {item.errorDetail}</div>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <div className={styles.statusCell}>
                          <span>{item.status ? item.status.toUpperCase() : '—'}</span>
                          {item.acknowledgedAt ? (
                            <span className={styles.statusNote}>
                              {l('Acknowledged:', '已确认：')} {formatTime(item.acknowledgedAt)}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className={styles.linkButton}
                            onClick={() => handleMarkRead(item.id)}
                            disabled={item.read || acknowledging}
                          >
                            {acknowledging ? l('Working…', '操作中…') : item.read ? l('Read', '已读') : l('Mark Read', '标记已读')}
                          </button>
                          <button
                            type="button"
                            className={styles.linkButtonDanger}
                            onClick={() => handleDelete(item.id)}
                            disabled={deleting}
                          >
                            {deleting ? l('Deleting…', '删除中…') : l('Delete', '删除')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!filteredItems.length ? (
                  <tr>
                    <td colSpan={6} className={styles.emptyState}>
                      {loading
                        ? l('Syncing latest notifications...', '正在同步最新通知数据...')
                        : items.length
                          ? l('No notifications match the filters.', '没有符合筛选条件的通知。')
                          : l('No notifications. The system is operating normally.', '暂无通知，系统运行正常。')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>
      <NotificationSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Modal
        open={open && haltDiagnosticsOpen}
        onClose={closeHaltDiagnostics}
        title={haltDiagnosticsTitle}
        size="md"
      >
        {legacyRecoveryMessage ? <div className={styles.detailsStatus} role="status">{legacyRecoveryMessage}</div> : null}
        <div className={styles.detailsSection}>
          <p>{l('This action releases only an unverified legacy hold. Current-account risk controls still apply.',
            '此操作仅解除身份不明的旧阻断，当前账户有效风控仍执行。')}</p>
          <button type="button" className={styles.secondaryButton}
            disabled={legacyRecoveryLoading} onClick={beginLegacyAcknowledgement}>
            {legacyRecoveryLoading ? l('Working…', '操作中…') : l('Review legacy hold release', '确认解除旧阻断')}
          </button>
        </div>
        {haltDiagnosticsLoading ? <div className={styles.detailsStatus}>{l('Loading…', '加载中…')}</div> : null}
        {haltDiagnosticsError ? <div className={styles.detailsError}>{haltDiagnosticsError}</div> : null}
        {!haltDiagnosticsLoading && !haltDiagnosticsError && haltDiagnostics ? (
          <div className={styles.detailsBody}>
            <AccountRiskReadiness identity={haltDiagnostics.riskIdentity} />
            <div className={styles.detailsRow}>
              <span className={styles.detailsLabel}>{l('Status', '状态')}</span>
              <span className={styles.detailsValue}>{resolveHaltStatusLabel(haltDiagnostics)}</span>
            </div>
            <div className={styles.detailsRow}>
              <span className={styles.detailsLabel}>{l('Valid Until', '有效至')}</span>
              <span className={styles.detailsValue}>{haltDiagnostics.halt_until ?? '—'}</span>
            </div>
            <div className={styles.detailsRow}>
              <span className={styles.detailsLabel}>{l('Remaining Halt', '剩余中断')}</span>
              <span className={styles.detailsValue}>{haltDiagnostics.remaining_duration ?? '—'}</span>
            </div>
            <div className={styles.detailsRow}>
              <span className={styles.detailsLabel}>{l('Trigger Summary', '触发摘要')}</span>
              <span className={styles.detailsValue}>{resolveHaltReasonSummary(haltDiagnostics)}</span>
            </div>
            {showTriggerSnapshot ? (
              <>
                <div className={styles.detailsSection}>
                  <h4 className={styles.detailsTitle}>{l('Trigger Snapshot', '触发时摘要')}</h4>
                  <div className={styles.detailsRow}>
                    <span className={styles.detailsLabel}>{l('Trigger Conditions', '触发条件')}</span>
                    <span className={styles.detailsValue}>{resolveSnapshotReasonSummary(haltDiagnostics)}</span>
                  </div>
                  <div className={styles.detailsRow}>
                    <span className={styles.detailsLabel}>{l('Triggered At', '触发时间')}</span>
                    <span className={styles.detailsValue}>
                      {haltDiagnostics.trigger_snapshot?.captured_at
                        ? formatTime(haltDiagnostics.trigger_snapshot.captured_at)
                        : '—'}
                    </span>
                  </div>
                </div>
                <div className={styles.detailsSection}>
                  <h4 className={styles.detailsTitle}>{l('Thresholds at Trigger', '触发时阈值')}</h4>
                  <div className={styles.detailsGrid}>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Max Drawdown', '最大回撤')}</span>
                      <span className={styles.detailsValue}>
                        {formatNumber(snapshotThresholds?.max_drawdown_ratio, 4)}
                      </span>
                    </div>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Consecutive Losing Trades', '连亏笔数')}</span>
                      <span className={styles.detailsValue}>{snapshotThresholds?.max_loss_streak_trades ?? '—'}</span>
                    </div>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Consecutive Losing Days', '连亏天数')}</span>
                      <span className={styles.detailsValue}>
                        {snapshotThresholds?.consecutive_loss_days_threshold ?? '—'}
                      </span>
                    </div>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Daily Loss', '日内亏损')}</span>
                      <span className={styles.detailsValue}>
                        {snapshotThresholds?.daily_max_loss != null
                          ? formatNumber(snapshotThresholds.daily_max_loss, 2)
                          : '—'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className={styles.detailsSection}>
                  <h4 className={styles.detailsTitle}>{l('Metrics at Trigger', '触发时指标')}</h4>
                  <div className={styles.detailsGrid}>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Drawdown Ratio', '回撤比例')}</span>
                      <span className={styles.detailsValue}>
                        {formatNumber(snapshotMetrics?.drawdown_ratio, 4)}
                      </span>
                      <span className={styles.detailsBadge}>
                        {snapshotTriggers?.drawdown ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                      </span>
                    </div>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Daily PnL', '当日盈亏')}</span>
                      <span className={styles.detailsValue}>
                        {snapshotMetrics?.daily_pnl != null ? formatNumber(snapshotMetrics.daily_pnl, 2) : '—'}
                      </span>
                      <span className={styles.detailsBadge}>
                        {snapshotTriggers?.daily_max_loss ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                      </span>
                    </div>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Consecutive Losing Trades', '连亏笔数')}</span>
                      <span className={styles.detailsValue}>{snapshotMetrics?.loss_streak_trades ?? '—'}</span>
                      <span className={styles.detailsBadge}>
                        {snapshotTriggers?.loss_streak_trades ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                      </span>
                    </div>
                    <div className={styles.detailsCard}>
                      <span className={styles.detailsLabel}>{l('Consecutive Losing Days', '连亏天数')}</span>
                      <span className={styles.detailsValue}>{snapshotMetrics?.loss_streak_days ?? '—'}</span>
                      <span className={styles.detailsBadge}>
                        {snapshotTriggers?.loss_streak_days ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className={styles.detailsSection}>
                <h4 className={styles.detailsTitle}>{l('Trigger Thresholds', '触发阈值')}</h4>
                <div className={styles.detailsGrid}>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Max Drawdown', '最大回撤')}</span>
                    <span className={styles.detailsValue}>
                      {formatNumber(haltDiagnostics.thresholds.max_drawdown_ratio, 4)}
                    </span>
                  </div>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Consecutive Losing Trades', '连亏笔数')}</span>
                    <span className={styles.detailsValue}>{haltDiagnostics.thresholds.max_loss_streak_trades}</span>
                  </div>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Consecutive Losing Days', '连亏天数')}</span>
                    <span className={styles.detailsValue}>
                      {haltDiagnostics.thresholds.consecutive_loss_days_threshold}
                    </span>
                  </div>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Daily Loss', '日内亏损')}</span>
                    <span className={styles.detailsValue}>
                      {haltDiagnostics.thresholds.daily_max_loss != null
                        ? formatNumber(haltDiagnostics.thresholds.daily_max_loss, 2)
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>
            )}
            <div className={styles.detailsSection}>
              <h4 className={styles.detailsTitle}>{l('Current Live Metrics', '当前实时指标')}</h4>
              <div className={styles.detailsGrid}>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Drawdown Ratio', '回撤比例')}</span>
                  <span className={styles.detailsValue}>
                    {formatNumber(haltDiagnostics.metrics.drawdown_ratio, 4)}
                  </span>
                  <span className={styles.detailsBadge}>
                    {haltDiagnostics.triggers.drawdown ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                  </span>
                </div>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Daily PnL', '当日盈亏')}</span>
                  <span className={styles.detailsValue}>
                    {haltDiagnostics.metrics.daily_pnl != null
                      ? formatNumber(haltDiagnostics.metrics.daily_pnl, 2)
                      : '—'}
                  </span>
                  <span className={styles.detailsBadge}>
                    {haltDiagnostics.triggers.daily_max_loss ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                  </span>
                </div>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Consecutive Losing Trades', '连亏笔数')}</span>
                  <span className={styles.detailsValue}>{haltDiagnostics.metrics.loss_streak_trades}</span>
                  <span className={styles.detailsBadge}>
                    {haltDiagnostics.triggers.loss_streak_trades ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                  </span>
                </div>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Consecutive Losing Days', '连亏天数')}</span>
                  <span className={styles.detailsValue}>{haltDiagnostics.metrics.loss_streak_days}</span>
                  <span className={styles.detailsBadge}>
                    {haltDiagnostics.triggers.loss_streak_days ? l('Triggered', '已触发') : l('Not Triggered', '未触发')}
                  </span>
                </div>
              </div>
            </div>
            {haltDiagnostics.active_reasons?.length ? (
              <div className={styles.detailsSection}>
                <h4 className={styles.detailsTitle}>{l('Matched Conditions', '命中条件')}</h4>
                <div className={styles.detailsGrid}>
                  {haltDiagnostics.active_reasons.map((reason) => (
                    <div key={reason} className={styles.detailsCard}>
                      <span className={styles.detailsValue}>{reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
      <Modal
        open={open && haltDiagnosticsOpen && legacyConfirmation?.context === context}
        onClose={() => setLegacyConfirmation(null)}
        title={l('Confirm legacy hold release', '确认解除旧身份阻断')}
        size="md"
      >
        <p>{l('Confirm release of any legacy hold for the selected account scope. Current-account risk controls will remain in force.',
          '确认解除所选账户范围内存在的旧阻断。当前账户有效风控仍执行。')}</p>
        <div className={styles.rowActions}>
          <button type="button" className={styles.secondaryButton} onClick={() => setLegacyConfirmation(null)}>
            {l('Cancel', '取消')}
          </button>
          <button type="button" className={styles.secondaryButton} disabled={legacyRecoveryLoading}
            onClick={() => { void confirmLegacyAcknowledgement(); }}>
            {l('Confirm: release only the legacy hold', '确认：仅解除旧阻断')}
          </button>
        </div>
      </Modal>
    </>
  );
}

export default NotificationCenterModal;
