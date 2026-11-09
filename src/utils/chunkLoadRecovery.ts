type PreloadErrorEvent = Event & { payload?: unknown };

function messageFrom(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' ? reason : '';
}

export function isDynamicImportFailure(reason: unknown): boolean {
  const message = messageFrom(reason);
  return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk \S+ failed/i.test(message);
}

export function installChunkLoadRecovery(target: Window = window) {
  const markerTarget = target as Window & { __ALGO_TRADER_CHUNK_RECOVERY__?: boolean };
  if (markerTarget.__ALGO_TRADER_CHUNK_RECOVERY__) return;
  markerTarget.__ALGO_TRADER_CHUNK_RECOVERY__ = true;

  target.addEventListener('vite:preloadError', (rawEvent) => {
    const event = rawEvent as PreloadErrorEvent;
    if (!isDynamicImportFailure(event.payload)) return;

    // Let the route boundary show a user-operated retry. Never reload the page
    // automatically: a deployment must not discard drafts or in-flight commands.
  });
}
