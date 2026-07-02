import { Component, type ErrorInfo, type ReactNode } from 'react';
import { store } from '@store/index';
import { addToast } from '@store/slices/toastSlice';
import styles from './AppErrorBoundary.module.css';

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
    ['页面', typeof window !== 'undefined' ? window.location.href : undefined],
    ['操作', compact ? '打开或刷新弹窗面板' : '渲染页面组件'],
    ['错误', error.message || String(error)],
    ['Stack', error.stack],
    ['Component stack', errorInfo?.componentStack],
    ['预期', '页面组件错误应显示可复制的错误提示，不应导致整页白屏。'],
    ['结果', compact ? '弹窗面板渲染被 Error Boundary 拦截。' : '页面区域渲染被 Error Boundary 拦截。']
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

class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    error: null,
    errorInfo: null,
    copied: false
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ errorInfo });
    console.error('主程序页面渲染失败', error, errorInfo);
    const debugText = buildDebugText(error, errorInfo, Boolean(this.props.compact));
    store.dispatch(
      addToast({
        title: '页面组件渲染失败',
        message: error.message || '页面组件渲染时发生异常',
        variant: 'error',
        duration: 30000,
        preventDuplicates: true,
        debug: {
          page: typeof window !== 'undefined' ? window.location.href : undefined,
          action: this.props.compact ? '打开或刷新弹窗面板' : '渲染页面组件',
          console: debugText,
          expected: '页面组件错误应显示可复制的错误提示，不应导致整页白屏。',
          result: this.props.compact ? '弹窗面板渲染被 Error Boundary 拦截。' : '页面区域渲染被 Error Boundary 拦截。'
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
        title: '复制失败',
        message: '浏览器阻止了自动复制，请手动选中调试信息复制。',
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
          <p className={styles.eyebrow}>页面组件异常</p>
          <h2 className={styles.title}>{compact ? '这个面板暂时无法显示' : '页面没有崩掉，但有一个组件渲染失败了'}</h2>
          <p className={styles.message}>
            {compact
              ? '请关闭后重试，或刷新页面重新加载资源。'
              : '刚才的操作触发了前端渲染异常。已拦截该错误，避免整页变成空白。'}
          </p>
          <div className={styles.actions}>
            <button type="button" className={`${styles.button} ${styles.primaryButton}`} onClick={this.handleRetry}>
              重试
            </button>
            {this.props.onDismiss ? (
              <button type="button" className={styles.button} onClick={this.props.onDismiss}>
                关闭面板
              </button>
            ) : null}
            <button type="button" className={styles.button} onClick={() => void this.handleCopy()}>
              {copied ? '已复制' : '复制调试信息'}
            </button>
            <button type="button" className={styles.button} onClick={this.handleReload}>
              刷新页面
            </button>
          </div>
          <details className={styles.details}>
            <summary>调试信息</summary>
            <pre>{buildDebugText(error, errorInfo, compact)}</pre>
          </details>
        </section>
      </div>
    );
  }
}

export default AppErrorBoundary;
