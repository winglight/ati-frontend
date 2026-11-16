import { useEffect, useState, useSyncExternalStore } from 'react';
import Modal from '@components/modals/Modal';
import { useTranslation } from '@i18n';
import { addWatchlistItem, fetchWatchlist } from '@services/watchlistApi';
import { store } from '@store/index';
import { addToast } from '@store/slices/toastSlice';
import type { WatchlistGroup } from '@features/dashboard/types';
import { authenticatedScope } from '../hooks/useAuthenticatedScope';
import { browserSession } from '@services/browserSession';
import styles from './AddToWatchlistButton.module.css';

interface Props {
  symbol: string;
  className?: string;
  label?: string;
  iconOnly?: boolean;
  /** The page owns bootstrap and push updates. null means not loaded yet. */
  watchlistGroups?: WatchlistGroup[] | null;
  onWatchlistChange?: (groups: WatchlistGroup[]) => void;
}

const currentScope = () => authenticatedScope(store.getState(), browserSession.getGeneration());

export default function AddToWatchlistButton({ symbol, className, label, iconOnly = false, watchlistGroups, onWatchlistChange }: Props) {
  const { t } = useTranslation();
  const scopeKey = useSyncExternalStore(
    store.subscribe,
    currentScope,
    () => null
  );
  const [groups, setGroups] = useState<WatchlistGroup[]>([]);
  const [groupId, setGroupId] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const normalizedSymbol = symbol.trim().toUpperCase();
  const watchlistKnown = Array.isArray(watchlistGroups);
  const isWatched = Boolean(watchlistGroups?.some((group) => group.items.some((item) => item.symbol === normalizedSymbol)));

  useEffect(() => {
    setGroups([]);
    setGroupId('');
    setOpen(false);
    setBusy(false);
    setError(null);
  }, [scopeKey]);

  const add = async (targetGroupId: string) => {
    const token = store.getState().auth.token;
    if (!token || !normalizedSymbol || !targetGroupId) return;
    const expectedScope = currentScope();
    setBusy(true);
    setError(null);
    try {
      const updated = await addWatchlistItem(token, targetGroupId, normalizedSymbol);
      if (currentScope() !== expectedScope) return;
      setGroups(updated);
      onWatchlistChange?.(updated);
      setOpen(false);
      store.dispatch(addToast({
        message: t('watchlistAction.added', { symbol: normalizedSymbol }),
        variant: 'success'
      }));
    } catch (reason) {
      if (currentScope() !== expectedScope) return;
      setError(reason instanceof Error ? reason.message : t('watchlistAction.failed'));
    } finally {
      if (currentScope() === expectedScope) setBusy(false);
    }
  };

  const begin = async () => {
    const token = store.getState().auth.token;
    if (!token || !normalizedSymbol || busy || (iconOnly && (!watchlistKnown || isWatched))) return;
    const expectedScope = currentScope();
    setBusy(true);
    setError(null);
    try {
      const loaded = watchlistGroups ?? await fetchWatchlist(token);
      if (currentScope() !== expectedScope) return;
      setGroups(loaded);
      if (!loaded.length) {
        setError(t('watchlistAction.noGroups'));
        setOpen(true);
      } else if (loaded.length === 1) {
        setBusy(false);
        await add(loaded[0].id);
        return;
      } else {
        setGroupId(loaded[0].id);
        setOpen(true);
      }
    } catch (reason) {
      if (currentScope() !== expectedScope) return;
      setError(reason instanceof Error ? reason.message : t('watchlistAction.failed'));
      setOpen(true);
    } finally {
      if (currentScope() === expectedScope) setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`${className ?? ''} ${iconOnly ? styles.iconButton : ''} ${iconOnly && isWatched ? styles.iconButtonWatched : ''}`.trim()}
        disabled={!scopeKey || !normalizedSymbol || busy || (iconOnly && (!watchlistKnown || isWatched))}
        aria-label={iconOnly ? t(isWatched ? 'watchlistAction.watched' : 'watchlistAction.watchAria', { symbol: normalizedSymbol }) : undefined}
        aria-pressed={iconOnly ? isWatched : undefined}
        title={iconOnly ? t(isWatched ? 'watchlistAction.watched' : 'watchlistAction.watchAria', { symbol: normalizedSymbol }) : undefined}
        onClick={() => void begin()}
      >
        {iconOnly ? (
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M2.2 12s3.5-5.6 9.8-5.6S21.8 12 21.8 12 18.3 17.6 12 17.6 2.2 12 2.2 12Z" />
            <circle cx="12" cy="12" r="2.7" />
          </svg>
        ) : busy ? t('watchlistAction.adding') : label ?? t('watchlistAction.watch')}
      </button>
      <Modal open={open} title={t('watchlistAction.title', { symbol: normalizedSymbol })} size="md" onClose={() => setOpen(false)}>
        <div className={styles.content}>
          {groups.length ? (
            <label>
              <span>{t('watchlistAction.selectGroup')}</span>
              <select value={groupId} onChange={(event) => setGroupId(event.target.value)}>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>
          ) : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.actions}>
            <button type="button" onClick={() => setOpen(false)}>{t('modals.common.cancel')}</button>
            {groups.length ? <button type="button" disabled={busy || !groupId} onClick={() => void add(groupId)}>{busy ? t('watchlistAction.adding') : t('watchlistAction.add')}</button> : null}
          </div>
        </div>
      </Modal>
    </>
  );
}
