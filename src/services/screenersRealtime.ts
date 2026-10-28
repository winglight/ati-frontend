import { subscribeWebSocket, type WebSocketSubscription } from './websocketHub';
import type { ScreenerRealtimeEnvelope } from '@features/screeners/types';

const TOPICS = ['screener.runtime.summary', 'screener.runtime.event', 'screener.preview.event'] as const;

export interface ScreenersRealtimeHandlers {
  tokenProvider: () => string | null;
  onEnvelope: (envelope: ScreenerRealtimeEnvelope) => void;
  onUnavailable?: () => void;
  onConnectionChange?: (connected: boolean) => void;
}

export const subscribeScreenersRealtime = (
  handlers: ScreenersRealtimeHandlers
): WebSocketSubscription => {
  const subscription: WebSocketSubscription = subscribeWebSocket({
    name: 'screeners',
    tokenProvider: handlers.tokenProvider,
    onOpen: () => {
      handlers.onConnectionChange?.(true);
      subscription.send({ action: 'subscribe', topics: [...TOPICS] });
    },
    onClose: () => handlers.onConnectionChange?.(false),
    onError: () => handlers.onConnectionChange?.(false),
    onMessage: (data) => {
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch {
        return;
      }
      if (!value || typeof value !== 'object') {
        return;
      }
      const error = value as Record<string, unknown>;
      if (
        error.type === 'error' && error.action === 'subscribe'
        && error.topic === 'screener.runtime.summary'
        && error.code === 'screeners_service_unavailable'
      ) {
        handlers.onUnavailable?.();
        return;
      }
      const envelope = value as Partial<ScreenerRealtimeEnvelope>;
      if (!TOPICS.includes(envelope.event as typeof TOPICS[number]) || !envelope.payload) {
        return;
      }
      handlers.onEnvelope(envelope as ScreenerRealtimeEnvelope);
    }
  });
  return subscription;
};

