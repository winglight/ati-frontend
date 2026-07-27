import { ChangeEvent, useCallback, useEffect, useMemo, useState } from 'react';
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
  resetNotificationFilters,
  setNotificationChannel,
  setNotificationSearch,
  setNotificationSeverity,
  setNotificationSince,
  setNotificationStatus,
  setNotificationUnreadOnly
} from '@store/slices/notificationsSlice';
import { addToast } from '@store/slices/toastSlice';
import { fetchGlobalHaltDiagnostics, RiskApiError } from '@services/riskApi';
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

const toInputValue = (value: string | null | undefined): string => {
  if (!value) {
    return '';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  const pad = (num: number) => String(num).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(
    parsed.getMinutes()
  )}`;
};

const fromInputValue = (value: string): string | null => {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
};

const severityLabels: Record<'all' | 'info' | 'warning' | 'error', string> = {
  all: 'all',
  info: 'info',
  warning: 'warning',
  error: 'error'
};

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

  const [statusFilter, setStatusFilter] = useState(filters.status);
  const [channelFilter, setChannelFilter] = useState(filters.channel);
  const [sinceInput, setSinceInput] = useState(toInputValue(filters.since));
  const [searchInput, setSearchInput] = useState(filters.search);
  const [unreadOnly, setUnreadOnly] = useState(filters.unreadOnly);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [haltDiagnosticsOpen, setHaltDiagnosticsOpen] = useState(false);
  const [haltDiagnosticsLoading, setHaltDiagnosticsLoading] = useState(false);
  const [haltDiagnosticsError, setHaltDiagnosticsError] = useState<string | null>(null);
  const [haltDiagnostics, setHaltDiagnostics] = useState<Awaited<ReturnType<typeof fetchGlobalHaltDiagnostics>> | null>(
    null
  );
  const [haltDiagnosticsTitle, setHaltDiagnosticsTitle] = useState<string>(() => l('Global Halt Details', '全局停牌详情'));

  useEffect(() => {
    if (!open) {
      return;
    }
    void dispatch(fetchNotifications({ limit: 15 }));
  }, [dispatch, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setStatusFilter(filters.status);
    setChannelFilter(filters.channel);
    setSinceInput(toInputValue(filters.since));
    setSearchInput(filters.search);
    setUnreadOnly(filters.unreadOnly);
  }, [filters.channel, filters.search, filters.since, filters.status, filters.unreadOnly, open]);

  const availableChannels = useMemo(() => {
    const unique = new Set<string>();
    items.forEach((item) => {
      if (item.channel) {
        unique.add(item.channel);
      }
    });
    return Array.from(unique.values()).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const availableStatuses = useMemo(() => {
    const base = new Set(['', 'sent', 'pending', 'failed']);
    items.forEach((item) => {
      if (item.status) {
        base.add(item.status.toLowerCase());
      }
    });
    return Array.from(base.values()).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const matchesFilters = useCallback(
    (skipSeverity = false) => (item: typeof items[number]) => {
      if (!skipSeverity && filters.severity !== 'all' && item.severity !== filters.severity) {
        return false;
      }
      if (filters.unreadOnly && item.read) {
        return false;
      }
      if (filters.status) {
        if (!item.status || item.status.toLowerCase() !== filters.status.toLowerCase()) {
          return false;
        }
      }
      if (filters.channel) {
        if (!item.channel || item.channel.toLowerCase() !== filters.channel.toLowerCase()) {
          return false;
        }
      }
      if (filters.since) {
        const sinceDate = new Date(filters.since);
        const itemDate = new Date(item.timestamp);
        if (Number.isFinite(sinceDate.getTime()) && Number.isFinite(itemDate.getTime())) {
          if (itemDate < sinceDate) {
            return false;
          }
        }
      }
      if (filters.search) {
        const keyword = filters.search.toLowerCase();
        const content = resolveNotificationContent(item);
        const text = [
          content.title,
          content.message,
          item.channel ?? '',
          item.status ?? '',
          item.event ?? '',
          item.errorDetail ?? ''
        ]
          .join('\n')
          .toLowerCase();
        if (!text.includes(keyword)) {
          return false;
        }
      }
      return true;
    },
    [filters]
  );

  const filteredWithoutSeverity = useMemo(
    () => items.filter(matchesFilters(true)),
    [items, matchesFilters]
  );

  const severityBreakdown = useMemo(() => {
    return filteredWithoutSeverity.reduce(
      (acc, item) => {
        acc[item.severity] += 1;
        return acc;
      },
      { info: 0, warning: 0, error: 0 }
    );
  }, [filteredWithoutSeverity]);

  const filteredItems = useMemo(
    () => filteredWithoutSeverity.filter(matchesFilters(false)),
    [filteredWithoutSeverity, matchesFilters]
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

  const applyFilters = () => {
    const sinceIso = fromInputValue(sinceInput);
    dispatch(setNotificationStatus(statusFilter));
    dispatch(setNotificationChannel(channelFilter));
    dispatch(setNotificationUnreadOnly(unreadOnly));
    dispatch(setNotificationSince(sinceIso));
    dispatch(setNotificationSearch(searchInput.trim()));
    void dispatch(
      fetchNotifications({ limit: 15, unreadOnly: unreadOnly ? true : undefined })
    );
  };

  const handleSinceChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSinceInput(event.target.value);
  };

  const handleReset = () => {
    dispatch(resetNotificationFilters());
    setStatusFilter('');
    setChannelFilter('');
    setSinceInput('');
    setSearchInput('');
    setUnreadOnly(false);
    void dispatch(fetchNotifications({ limit: 15 }));
  };

  const handleSeveritySelect = (value: 'all' | 'info' | 'warning' | 'error') => {
    dispatch(setNotificationSeverity(value));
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
      setHaltDiagnosticsTitle(title);
      if (!token) {
        setHaltDiagnosticsError(l('Unable to load details: authentication is missing', '无法获取详情：缺少认证信息'));
        setHaltDiagnostics(null);
        setHaltDiagnosticsOpen(true);
        return;
      }
      setHaltDiagnosticsLoading(true);
      setHaltDiagnosticsError(null);
      setHaltDiagnosticsOpen(true);
      try {
        const payload = await fetchGlobalHaltDiagnostics(token);
        setHaltDiagnostics(payload);
      } catch (error) {
        if (error instanceof RiskApiError) {
          setHaltDiagnosticsError(error.message);
        } else {
          setHaltDiagnosticsError(l('Failed to load global halt details', '加载全局停牌详情失败'));
        }
      } finally {
        setHaltDiagnosticsLoading(false);
      }
    },
    [token]
  );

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
            <button type="button" className={styles.settingsButton} onClick={() => setSettingsOpen(true)}>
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
              <label htmlFor="filterSeverity">{l('Severity', '级别')}</label>
              <div className={styles.severityTabs}>
                {(Object.keys(severityLabels) as Array<'all' | 'info' | 'warning' | 'error'>).map((key) => {
                  const count =
                    key === 'all'
                      ? filteredWithoutSeverity.length
                      : severityBreakdown[key as 'info' | 'warning' | 'error'];
                  const active = filters.severity === key;
                  return (
                    <button
                      type="button"
                      key={key}
                      className={`${styles.severityTab} ${active ? styles.severityTabActive : ''}`.trim()}
                      onClick={() => handleSeveritySelect(key)}
                    >
                      <span>{l(key === 'all' ? 'All' : key.charAt(0).toUpperCase() + key.slice(1), key === 'all' ? '全部' : key === 'info' ? '信息' : key === 'warning' ? '警告' : '错误')}</span>
                      <span className={styles.severityCount}>{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className={styles.filterControls}>
              <div className={styles.filterField}>
                <label htmlFor="notificationStatus">{l('Status', '状态')}</label>
                <select
                  id="notificationStatus"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  {availableStatuses.map((value) => (
                    <option key={value || 'all'} value={value}>
                      {value ? value.toUpperCase() : l('All', '全部')}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.filterField}>
                <label htmlFor="notificationChannel">{l('Channel', '渠道')}</label>
                <select
                  id="notificationChannel"
                  value={channelFilter}
                  onChange={(event) => setChannelFilter(event.target.value)}
                >
                  <option value="">{l('All', '全部')}</option>
                  {availableChannels.map((channel) => (
                    <option key={channel} value={channel}>
                      {channel}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.filterField}>
                <label htmlFor="notificationSince">{l('Since', '起始时间')}</label>
                <input
                  id="notificationSince"
                  type="datetime-local"
                  value={sinceInput}
                  onChange={handleSinceChange}
                />
              </div>
              <div className={styles.filterField}>
                <label htmlFor="notificationSearch">{l('Keyword', '关键字')}</label>
                <input
                  id="notificationSearch"
                  type="search"
                  placeholder={l('Title / content / channel', '标题 / 内容 / 渠道')}
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                />
              </div>
              <div className={styles.filterToggle}>
                <label htmlFor="notificationUnreadOnly">{l('Unread Only', '仅未读')}</label>
                <label className={styles.switch}>
                  <input
                    id="notificationUnreadOnly"
                    type="checkbox"
                    checked={unreadOnly}
                    onChange={(event) => setUnreadOnly(event.target.checked)}
                  />
                  <span className={styles.slider} />
                </label>
              </div>
            </div>
            <div className={styles.filterActions}>
              <button type="button" className={styles.primaryButton} onClick={applyFilters}>
                {l('Apply Filters', '应用筛选')}
              </button>
              <button type="button" className={styles.ghostButton} onClick={handleReset}>
                {l('Reset', '重置')}
              </button>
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
        open={haltDiagnosticsOpen}
        onClose={() => setHaltDiagnosticsOpen(false)}
        title={haltDiagnosticsTitle}
        size="md"
      >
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
    </>
  );
}

export default NotificationCenterModal;
