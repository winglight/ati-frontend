import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import NotificationSettingsModal from './NotificationSettingsModal';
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
import { clearGlobalHalt, fetchGlobalHaltDiagnostics, RiskApiError } from '@services/riskApi';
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

const liveTriggerLabel = (value: boolean | null | undefined, evaluationStatus?: string): string =>
  evaluationStatus === 'NOT_EVALUATED' || value == null ? l('Not evaluated', '未评估')
    : value ? l('Triggered', '已触发') : l('Not Triggered', '未触发');

// Use persisted halt fields, not diagnostic readiness or currently matched rules.
const storedHaltState = (
  diagnostics: Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>>
): 'active' | 'clear' | 'unknown' => {
  if (diagnostics.daily_halt === true) return 'active';
  const until = diagnostics.halt_until;
  const untilTime = typeof until === 'string' ? Date.parse(until) : NaN;
  const serverTime = Date.parse(diagnostics.timestamp);
  if (Number.isFinite(untilTime) && untilTime > (Number.isFinite(serverTime) ? serverTime : Date.now())) {
    return 'active';
  }
  if (diagnostics.daily_halt === false && (until === null || Number.isFinite(untilTime))) return 'clear';
  return 'unknown';
};

const resolveHaltStatusLabel = (
  diagnostics: Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>>
): string => {
  const state = storedHaltState(diagnostics);
  return state === 'active' ? l('Triggered', '已触发')
    : state === 'clear' ? l('Not Triggered', '未触发') : l('Unknown', '未知');
};

