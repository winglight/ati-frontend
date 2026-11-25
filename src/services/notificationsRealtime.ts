import type { AppDispatch } from '@store/index';
import type { NotificationItem } from '@features/dashboard/types';
import { isCopilotNotification } from '@utils/browserNotifications';
import { setConnectionStatus, setHeartbeat } from '@store/slices/realtimeSlice';
import { mergeNotificationsSnapshot, pushNotification } from '@store/slices/notificationsSlice';
import { mapNotificationRecord, type NotificationRecordPayload } from './notificationsApi';
import {
  subscribeWebSocket,
  type WebSocketSubscription
} from './websocketHub';

interface NotificationsRealtimeClientOptions {
  dispatch: AppDispatch;
  tokenProvider: () => string | null;
  onCopilotNotification?: (notification: NotificationItem) => void;
}

interface WebSocketEnvelope {
  type?: string;
  event?: string;
  payload?: unknown;
  timestamp?: string;
  action?: string;
}

interface NotificationsSnapshotPayload {
  items?: NotificationRecordPayload[] | null;
  total?: number | null;
}

export class NotificationsRealtimeClient {
  private socketHandle: WebSocketSubscription | null = null;
  private started = false;
  private readonly deliveredCopilot = new Set<string>();

  private readonly dispatch: AppDispatch;
  private readonly tokenProvider: () => string | null;
  private readonly onCopilotNotification: NotificationsRealtimeClientOptions['onCopilotNotification'];

  constructor(options: NotificationsRealtimeClientOptions) {
    this.dispatch = options.dispatch;
    this.tokenProvider = options.tokenProvider;
    this.onCopilotNotification = options.onCopilotNotification;
  }

  async connect() {
    if (this.started) {
      return;
    }
    this.started = true;
    this.openSocket();
  }

  async disconnect() {
    this.started = false;
    this.socketHandle?.dispose();
    this.socketHandle = null;
  }

  private openSocket() {
    const token = this.tokenProvider();
    if (!token) {
      this.dispatch(setConnectionStatus({ channel: 'notifications', status: 'disconnected' }));
      return;
    }
    this.dispatch(setConnectionStatus({ channel: 'notifications', status: 'connecting' }));
    this.socketHandle?.dispose();
    this.socketHandle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: this.tokenProvider,
      onOpen: () => {
        this.dispatch(setConnectionStatus({ channel: 'notifications', status: 'connected' }));
        this.send({ action: 'subscribe', topics: ['notifications'] });
      },
      onMessage: (data) => {
        this.handleMessage(data);
      },
      onError: () => {
        this.dispatch(setConnectionStatus({ channel: 'notifications', status: 'connecting' }));
      },
      onClose: () => {
        this.dispatch(setConnectionStatus({ channel: 'notifications', status: 'disconnected' }));
      }
    });
  }

  private send(message: Record<string, unknown>) {
    this.socketHandle?.send(message);
  }

  private handleMessage(raw: string) {
    let envelope: WebSocketEnvelope;
    try {
      envelope = JSON.parse(raw) as WebSocketEnvelope;
    } catch (error) {
      console.warn('无法解析通知 WebSocket 消息：', raw, error);
      return;
    }

    switch (envelope.type) {
      case 'event':
        this.handleEvent(envelope);
        break;
      case 'pong':
        this.dispatch(
          setHeartbeat({
            channel: 'notifications',
            timestamp: new Date().toISOString()
          })
        );
        break;
      default:
        break;
    }
  }

  private handleEvent(envelope: WebSocketEnvelope) {
    if (envelope.event !== 'notifications') {
      return;
    }

    const payload = envelope.payload as NotificationRecordPayload | NotificationsSnapshotPayload | undefined;
    if (!payload) {
      return;
    }

    if (Array.isArray((payload as NotificationsSnapshotPayload).items)) {
      const snapshot = payload as NotificationsSnapshotPayload;
      this.dispatch(
        mergeNotificationsSnapshot({
          items: (snapshot.items ?? []).map(mapNotificationRecord),
          total: typeof snapshot.total === 'number' ? snapshot.total : undefined,
          receivedAt: envelope.timestamp ?? new Date().toISOString()
        })
      );
      this.markHeartbeat(envelope.timestamp);
      return;
    }

    const record = payload as NotificationRecordPayload;
    const notification = mapNotificationRecord(record);
    if (!record.desktopOnly) {
      this.dispatch(pushNotification(notification));
    }
    if (isCopilotNotification(notification.event) && !notification.read && !this.deliveredCopilot.has(notification.id)) {
      this.deliveredCopilot.add(notification.id);
      if (this.deliveredCopilot.size > 300) {
        const oldest = this.deliveredCopilot.values().next().value;
        if (oldest !== undefined) this.deliveredCopilot.delete(oldest);
      }
      this.onCopilotNotification?.(notification);
    }
    this.markHeartbeat(envelope.timestamp);
  }

  private markHeartbeat(timestamp?: string) {
    let latency: number | undefined;
    if (timestamp) {
      const eventTime = Date.parse(timestamp);
      if (!Number.isNaN(eventTime)) {
        latency = Math.max(0, Date.now() - eventTime);
      }
    }

    this.dispatch(
      setHeartbeat({
        channel: 'notifications',
        timestamp: new Date().toISOString(),
        latencyMs: latency
      })
    );
  }
}

export default NotificationsRealtimeClient;
