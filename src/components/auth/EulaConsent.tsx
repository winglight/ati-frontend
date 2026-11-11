import { localizeAuthError } from '@utils/localizeAuthError';
import { useEffect, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { acceptSessionEula, checkCurrentEula, logoutSession } from '@store/thunks/auth';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import { useTopModalDismiss } from '@utils/modalDismiss';
import styles from './LoginDialog.module.css';
import actions from './AuthActions.module.css';
import i18n, { useTranslation } from '@i18n';
const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

// The same sign-in modal surface is used when restored sessions need new consent.
// No redirect or independent agreement page is needed.
export default function EulaConsent() {
  useTranslation();
  const dispatch = useAppDispatch();
  const { eula, consentStatus, consentError } = useAppSelector((state) => state.auth);
  const [agreed, setAgreed] = useState(false);
  const checkbox = useRef<HTMLInputElement>(null);
  // This is a mandatory auth gate, not a dismissible business dialog. Register
  // it so Escape cannot reach an underlying surface or implicitly accept terms.
  useTopModalDismiss(Boolean(consentStatus && consentStatus !== 'checking' && consentStatus !== 'accepted'), () => undefined);
  useEffect(() => { setAgreed(false); }, [eula?.version]);
  useEffect(() => { checkbox.current?.focus(); }, [eula?.version, consentStatus]);
  // Both route guards stay closed while consent is unresolved. A background
  // lookup is ordinary page loading, not a request for the user to agree again.
  if (!consentStatus || consentStatus === 'checking') return <LoadingIndicator />;
  if (consentStatus === 'accepted') return null;
  return <div className={styles.overlay} role="presentation">
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="EULA agreement"
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled), a[href], summary');
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <h2 className={styles.title}>{l('Complete sign-in', '完成登录')}</h2>
      <p className={styles.subtitle}>{l('Review the current terms to continue', '请确认当前用户协议后继续')}</p>
      {eula ? <>
        <label className={styles.optionCard}>
          <input ref={checkbox} className={styles.optionCheckbox} type="checkbox" checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)} />
          <span className={styles.optionTexts}>
            <span className={styles.optionTitle}>{l('I accept the current terms', '我已阅读并同意当前协议')}</span>
            <a className={styles.eulaLink} href="https://ati.broyustudio.com/terms" target="_blank" rel="noreferrer">{l('Read terms', '查看用户协议')} ({eula.version})</a>
          </span>
        </label>
        <details><summary>{l('View this version', '查看此版本全文')}</summary>
          <div style={{ whiteSpace: 'pre-wrap', maxHeight: '35vh', overflow: 'auto' }}>{eula.content}</div>
        </details>
      </> : null}
      {consentError ? <p className={styles.error} role="alert">{localizeAuthError(consentError)}</p> : null}
      <div className={actions.actions}>
        <button className={actions.secondary} onClick={() => void dispatch(logoutSession())}>{l('Sign out', '退出')}</button>
        <button className={actions.primary} disabled={!eula || !agreed}
          onClick={() => void dispatch(acceptSessionEula(eula?.version))}>{l('Accept and continue', '确认并继续')}</button>
      </div>
      <button className={actions.secondary} onClick={() => void dispatch(checkCurrentEula())}>{l('Refresh agreement', '刷新协议状态')}</button>
    </section>
  </div>;
}