const resolveHaltReasonSummary = (
  diagnostics: Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>>
): string => {
  if (storedHaltState(diagnostics) === 'clear') return '—';
  if (diagnostics.halt_reason_summary) {
    return diagnostics.halt_reason_summary;
  }
  if (diagnostics.active_reasons?.length) {
    return diagnostics.active_reasons.join('；');
  }
  if (storedHaltState(diagnostics) === 'active') {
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
  const [haltConfirmation, setHaltConfirmation] = useState<{
    token: string; accountId: string; context: string;
  } | null>(null);
  const [haltReleaseLoading, setHaltReleaseLoading] = useState(false);
  const [haltReleaseMessage, setHaltReleaseMessage] = useState<string | null>(null);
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
    setHaltConfirmation(null);
    setHaltReleaseMessage(null);
    return () => { diagnosticsRequest.current += 1; };
  }, [context, open]);

  const closeHaltDiagnostics = () => {
    diagnosticsRequest.current += 1;
    setHaltDiagnosticsOpen(false);
    setHaltConfirmation(null);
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
      setHaltConfirmation(null);
      setHaltReleaseMessage(null);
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
        if (isCurrent()) { setHaltDiagnostics(payload); }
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

  const beginHaltRelease = () => {
    if (recoveryInFlight.current) return;
    if (demoMode || !token || !activeAccountId) {
      setHaltReleaseMessage(demoMode
        ? l('Demo mode does not allow trading halt release.', '演示模式不允许解除停牌。')
        : !token ? l('Sign in before releasing a trading halt.', '请先登录，再解除停牌。')
          : l('Select a broker account before releasing a trading halt.', '请先选择券商账户，再解除停牌。'));
      return;
    }
    setHaltReleaseMessage(null);
    setHaltConfirmation({ token, accountId: activeAccountId, context });
  };

  const confirmHaltRelease = async () => {
    const confirmation = haltConfirmation;
    if (!confirmation || confirmation.context !== currentContext.current.context ||
        !currentContext.current.open || demoMode || recoveryInFlight.current) return;
    recoveryInFlight.current = true;
    setHaltReleaseLoading(true);
    setHaltConfirmation(null);
    setHaltReleaseMessage(null);
    const request = ++diagnosticsRequest.current;
    const isCurrent = () => diagnosticsRequest.current === request &&
      currentContext.current.context === confirmation.context && currentContext.current.open;
    let cleared = false;
    let releaseError: string | null = null;
    try {
      try {
        const response = await clearGlobalHalt(confirmation.token, confirmation.accountId);
        cleared = response.cleared === true;
      } catch (error) {
        releaseError = error instanceof RiskApiError ? error.message
          : l('Unable to release the trading halt.', '无法解除停牌。');
      }
      if (!isCurrent()) return;
      setHaltDiagnosticsLoading(true);
      setHaltDiagnostics(null);
      setHaltDiagnosticsError(null);
      try {
        // Do not reuse a diagnostics request that started before the clear.
        const refreshed = await fetchGlobalHaltDiagnostics(confirmation.token, confirmation.accountId, { fresh: true });
        if (!isCurrent()) return;
        setHaltDiagnostics(refreshed);
        const state = storedHaltState(refreshed);
        setHaltReleaseMessage(releaseError ?? (!cleared
          ? l('The server did not confirm the trading halt release. Check the current status below.',
            '服务器未确认已解除停牌，请查看下方当前状态。')
          : state === 'clear'
            ? l('Trading halt released for the current account.', '已解除当前账户停牌。')
            : state === 'active'
              ? l('The current account is still halted. The refreshed halt state is shown below.',
                '当前账户仍处于停牌状态，请查看下方刷新后的状态。')
              : l('Unable to verify the trading halt release: the refreshed halt state is incomplete.',
                '无法确认停牌已解除：返回的停牌状态不完整。')));
      } catch (error) {
        if (!isCurrent()) return;
        setHaltDiagnosticsError(error instanceof RiskApiError
          ? error.message : l('Failed to refresh global halt details', '刷新全局停牌详情失败'));
        setHaltReleaseMessage(releaseError ?? l(
          'Unable to verify the trading halt release because the status refresh failed.',
          '停牌状态刷新失败，无法确认已解除停牌。'));
      }
    } finally {
      if (isCurrent()) setHaltDiagnosticsLoading(false);
      recoveryInFlight.current = false;
      setHaltReleaseLoading(false);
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
        {haltReleaseMessage ? <div className={styles.detailsStatus} role="status">{haltReleaseMessage}</div> : null}
        {haltDiagnosticsLoading ? <div className={styles.detailsStatus}>{l('Loading…', '加载中…')}</div> : null}
        {haltDiagnosticsError ? <div className={styles.detailsError}>{haltDiagnosticsError}</div> : null}
        {!haltDiagnosticsLoading && !haltDiagnosticsError && haltDiagnostics ? (
          <div className={styles.detailsBody}>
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
                      {formatNumber(haltDiagnostics.thresholds?.max_drawdown_ratio, 4)}
                    </span>
                  </div>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Consecutive Losing Trades', '连亏笔数')}</span>
                    <span className={styles.detailsValue}>{haltDiagnostics.thresholds?.max_loss_streak_trades ?? '—'}</span>
                  </div>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Consecutive Losing Days', '连亏天数')}</span>
                    <span className={styles.detailsValue}>
                      {haltDiagnostics.thresholds?.consecutive_loss_days_threshold ?? '—'}
                    </span>
                  </div>
                  <div className={styles.detailsCard}>
                    <span className={styles.detailsLabel}>{l('Daily Loss', '日内亏损')}</span>
                    <span className={styles.detailsValue}>
                      {haltDiagnostics.thresholds?.daily_max_loss != null
                        ? formatNumber(haltDiagnostics.thresholds?.daily_max_loss, 2)
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>
            )}
            <div className={styles.detailsSection}>
              <h4 className={styles.detailsTitle}>{l('Current Live Metrics', '当前实时指标')}</h4>
              {haltDiagnostics.evaluation_status === 'NOT_EVALUATED' || haltDiagnostics.settings_status === 'ACCOUNT_RISK_SETTINGS_REQUIRED' ? <div role="alert" className={styles.detailsError}>
                <p>{l('Account risk settings are missing or invalid. Current checks are not evaluated; this is not a passed risk check. No fallback policy is used. Existing halt state and historical trigger evidence remain unchanged.', '账户风控配置缺失或无效，当前检查未评估，不代表风控检查通过。不会使用回退配置；已有暂停状态及历史触发证据保持不变。')}</p>
                {haltDiagnostics.settings_problem ? <p>{l('Reason: ', '原因：')}{haltDiagnostics.settings_problem.reason === 'missing' ? l('Missing account configuration', '缺少账户配置') : haltDiagnostics.settings_problem.reason === 'unbound' ? l('Account is not bound', '账户未绑定') : l('Invalid account configuration', '账户配置无效')}{haltDiagnostics.settings_problem.fields.length ? `: ${haltDiagnostics.settings_problem.fields.join(', ')}` : ''}</p> : null}
              </div> : null}
              <div className={styles.detailsGrid}>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Drawdown Ratio', '回撤比例')}</span>
                  <span className={styles.detailsValue}>
                    {formatNumber(haltDiagnostics.metrics?.drawdown_ratio, 4)}
                  </span>
                  <span className={styles.detailsBadge}>
                    {liveTriggerLabel(haltDiagnostics.triggers?.drawdown, haltDiagnostics.evaluation_status)}
                  </span>
                </div>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Daily PnL', '当日盈亏')}</span>
                  <span className={styles.detailsValue}>
                    {haltDiagnostics.metrics?.daily_pnl != null
                      ? formatNumber(haltDiagnostics.metrics?.daily_pnl, 2)
                      : '—'}
                  </span>
                  <span className={styles.detailsBadge}>
                    {liveTriggerLabel(haltDiagnostics.triggers?.daily_max_loss, haltDiagnostics.evaluation_status)}
                  </span>
                </div>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Consecutive Losing Trades', '连亏笔数')}</span>
                  <span className={styles.detailsValue}>{haltDiagnostics.metrics?.loss_streak_trades}</span>
                  <span className={styles.detailsBadge}>
                    {liveTriggerLabel(haltDiagnostics.triggers?.loss_streak_trades, haltDiagnostics.evaluation_status)}
                  </span>
                </div>
                <div className={styles.detailsCard}>
                  <span className={styles.detailsLabel}>{l('Consecutive Losing Days', '连亏天数')}</span>
                  <span className={styles.detailsValue}>{haltDiagnostics.metrics?.loss_streak_days}</span>
                  <span className={styles.detailsBadge}>
                    {liveTriggerLabel(haltDiagnostics.triggers?.loss_streak_days, haltDiagnostics.evaluation_status)}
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
        <div className={styles.haltActions}>
          <button type="button" className={styles.secondaryButton}
            disabled={haltReleaseLoading} onClick={beginHaltRelease}>
            {haltReleaseLoading ? l('Releasing…', '解除中…') : l('Release trading halt', '解除停牌')}
          </button>
        </div>
      </Modal>
      <Modal
        open={open && haltDiagnosticsOpen && haltConfirmation?.context === context}
        onClose={() => setHaltConfirmation(null)}
        title={l('Release trading halt?', '确认解除停牌？')}
        size="md"
      >
        <p>{l('Release the trading halt for the currently selected account? Risk rules can trigger a new halt later.',
          '解除当前所选账户的停牌？风控规则之后仍可能重新触发停牌。')}</p>
        <div className={styles.haltActions}>
          <button type="button" className={styles.secondaryButton} onClick={() => setHaltConfirmation(null)}>
            {l('Cancel', '取消')}
          </button>
          <button type="button" className={styles.secondaryButton} disabled={haltReleaseLoading}
            onClick={() => { void confirmHaltRelease(); }}>
            {l('Confirm release', '确认解除')}
          </button>
        </div>
      </Modal>
    </>
  );
}

export default NotificationCenterModal;
