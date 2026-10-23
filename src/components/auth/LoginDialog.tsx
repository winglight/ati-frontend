import { FormEvent, useEffect, useRef, useState } from 'react';
import { useTopModalDismiss } from '@utils/modalDismiss';
import styles from './LoginDialog.module.css';
import actions from './AuthActions.module.css';
import { fetchCurrentEula, type EulaPayload } from '@services/licenseApi';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface LoginDialogProps {
  open: boolean;
  loading?: boolean;
  error?: string;
  onCancel?: () => void;
  onSubmit: (credentials: {
    username: string;
    password: string;
    acceptedEulaVersion?: string;
  }) => void;
}

function LoginDialog({ open, loading = false, error, onSubmit, onCancel }: LoginDialogProps) {
  useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const { handleBackdropClick } = useTopModalDismiss(open, () => { if (!loading) onCancel?.(); }, { dialogRef });
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [eula, setEula] = useState<EulaPayload | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [consentUsername, setConsentUsername] = useState('');
  useEffect(() => { setAgreed(false); }, [username]);
  useEffect(() => {
    let active = true;
    setAgreed(false);
    setEula(null);
    if (open) void fetchCurrentEula().then((value) => { if (active) setEula(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (open && usernameRef.current) {
      usernameRef.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setUsername('');
      if (passwordRef.current) passwordRef.current.value = '';
      if (usernameRef.current) usernameRef.current.value = '';
    }
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      return;
    }
    const syncCredentialsFromDom = () => {
      const nextUsername = usernameRef.current?.value ?? '';
      const nextPassword = passwordRef.current?.value ?? '';
      setUsername((currentUsername) =>
        currentUsername === nextUsername ? currentUsername : nextUsername,
      );
      setPassword((currentPassword) =>
        currentPassword === nextPassword ? currentPassword : nextPassword,
      );
    };

    const frameId = window.requestAnimationFrame(syncCredentialsFromDom);
    const timeoutId = window.setTimeout(syncCredentialsFromDom, 250);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timeoutId);
    };
  }, [open]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submittedUsername = (usernameRef.current?.value ?? username).trim();
    const submittedPassword = passwordRef.current?.value ?? password;
    if (!submittedUsername || !submittedPassword.trim() || loading) {
      return;
    }
    setUsername(submittedUsername);
    setPassword(submittedPassword);
    onSubmit({
      username: submittedUsername,
      password: submittedPassword,
      acceptedEulaVersion: agreed && eula && consentUsername === submittedUsername ? eula.version : undefined
    });
  };

  if (!open) {
    return null;
  }

  return (
    <div className={styles.overlay} role="presentation" onClick={handleBackdropClick}>
      <div
        className={styles.dialog}
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-dialog-title"
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'input:not(:disabled), button:not(:disabled), a[href], summary',
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <h2 id="login-dialog-title" className={styles.title}>
          {l('Welcome Back', '欢迎登录')}
        </h2>
        <p className={styles.subtitle}>{l('Enter your username and password to continue.', '请输入您的账号密码以继续使用控制台功能。')}</p>
        {error ? <div className={styles.error} role="alert">{error}</div> : null}
        <form className={styles.form} onSubmit={handleSubmit} autoComplete="off">
          <label className={styles.field}>
            <span className={styles.label}>{l('Username', '用户名')}</span>
            <input
              ref={usernameRef}
              className={styles.input}
              id="login-username"
              name="username"
              type="text"
              autoComplete="off"
              placeholder={l('Enter username', '请输入用户名')}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={loading}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>{l('Password', '密码')}</span>
            <input
              ref={passwordRef}
              className={styles.input}
              id="login-password"
              name="password"
              type="password"
              autoComplete="off"
              placeholder={l('Enter password', '请输入密码')}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={loading}
            />
          </label>
          <label className={styles.optionCard}>
            <input className={styles.optionCheckbox} type="checkbox" checked={agreed}
              disabled={loading || !eula} onChange={(event) => {
                setAgreed(event.target.checked);
                setConsentUsername((usernameRef.current?.value ?? username).trim());
              }} />
            <span className={styles.optionTexts}>
              <span className={styles.optionTitle}>{l('I have read and agree to the current terms', '我已阅读并同意当前用户协议')}</span>
              <a className={styles.eulaLink} href="https://ati.broyustudio.com/terms" target="_blank" rel="noreferrer">{l('Read terms', '查看用户协议')}{eula ? ` (${eula.version})` : ''}</a>
            </span>
          </label>
          {eula ? <details><summary>{l('View this version', '查看此版本全文')}</summary><div style={{ whiteSpace: 'pre-wrap', maxHeight: '25vh', overflow: 'auto' }}>{eula.content}</div></details> : null}
          <div className={`${actions.actions} ${styles.actions}`}>
            {onCancel ? <button className={actions.secondary} type="button" disabled={loading} onClick={onCancel}>{l('Back to recovery', '返回会话恢复')}</button> : null}
            <button
              type="submit"
              className={actions.primary}
              aria-busy={loading}
              disabled={loading}
            >
              {loading ? l('Signing In…', '登录中…') : l('Sign In', '登录')}
            </button>
          </div>
        </form>
        <p className={styles.helper}>{l('Your session data will be restored after sign-in.', '登录成功后将自动恢复您的会话数据。')}</p>
      </div>
    </div>
  );
}

export default LoginDialog;
