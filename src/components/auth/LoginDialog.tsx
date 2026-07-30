import { FormEvent, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { readAutoLoginPreference, readStoredCredentials } from '@store/thunks/auth';
import { fetchCurrentEula, type EulaPayload } from '@services/licenseApi';
import styles from './LoginDialog.module.css';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface LoginDialogProps {
  open: boolean;
  loading?: boolean;
  error?: string;
  onSubmit: (credentials: {
    username: string;
    password: string;
    autoLogin: boolean;
    eulaAccepted: boolean;
  }) => void;
}

function LoginDialog({ open, loading = false, error, onSubmit }: LoginDialogProps) {
  useTranslation();
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [autoLogin, setAutoLogin] = useState(false);
  const [eula, setEula] = useState<EulaPayload | null>(null);
  const [eulaAccepted, setEulaAccepted] = useState(false);
  const [showEula, setShowEula] = useState(false);

  useEffect(() => {
    if (open && usernameRef.current) {
      usernameRef.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setEulaAccepted(false);
    setShowEula(false);
    void fetchCurrentEula()
      .then((payload) => {
        if (active) setEula(payload);
      })
      .catch(() => {
        if (active) setEula(null);
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (typeof window === 'undefined') {
      setAutoLogin(false);
      return;
    }
    const autoLoginPreference = readAutoLoginPreference();
    const storedCredentials = readStoredCredentials();
    const hasStoredCredentials = Boolean(storedCredentials);
    const shouldAutoLogin = autoLoginPreference && hasStoredCredentials;
    setAutoLogin(shouldAutoLogin);
    if (storedCredentials) {
      setUsername(storedCredentials.username);
      if (shouldAutoLogin) {
        setPassword(storedCredentials.password);
      } else {
        setPassword('');
      }
    } else {
      setUsername('');
      if (!shouldAutoLogin) {
        setPassword('');
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open && !autoLogin) {
      setPassword('');
    }
  }, [open, autoLogin]);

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
    if (!submittedUsername || !submittedPassword.trim() || !eulaAccepted || loading) {
      return;
    }
    setUsername(submittedUsername);
    setPassword(submittedPassword);
    onSubmit({
      username: submittedUsername,
      password: submittedPassword,
      autoLogin,
      eulaAccepted
    });
  };

  if (!open) {
    return null;
  }

  return (
    <div className={styles.overlay} role="presentation">
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-dialog-title"
      >
        <h2 id="login-dialog-title" className={styles.title}>
          {l('Welcome Back', '欢迎登录')}
        </h2>
        <p className={styles.subtitle}>{l('Enter your username and password to continue.', '请输入您的账号密码以继续使用控制台功能。')}</p>
        {error ? <div className={styles.error}>{error}</div> : null}
        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.field}>
            <span className={styles.label}>{l('Username', '用户名')}</span>
            <input
              ref={usernameRef}
              className={styles.input}
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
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
              autoComplete="current-password"
              placeholder={l('Enter password', '请输入密码')}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={loading}
            />
          </label>
          <label className={clsx(styles.autoLogin, { [styles.autoLoginDisabled]: loading })}>
            <input
              className={styles.autoLoginCheckbox}
              type="checkbox"
              checked={autoLogin}
              onChange={(event) => setAutoLogin(event.target.checked)}
              disabled={loading}
            />
            <div className={styles.autoLoginTexts}>
              <span className={styles.autoLoginTitle}>{l('Auto Sign-in', '自动登录')}</span>
              <span className={styles.autoLoginDescription}>{l('Remember the username and password and sign in automatically next time.', '记住用户名和密码，下一次自动登录。')}</span>
            </div>
          </label>
          <div className={styles.eulaSection}>
            <label className={styles.eulaRow}>
              <input
                type="checkbox"
                checked={eulaAccepted}
                onChange={(event) => setEulaAccepted(event.target.checked)}
                disabled={loading}
              />
              <span>
                {l('I have read and accept the current EULA', '我已阅读并同意当前 EULA')}
                {eula ? l(` (version ${eula.version})`, `（版本 ${eula.version}）`) : ''}
              </span>
            </label>
            {eula ? (
              <button
                type="button"
                className={styles.eulaButton}
                onClick={() => setShowEula((current) => !current)}
              >
                {showEula ? l('Hide EULA', '收起 EULA') : l('View EULA', '查看 EULA')}
              </button>
            ) : null}
            {showEula && eula ? <pre className={styles.eulaContent}>{eula.content}</pre> : null}
          </div>
          <div className={styles.actions}>
            <button
              type="submit"
              className={clsx(styles.submitButton, { [styles.submitButtonLoading]: loading })}
              disabled={loading || !eulaAccepted}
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
