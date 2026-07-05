import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { ToastDebugPayload, removeToast } from '@store/slices/toastSlice';
import { issuePayloadFromToast, submitCloudIssue } from '@services/cloudIssuesApi';
import styles from './ToastCenter.module.css';

interface ToastCenterProps {
  position?: 'top-center' | 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left';
}

interface ToastMessageProps {
  id: string;
  title?: string;
  message: string;
  variant: 'success' | 'error' | 'info' | 'warning';
  statusCode?: number;
  debug?: ToastDebugPayload;
  duration?: number;
  onDismiss: (id: string) => void;
  token: string | null;
}

const ERROR_AUTO_DISMISS_MS = 5000;

const toDebugText = (debug: ToastDebugPayload | undefined): string => {
  if (!debug) {
    return '';
  }
  const rows = [
    ['页面', debug.page],
    ['操作', debug.action],
    ['请求', debug.request],
    ['响应', debug.response],
    ['Console', debug.console],
    ['预期', debug.expected],
    ['结果', debug.result]
  ];
  return rows
    .filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
    .map(([label, value]) => `${label}: ${String(value).trim()}`)
    .join('\n');
};

const ToastMessage = ({
  id,
  title,
  message,
  variant,
  statusCode,
  debug,
  duration,
  onDismiss,
  token
}: ToastMessageProps) => {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [issueSubmitted, setIssueSubmitted] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [autoDismissEnabled, setAutoDismissEnabled] = useState(true);
  const debugText = useMemo(() => toDebugText(debug), [debug]);
  const effectiveDuration = duration ?? ERROR_AUTO_DISMISS_MS;

  useEffect(() => {
    if (!autoDismissEnabled) {
      return undefined;
    }
    const timer = window.setTimeout(() => onDismiss(id), effectiveDuration);
    return () => window.clearTimeout(timer);
  }, [autoDismissEnabled, effectiveDuration, id, onDismiss]);

  const handleCopy = async () => {
    if (!debugText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(debugText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch (_error) {
      setCopied(false);
    }
  };

  const handleSubmitIssue = async () => {
    if (!token || submittingIssue) {
      return;
    }
    setAutoDismissEnabled(false);
    setSubmittingIssue(true);
    setIssueError(null);
    try {
      await submitCloudIssue(token, issuePayloadFromToast(message, debug));
      setIssueSubmitted(true);
    } catch (error) {
      setIssueError(error instanceof Error ? error.message : '提交 issue 失败');
    } finally {
      setSubmittingIssue(false);
    }
  };

  return (
    <div
      className={`${styles.toast} ${styles[variant]}`}
      onClickCapture={() => {
        if (variant === 'error') {
          setAutoDismissEnabled(false);
        }
      }}
    >
      <div className={styles.content}>
        {title ? <div className={styles.title}>{title}</div> : null}
        <div className={styles.message}>
          {typeof statusCode === 'number' ? <span className={styles.statusCode}>{statusCode}</span> : null}
          <span>{message}</span>
        </div>
        {variant === 'error' ? (
          <div className={styles.actions}>
            {debugText ? (
              <>
                <button type="button" onClick={() => setExpanded((value) => !value)}>
                  {expanded ? '隐藏调试信息' : '显示调试信息'}
                </button>
                <button type="button" onClick={() => void handleCopy()}>
                  {copied ? '已复制' : '复制调试信息'}
                </button>
              </>
            ) : null}
            {token ? (
              <button type="button" onClick={() => void handleSubmitIssue()} disabled={submittingIssue || issueSubmitted}>
                {issueSubmitted ? '已提交' : submittingIssue ? '提交中...' : '提交 issue'}
              </button>
            ) : null}
          </div>
        ) : null}
        {issueError ? <div className={styles.issueError}>{issueError}</div> : null}
        {expanded && debugText ? <pre className={styles.debug}>{debugText}</pre> : null}
      </div>
      <button type="button" className={styles.close} onClick={() => onDismiss(id)}>
        ×
      </button>
    </div>
  );
};

const ToastCenter = ({ position = 'top-center' }: ToastCenterProps) => {
  const dispatch = useAppDispatch();
  const toasts = useAppSelector((state) => state.toast.items);
  const token = useAppSelector((state) => state.auth.token);

  const handleDismiss = useCallback((id: string) => {
    dispatch(removeToast(id));
  }, [dispatch]);

  if (!toasts.length) {
    return null;
  }

  return (
    <div className={`${styles.toastContainer} ${styles[position]}`}>
      {toasts.map((toast) => (
        <ToastMessage
          key={toast.id}
          id={toast.id}
          title={toast.title}
          message={toast.message}
          variant={toast.variant}
          statusCode={toast.statusCode}
          debug={toast.debug}
          duration={toast.duration}
          onDismiss={handleDismiss}
          token={token}
        />
      ))}
    </div>
  );
};

export default ToastCenter;
