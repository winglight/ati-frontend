import { useState, useSyncExternalStore } from 'react';
import Modal from '@components/modals/Modal';
import { useTranslation } from '@i18n';
import { addWatchlistItem, fetchWatchlist } from '@services/watchlistApi';
import { store } from '@store/index';
import { addToast } from '@store/slices/toastSlice';
import type { WatchlistGroup } from '@features/dashboard/types';
import styles from './AddToWatchlistButton.module.css';

interface Props {
  symbol: string;
  className?: string;
  label?: string;
}

export default function AddToWatchlistButton({ symbol, className, label }: Props) {
  const { t } = useTranslation();
  const token = useSyncExternalStore(
    store.subscribe,
    () => store.getState().auth.token,
    () => null
  );
  const [groups, setGroups] = useState<WatchlistGroup[]>([]);
  const [groupId, setGroupId] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const normalizedSymbol = symbol.trim().toUpperCase();

  const add = async (targetGroupId: string) => {
    const token = store.getState().auth.token;
    if (!token || !normalizedSymbol || !targetGroupId) return;
    setBusy(true);
    setError(null);
    try {
      await addWatchlistItem(token, targetGroupId, normalizedSymbol);
      setOpen(false);
      store.dispatch(addToast({
        message: t('watchlistAction.added', { symbol: normalizedSymbol }),
        variant: 'success'
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('watchlistAction.failed'));
    } finally {
      setBusy(false);
    }
  };

  const begin = async () => {
    const token = store.getState().auth.token;
    if (!token || !normalizedSymbol || busy) return;
    setBusy(true);
    setError(null);
    try {
      const loaded = await fetchWatchlist(token);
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
      setError(reason instanceof Error ? reason.message : t('watchlistAction.failed'));
      setOpen(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={className} disabled={!token || !normalizedSymbol || busy} onClick={() => void begin()}>
        {busy ? t('watchlistAction.adding') : label ?? t('watchlistAction.watch')}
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
