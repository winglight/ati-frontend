import notificationsReducer, {
  markNotificationRead,
  mergeNotificationsSnapshot,
  pushNotification
} from './notificationsSlice';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const runTests = () => {
  const initialState = notificationsReducer(undefined, { type: 'init' });
  assert(initialState.items.length === 0, '初始通知列表应为空');

  const first = notificationsReducer(
    initialState,
    pushNotification({
      id: 'n1',
      severity: 'warning',
      title: '风险告警 · MES',
      message: 'Add-on orders are disabled while position is open',
      timestamp: '2026-02-18T01:00:00.000Z',
      channel: 'risk.alert',
      event: 'strategy.order.blocked'
    })
  );
  assert(first.items.length === 1, '首次通知应成功写入');

  const readOnce = notificationsReducer(first, markNotificationRead('n1'));
  assert(readOnce.items[0]?.read === true, '通知应可标记为已读');

  const throttled = notificationsReducer(
    readOnce,
    pushNotification({
      id: 'n2',
      severity: 'warning',
      title: '风险告警 · MES',
      message: 'Add-on orders are disabled while position is open',
      timestamp: '2026-02-18T01:00:20.000Z',
      channel: 'risk.alert',
      event: 'strategy.order.blocked'
    })
  );
  assert(throttled.items.length === 1, '节流窗口内重复通知不应新增');
  assert(throttled.items[0]?.timestamp === '2026-02-18T01:00:20.000Z', '节流命中后应刷新通知时间');
  assert(throttled.items[0]?.read === false, '节流命中后应恢复未读状态');

  const outsideWindow = notificationsReducer(
    throttled,
    pushNotification({
      id: 'n3',
      severity: 'warning',
      title: '风险告警 · MES',
      message: 'Add-on orders are disabled while position is open',
      timestamp: '2026-02-18T01:01:31.000Z',
      channel: 'risk.alert',
      event: 'strategy.order.blocked'
    })
  );
  assert(outsideWindow.items.length === 2, '超过节流窗口后应新增通知');

  const duplicateId = notificationsReducer(
    outsideWindow,
    pushNotification({
      id: 'n3',
      severity: 'warning',
      title: '风险告警 · MES',
      message: 'Updated duplicate id payload',
      timestamp: '2026-02-18T01:02:31.000Z',
      channel: 'risk.alert',
      event: 'strategy.order.blocked'
    })
  );
  assert(duplicateId.items.length === 2, '重复 ID 的通知应被覆盖而不是重复插入');
  assert(duplicateId.items[0]?.id === 'n3', '重复 ID 覆盖后应保留原有标识');
  assert(duplicateId.items[0]?.message === 'Updated duplicate id payload', '重复 ID 覆盖后应刷新内容');

  const snapshot = notificationsReducer(
    duplicateId,
    mergeNotificationsSnapshot({
      total: 2,
      items: [
        {
          id: 'n3',
          severity: 'error',
          title: '服务重启通知',
          message: 'Market data restarted',
          timestamp: '2026-02-18T01:03:31.000Z',
          channel: 'system'
        },
        {
          id: 'sys:market-data-1',
          severity: 'warning',
          title: 'Market Data Recovery Escalated',
          message: 'IB restart requested',
          timestamp: '2026-02-18T01:04:31.000Z',
          channel: 'system'
        }
      ]
    })
  );
  assert(snapshot.items.length === 3, '通知快照应合并新增通知并覆盖重复 ID');
  assert(snapshot.items[0]?.id === 'sys:market-data-1', '通知快照应按时间倒序排列');
  assert(snapshot.unreadCount === snapshot.unreadIds.length, '快照合并后未读计数应保持同步');

  const riskBeforeNewerSystem = notificationsReducer(
    initialState,
    mergeNotificationsSnapshot({
      items: [
        {
          id: 'risk-old',
          severity: 'warning',
          title: '风险告警 · MES',
          message: 'Position risk threshold reached',
          timestamp: '2026-02-18T01:00:00.000Z',
          channel: 'risk.alert',
          event: 'strategy.risk.threshold'
        },
        {
          id: 'system-newer',
          severity: 'info',
          title: '系统通知',
          message: 'Runtime is ready',
          timestamp: '2026-02-18T01:05:00.000Z',
          channel: 'system'
        }
      ]
    })
  );
  const throttledBehindNewerSystem = notificationsReducer(
    riskBeforeNewerSystem,
    pushNotification({
      id: 'risk-duplicate',
      severity: 'warning',
      title: '风险告警 · MES',
      message: 'Position risk threshold reached',
      timestamp: '2026-02-18T01:00:20.000Z',
      channel: 'risk.alert',
      event: 'strategy.risk.threshold'
    })
  );
  assert(
    throttledBehindNewerSystem.items.map((item) => item.id).join(',') === 'system-newer,risk-old',
    '节流合并通知后仍应按时间倒序排列'
  );

  let bulk = snapshot;
  for (let index = 0; index < 180; index += 1) {
    bulk = notificationsReducer(
      bulk,
      pushNotification({
        id: `bulk-${index}`,
        severity: 'info',
        title: `通知-${index}`,
        message: `测试消息-${index}`,
        timestamp: new Date(1739836800000 + index * 1000).toISOString(),
        channel: 'orders'
      })
    );
  }
  assert(bulk.items.length <= 100, '通知列表应受上限约束');
  assert(bulk.unreadIds.length <= 100, '未读 ID 列表应与通知列表同步裁剪');
  assert(bulk.unreadCount === bulk.unreadIds.length, '未读计数应与未读 ID 数量一致');
};

runTests();
