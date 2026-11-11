import { Component, type ErrorInfo, type ReactNode } from 'react';
import { store } from '@store/index';
import { addToast } from '@store/slices/toastSlice';
import i18n from '@i18n';
import styles from './AppErrorBoundary.module.css';
import { scheduleAutomaticRecovery } from './automaticRecovery';

interface AppErrorBoundaryProps {
  children: ReactNode;
  compact?: boolean;
  onDismiss?: () => void;
  resetKeys?: readonly unknown[];
}

interface AppErrorBoundaryState {
  error: Error | null;
  errorInfo: ErrorInfo | null;
  copied: boolean;
}

function buildDebugText(error: Error, errorInfo: ErrorInfo | null, compact: boolean) {
  const rows = [
    [i18n.t('system_error.debug.page'), typeof window !== 'undefined' ? window.location.href : undefined],
    [i18n.t('system_error.debug.action'), compact ? i18n.t('system_error.actions.open_panel') : i18n.t('system_error.actions.render_page')],
    [i18n.t('system_error.debug.error'), error.message || String(error)],
    ['Stack', error.stack],
    ['Component stack', errorInfo?.componentStack],
    [i18n.t('system_error.debug.expected'), i18n.t('system_error.expected')],
    [i18n.t('system_error.debug.result'), compact ? i18n.t('system_error.result_panel') : i18n.t('system_error.result_page')]
  ];
  return rows
    .filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
    .map(([label, value]) => `${label}: ${String(value).trim()}`)
    .join('\n\n');
}

function resetKeysChanged(previous: readonly unknown[] = [], next: readonly unknown[] = []) {
  if (previous.length !== next.length) {
    return true;
  }
  return previous.some((value, index) => !Object.is(value, next[index]));
}

export async function copyTextToClipboard(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_error) {
      // Fall through to the textarea fallback. Clipboard API can fail on localhost
      // variants, unfocused windows, or browser permission changes.
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '1px';
  textarea.style.height = '1px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  try {
    return document.execCommand('copy');
  } catch (_error) {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  private cancelAutomaticRecovery: (() => void) | null = null;

  state: AppErrorBoundaryState = {
    error: null,
    errorInfo: null,
    copied: false
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidMount() {
    i18n.on('languageChanged', this.handleLanguageChanged);
  }

  componentWillUnmount() {
    i18n.off('languageChanged', this.handleLanguageChanged);
    this.cancelAutomaticRecovery?.();
  }

  handleLanguageChanged = () => {
    this.forceUpdate();
  };

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    if (!this.props.compact && typeof window !== 'undefined') {
      this.cancelAutomaticRecovery?.();
      try { this.cancelAutomaticRecovery = scheduleAutomaticRecovery(window.sessionStorage, this.handleReload); }
      catch { this.cancelAutomaticRecovery = null; }
    }
    this.setState({ errorInfo });
    console.error(i18n.t('system_error.console_render_failed'), error, errorInfo);
    const debugText = buildDebugText(error, errorInfo, Boolean(this.props.compact));
    store.dispatch(
      addToast({
        title: i18n.t('system_error.toast.title'),
        message: error.message || i18n.t('system_error.toast.message'),
        variant: 'error',
        duration: 30000,
        preventDuplicates: true,
        debug: {
          page: typeof window !== 'undefined' ? window.location.href : undefined,
          action: this.props.compact ? i18n.t('system_error.actions.open_panel') : i18n.t('system_error.actions.render_page'),
          console: debugText,
          expected: i18n.t('system_error.expected'),
          result: this.props.compact ? i18n.t('system_error.result_panel') : i18n.t('system_error.result_page')
        }
      })
    );
  }

  componentDidUpdate(previousProps: AppErrorBoundaryProps) {
    if (this.state.error && resetKeysChanged(previousProps.resetKeys, this.props.resetKeys)) {
      this.handleRetry();
    }
  }

  handleRetry = () => {
    this.cancelAutomaticRecovery?.();
    this.cancelAutomaticRecovery = null;
    this.setState({ error: null, errorInfo: null, copied: false });
  };

  handleReload = () => {
    window.location.reload();
  };

  handleCopy = async () => {
    const { error, errorInfo } = this.state;
    if (!error) {
      return;
    }
    const copied = await copyTextToClipboard(buildDebugText(error, errorInfo, Boolean(this.props.compact)));
    if (copied) {
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 1200);
      return;
    }
    this.setState({ copied: false });
    store.dispatch(
      addToast({
        title: i18n.t('system_error.copy_failed.title'),
        message: i18n.t('system_error.copy_failed.message'),
        variant: 'error',
        duration: 3000,
        preventDuplicates: true
      })
    );
  };

  render() {
    const { children, compact = false } = this.props;
    const { error, errorInfo, copied } = this.state;

    if (!error) {
      return children;
    }

    return (
      <div className={styles.wrapper}>
        <section className={styles.panel} role="alert">
          <p className={styles.eyebrow}>{i18n.t('system_error.boundary.eyebrow')}</p>
          <h2 className={styles.title}>{compact ? i18n.t('system_error.boundary.compact_title') : i18n.t('system_error.boundary.title')}</h2>
          <p className={styles.message}>
            {compact
              ? i18n.t('system_error.boundary.compact_message')
              : i18n.t('system_error.boundary.message')}
          </p>
          {this.cancelAutomaticRecovery ? <p className={styles.message} role="status">
            {(i18n.resolvedLanguage ?? i18n.language).startsWith('en')
              ? 'Refreshing once in 3 seconds to recover the page. If the problem persists, use Retry or copy the debug information.'
              : '将在 3 秒后自动刷新一次以恢复页面。如问题仍存在，请重试或复制调试信息。'}
          </p> : null}
          <div className={styles.actions}>
            <button type="button" className={`${styles.button} ${styles.primaryButton}`} onClick={this.handleRetry}>
              {i18n.t('system_error.boundary.retry')}
            </button>
            {this.props.onDismiss ? (
              <button type="button" className={styles.button} onClick={this.props.onDismiss}>
                {i18n.t('system_error.boundary.close_panel')}
              </button>
            ) : null}
            <button type="button" className={styles.button} onClick={() => void this.handleCopy()}>
              {copied ? i18n.t('system_error.boundary.copied') : i18n.t('system_error.boundary.copy_debug')}
            </button>
            <button type="button" className={styles.button} onClick={this.handleReload}>
              {i18n.t('system_error.boundary.reload')}
            </button>
          </div>
          <details className={styles.details}>
            <summary>{i18n.t('system_error.boundary.debug_info')}</summary>
            <pre>{buildDebugText(error, errorInfo, compact)}</pre>
          </details>
        </section>
      </div>
    );
  }
}

export default AppErrorBoundary;
