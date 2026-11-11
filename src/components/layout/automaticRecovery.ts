// One automatic reload per tab session, including repeated failures after reload.
// Fail closed if storage is unavailable: an in-memory flag cannot survive reload.
export const recoveryStorageKey = 'ati.errorRecovery.reloadAttempted';
export const recoveryDelayMs = 3000;
export function scheduleAutomaticRecovery(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  reload: () => void,
  schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout> = setTimeout,
  cancel: (timer: ReturnType<typeof setTimeout>) => void = clearTimeout
): (() => void) | null {
  try { if (storage.getItem(recoveryStorageKey)) return null; } catch { return null; }
  const timer = schedule(() => {
    try {
      if (storage.getItem(recoveryStorageKey)) return;
      storage.setItem(recoveryStorageKey, '1');
      if (storage.getItem(recoveryStorageKey) !== '1') return;
    } catch { return; }
    reload();
  }, recoveryDelayMs);
  return () => cancel(timer);
}
