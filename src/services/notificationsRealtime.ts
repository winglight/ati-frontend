import type { AppDispatch } from '@store/index';
import { setConnectionStatus, setHeartbeat } from '@store/slices/realtimeSlice';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import { mergeNotificationsSnapshot, pushNotification } from '@store/slices/notificationsSlice';
import { mapNotificationRecord, type NotificationRecordPayload } from './notificationsApi';
import {
  isAuthenticationFailureCloseEvent,
  subscribeWebSocket,
  type WebSocketSubscription
} from './websocketHub';

interface NotificationsRealtimeClientOptions {
  dispatch: AppDispatch;
  tokenProvider: () => string | null;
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

  private readonly dispatch: AppDispatch;
  private readonly tokenProvider: () => string | null;

  constructor(options: NotificationsRealtimeClientOptions) {
    this.dispatch = options.dispatch;
    this.tokenProvider = options.tokenProvider;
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
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          recoverStoredSessionOrLogout(this.dispatch);
          return;
        }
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

    const notification = mapNotificationRecord(payload as NotificationRecordPayload);
    this.dispatch(pushNotification(notification));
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
