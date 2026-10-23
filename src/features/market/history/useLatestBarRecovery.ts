import { useEffect, useRef } from 'react';

/** One catch-up attempt per uncovered fill; a late/missing bar is not a poll. */
export const useLatestBarRecovery = (
  recoveryKey: string | null,
  onLoadLater?: () => void
): void => {
  const attemptedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!recoveryKey || !onLoadLater || attemptedKey.current === recoveryKey) return;
    attemptedKey.current = recoveryKey;
    onLoadLater();
  }, [onLoadLater, recoveryKey]);
};
