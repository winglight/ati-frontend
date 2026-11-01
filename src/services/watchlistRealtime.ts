import { subscribeWebSocket, type WebSocketSubscription } from './websocketHub';
import { mapWatchlistGroups, type WatchlistVersion } from './watchlistApi';
import type { WatchlistGroup } from '@features/dashboard/types';

export const WATCHLIST_TOPIC = 'watchlist.changed';

/** Full snapshots tolerate gaps; older and duplicate frames never roll state back. */
export class WatchlistSnapshotOrder {
  private last: WatchlistVersion | undefined;
  private allowEpochChange = true;
  reconnected(): void { this.allowEpochChange = true; }
  accept(version: WatchlistVersion | undefined, fromSocket = false): boolean {
    if (!version) return !this.last; // Legacy HTTP bootstrap only, never replace versioned state.
    if (this.last?.epoch === version.epoch && version.sequence <= this.last.sequence) return false;
    if (this.last && this.last.epoch !== version.epoch && !(fromSocket && this.allowEpochChange)) return false;
    this.last = version;
    if (fromSocket) this.allowEpochChange = false;
    return true;
  }
}

export const subscribeWatchlistRealtime = (handlers: {
  tokenProvider: () => string | null;
  onSnapshot: (groups: WatchlistGroup[]) => void;
  onOpen?: () => void;
  onUnavailable?: () => void;
}, subscribe: typeof subscribeWebSocket = subscribeWebSocket): WebSocketSubscription => {
  const subscription = subscribe({
    name: 'watchlist', tokenProvider: handlers.tokenProvider,
    onOpen: () => {
      handlers.onOpen?.();
      subscription.send({ action: 'subscribe', topics: [WATCHLIST_TOPIC] });
    },
    onMessage: (data) => {
      let frame;
      try { frame = JSON.parse(data); } catch { return; }
      if (frame?.type === 'error' && frame.topic === WATCHLIST_TOPIC) {
        handlers.onUnavailable?.(); return;
      }
      if (frame?.type !== 'event' || frame.event !== WATCHLIST_TOPIC || !Array.isArray(frame.payload?.groups)) return;
      const version = frame.payload.watchlistVersion;
      if (!version || typeof version.epoch !== 'string' || !version.epoch
          || !Number.isSafeInteger(version.sequence) || version.sequence < 0) return;
      handlers.onSnapshot(mapWatchlistGroups(frame.payload));
    }
  });
  return subscription;
};
