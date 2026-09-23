import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { ToastDebugPayload, removeToast } from '@store/slices/toastSlice';
import { CloudIssueSubmissionError, issuePayloadFromToast, submitCloudIssue } from '@services/cloudIssuesApi';
import { useTranslation } from '@i18n';
import { formatLocalDateTime } from '@utils/dateTime';
import styles from './ToastCenter.module.css';

interface ToastCenterProps {
  position?: 'top-center' | 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left';
}

interface ToastMessageProps {
  id: string;
  title?: string;
  message: string;
  variant: 'success' | 'error' | 'info' | 'warning';
  createdAt: string;
  statusCode?: number;
  debug?: ToastDebugPayload;
  duration?: number;
  onDismiss: (id: string) => void;
  token: string | null;
  cloudBound: boolean;
}

const ERROR_AUTO_DISMISS_MS = 5000;

const toDebugText = (debug: ToastDebugPayload | undefined, translate: (key: string) => string): string => {
  if (!debug) {
    return '';
  }
  const rows = [
    [translate('system_error.debug.page'), debug.page],
    [translate('system_error.debug.action'), debug.action],
    [translate('system_error.debug.request'), debug.request],
    [translate('system_error.debug.response'), debug.response],
    ['Console', debug.console],
    [translate('system_error.debug.expected'), debug.expected],
    [translate('system_error.debug.result'), debug.result]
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
  createdAt,
  statusCode,
  debug,
  duration,
  onDismiss,
  token,
  cloudBound
}: ToastMessageProps) => {
  const { t, i18n } = useTranslation();
  const isSystemError = variant === 'error' && !(typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [issueSubmitted, setIssueSubmitted] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [autoDismissEnabled, setAutoDismissEnabled] = useState(true);
  const [hovered, setHovered] = useState(false);
  const debugText = useMemo(() => toDebugText(debug, t), [debug, t]);
  const effectiveDuration = duration ?? ERROR_AUTO_DISMISS_MS;
  const dismissDeadlineRef = useRef(Date.now() + effectiveDuration);
  const hoverStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (!autoDismissEnabled || hovered) {
      return undefined;
    }
    const remainingDuration = Math.max(0, dismissDeadlineRef.current - Date.now());
    const timer = window.setTimeout(() => onDismiss(id), remainingDuration);
    return () => window.clearTimeout(timer);
  }, [autoDismissEnabled, hovered, id, onDismiss]);

  const handleMouseEnter = () => {
    if (hoverStartedAtRef.current == null) {
      hoverStartedAtRef.current = Date.now();
    }
    setHovered(true);
  };

  const handleMouseLeave = () => {
    if (hoverStartedAtRef.current != null) {
      dismissDeadlineRef.current += Date.now() - hoverStartedAtRef.current;
      hoverStartedAtRef.current = null;
    }
    setHovered(false);
  };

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
    if (!token || !cloudBound || submittingIssue) {
      return;
    }
    setAutoDismissEnabled(false);
    setSubmittingIssue(true);
    setIssueError(null);
    try {
      await submitCloudIssue(token, issuePayloadFromToast(message, debug));
      setIssueSubmitted(true);
    } catch (error) {
      if (error instanceof CloudIssueSubmissionError) {
        if (error.code === 'duplicate_issue') {
          setIssueSubmitted(true);
          setIssueError(t('system_error.issue.duplicate'));
        } else if (error.code === 'cloud_membership_required') {
          setIssueError(t('system_error.issue.membership_required'));
        } else if (error.code === 'issue_rate_limited') {
          setIssueError(t('system_error.issue.rate_limited', { seconds: error.retryAfterSeconds ?? 60 }));
        } else {
          setIssueError(error.message);
        }
      } else {
        setIssueError(error instanceof Error ? error.message : t('system_error.issue.submit_failed'));
      }
    } finally {
      setSubmittingIssue(false);
    }
  };

  return (
    <div
      className={`${styles.toast} ${styles[variant]}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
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
        <time className={styles.timestamp} dateTime={createdAt}>
          {formatLocalDateTime(createdAt, i18n.language, true)}
        </time>
        {isSystemError ? (
          <div className={styles.actions}>
            {debugText ? (
              <>
                <button type="button" onClick={() => setExpanded((value) => !value)}>
                  {expanded ? t('system_error.issue.hide_debug') : t('system_error.issue.show_debug')}
                </button>
                <button type="button" onClick={() => void handleCopy()}>
                  {copied ? t('system_error.boundary.copied') : t('system_error.boundary.copy_debug')}
                </button>
              </>
            ) : null}
            {token && cloudBound ? (
              <button type="button" onClick={() => void handleSubmitIssue()} disabled={submittingIssue || issueSubmitted}>
                {issueSubmitted ? t('system_error.issue.submitted') : submittingIssue ? t('system_error.issue.submitting') : t('system_error.issue.submit')}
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
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const cloudBound = Boolean(
    !licenseSnapshot?.activation_required &&
      (licenseSnapshot?.environment_id || licenseSnapshot?.runtime_lease || licenseSnapshot?.cloud_authorization?.enabled)
  );

  const handleDismiss = useCallback((id: string) => {
    dispatch(removeToast(id));
  }, [dispatch]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }
      const latestError = [...toasts].reverse().find((toast) => toast.variant === 'error');
      if (!latestError) {
        return;
      }
      event.preventDefault();
      handleDismiss(latestError.id);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleDismiss, toasts]);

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
          createdAt={toast.createdAt}
          statusCode={toast.statusCode}
          debug={toast.debug}
          duration={toast.duration}
          onDismiss={handleDismiss}
          token={token}
          cloudBound={cloudBound}
        />
      ))}
    </div>
  );
};

export default ToastCenter;
