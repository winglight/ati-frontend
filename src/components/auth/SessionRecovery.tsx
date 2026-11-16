import { localizeAuthError } from '@utils/localizeAuthError';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { useRef, useState, useSyncExternalStore } from 'react';
import i18n, { useTranslation } from '@i18n';
import LoginDialog from './LoginDialog';
import { loadStoredSession, logoutSession, loginWithCredentials } from '@store/thunks/auth';
import { browserSession } from '@services/browserSession';
import styles from './SessionRecovery.module.css';
import actions from './AuthActions.module.css';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

export function SessionRecoveryScreen() {
  useTranslation();
  const dispatch = useAppDispatch();
  const { error, status } = useAppSelector((state) => state.auth);
  const [showLogin, setShowLogin] = useState(false);
  const signInRef = useRef<HTMLButtonElement>(null);
  const loading = status === 'loading';
  return <>
    {!showLogin ? <section className={styles.screen} aria-labelledby="recovery-title">
      <div className={styles.card}>
        <div className={styles.icon} aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 7v5h-5M4 17v-5h5" />
            <path d="M6.1 7a7 7 0 0 1 11.5-1L20 9M4 15l2.4 3A7 7 0 0 0 17.9 17" />
          </svg>
        </div>
        <h1 id="recovery-title" className={styles.title}>{l('Let’s reconnect', '恢复您的会话')}</h1>
        <p className={styles.description}>{l('We couldn’t restore your session. Try again, or sign in to continue.', '暂时无法恢复会话。请重试，或重新登录以继续。')}</p>
        {error ? <p className={styles.error} role="alert">{localizeAuthError(error)}</p> : null}
        <div className={`${actions.actions} ${styles.cardActions}`}>
          <button type="button" className={actions.primary} disabled={loading} aria-busy={loading} onClick={() => void dispatch(loadStoredSession({ explicitRecovery: true }))}>
            {loading ? l('Reconnecting…', '正在恢复…') : l('Retry session', '重试恢复会话')}
          </button>
          <button ref={signInRef} type="button" className={actions.secondary} disabled={loading} onClick={() => setShowLogin(true)}>{l('Sign in again', '重新登录')}</button>
        </div>
      </div>
    </section> : null}
    {showLogin ? <LoginDialog open loading={loading} error={error} onCancel={() => {
      setShowLogin(false);
      requestAnimationFrame(() => signInRef.current?.focus());
    }} onSubmit={(credentials) => { void dispatch(loginWithCredentials(credentials)); }} /> : null}
  </>;
}

export function SessionRecoveryNotice({message, onRecovered}: {message?: string; onRecovered?: () => void} = {}) {
  useTranslation();
  const dispatch = useAppDispatch();
  const { error, token, status } = useAppSelector((state) => state.auth);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const retry = async (logout: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      if (logout) await dispatch(logoutSession());
      else {
        const result = await dispatch(loadStoredSession({ explicitRecovery: true }));
        if (loadStoredSession.fulfilled.match(result)) onRecovered?.();
      }
    }
    finally { pending.current = false; setBusy(false); }
  };
  const recoveryNotice = useSyncExternalStore(browserSession.subscribe, browserSession.getRecoveryNotice, () => null);
  const notice = recoveryNotice ?? error;
  const pendingLogout = browserSession.isLogoutPending();
  if (!message && !pendingLogout && (!notice || !token || status !== 'authenticated')) return null;
  return <section className={styles.notice} aria-label={l('Session status', '会话状态')}>
    <p role={pendingLogout ? 'alert' : 'status'}>{pendingLogout
      ? l('Signed out on this device. Server sign-out is not yet confirmed; this browser will not restore the session automatically.', '本机已退出，服务器注销尚未确认。此浏览器不会自动恢复登录。')
      : message ?? localizeAuthError(notice)}</p>
    <button type="button" className={styles.retryLink} disabled={busy} aria-busy={busy} onClick={() => void retry(pendingLogout)}>
      {busy ? l('Retrying…', '正在重试…') : pendingLogout ? l('Retry logout', '重试退出') : l('Retry session', '重试恢复会话')}
    </button>
  </section>;
}
