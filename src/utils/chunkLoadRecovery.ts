const RELOAD_MARKER = 'algo-trader:chunk-reload-at';
const RELOAD_COOLDOWN_MS = 30_000;
const STABLE_PAGE_MS = 10_000;

type PreloadErrorEvent = Event & { payload?: unknown };

function messageFrom(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' ? reason : '';
}

export function isDynamicImportFailure(reason: unknown): boolean {
  const message = messageFrom(reason);
  return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk \S+ failed/i.test(message);
}

function readReloadAt(storage: Storage): number {
  try {
    return Number(storage.getItem(RELOAD_MARKER)) || 0;
  } catch (_error) {
    return 0;
  }
}

function markReload(storage: Storage, now: number) {
  try {
    storage.setItem(RELOAD_MARKER, String(now));
  } catch (_error) {
    // A blocked sessionStorage must not prevent recovery.
  }
}

function clearReloadMarker(storage: Storage) {
  try {
    storage.removeItem(RELOAD_MARKER);
  } catch (_error) {
    // Ignore storage restrictions after the page is stable.
  }
}

export function installChunkLoadRecovery(target: Window = window) {
  const markerTarget = target as Window & { __ALGO_TRADER_CHUNK_RECOVERY__?: boolean };
  if (markerTarget.__ALGO_TRADER_CHUNK_RECOVERY__) return;
  markerTarget.__ALGO_TRADER_CHUNK_RECOVERY__ = true;

  target.addEventListener('vite:preloadError', (rawEvent) => {
    const event = rawEvent as PreloadErrorEvent;
    if (!isDynamicImportFailure(event.payload)) return;

    const now = Date.now();
    if (now - readReloadAt(target.sessionStorage) < RELOAD_COOLDOWN_MS) return;

    event.preventDefault();
    markReload(target.sessionStorage, now);
    target.location.reload();
  });

  target.setTimeout(() => clearReloadMarker(target.sessionStorage), STABLE_PAGE_MS);
}

