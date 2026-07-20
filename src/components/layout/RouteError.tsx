import { useNavigate, useRouteError } from 'react-router-dom';
import styles from './RouteError.module.css';
import i18n, { useTranslation } from '@i18n';
import { useEffect, useMemo, useState } from 'react';
import LoadingIndicator from './LoadingIndicator';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { logout } from '@store/slices/authSlice';
import { canRecoverStoredSession, loadStoredSession } from '@store/thunks/auth';
import { isSessionExpiredError } from '@utils/authSessionError';
import { CloudIssueSubmissionError, issuePayloadFromToast, submitCloudIssue } from '@services/cloudIssuesApi';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface RouteErrorProps {
  status?: number;
  message?: string;
}

type RouterError = { status?: number; statusText?: string; message?: string } | undefined;

function useOptionalRouteError(): RouterError {
  try {
    return useRouteError() as RouterError;
  } catch (routeHookError) {
    const isDevEnvironment = Boolean(
      typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
    );

    if (
      isDevEnvironment &&
      routeHookError instanceof Error &&
      routeHookError.message.includes('useRouteError must be used within a data router')
    ) {
      // Dev-only warning; keeping as-is to avoid noisy i18n in console.
      console.warn('RouteError 渲染在非 data router 环境中，退回到 props 提供的错误信息。');
    }

    return undefined;
  }
}

function RouteError({ status, message }: RouteErrorProps) {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const cloudBound = Boolean(
    !licenseSnapshot?.activation_required &&
      (licenseSnapshot?.environment_id || licenseSnapshot?.runtime_lease || licenseSnapshot?.cloud_authorization?.enabled)
  );
  const navigate = useNavigate();
  const error = useOptionalRouteError();
  const effectiveStatus = status ?? error?.status ?? 500;
  const effectiveMessage =
    message ?? error?.statusText ?? error?.message ?? t('route_error.default_message');
  const isSessionExpired = isSessionExpiredError({
    status: effectiveStatus,
    message: effectiveMessage
  });
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [issueSubmitted, setIssueSubmitted] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const diagnostic = useMemo(
    () => ({
      page: typeof window !== 'undefined' ? window.location.href : 'unknown',
      action: 'Route-level HTTP failure',
      response: `HTTP ${effectiveStatus}: ${effectiveMessage}`,
      expected: l('System errors should offer Issue submission instead of exposing the backend stack.', '系统异常应提供可提交的 Issue，而不是直接暴露后端堆栈。'),
      result: l('Route page failed to load.', '路由页面加载失败。')
    }),
    [effectiveMessage, effectiveStatus]
  );

  const handleSubmitIssue = async () => {
    if (!token || !cloudBound || submittingIssue || issueSubmitted) {
      return;
    }
    setSubmittingIssue(true);
    setIssueError(null);
    try {
      await submitCloudIssue(token, issuePayloadFromToast(`HTTP ${effectiveStatus}: ${effectiveMessage}`, diagnostic));
      setIssueSubmitted(true);
    } catch (submitError) {
      if (submitError instanceof CloudIssueSubmissionError) {
        if (submitError.code === 'duplicate_issue') {
          setIssueSubmitted(true);
          setIssueError(l('This error has already been submitted.', '该错误已提交过，无需重复提交。'));
        } else if (submitError.code === 'cloud_membership_required') {
          setIssueError(l('Bind an active Cloud membership before submitting issues.', '绑定有效的云平台会员后才能提交 issue。'));
        } else if (submitError.code === 'issue_rate_limited') {
          const seconds = submitError.retryAfterSeconds ?? 60;
          setIssueError(l(`Please wait ${seconds} seconds before submitting another issue.`, `提交过于频繁，请等待 ${seconds} 秒后再试。`));
        } else {
          setIssueError(submitError.message);
        }
      } else {
        setIssueError(submitError instanceof Error ? submitError.message : l('Failed to submit Issue', '提交 issue 失败'));
      }
    } finally {
      setSubmittingIssue(false);
    }
  };

  useEffect(() => {
    if (!isSessionExpired) {
      return;
    }

    if (canRecoverStoredSession()) {
      void dispatch(loadStoredSession())
        .unwrap()
        .then(() => {
          window.location.reload();
        })
        .catch(() => {
          dispatch(logout());
          navigate('/login?reason=session_expired', { replace: true });
        });
      return;
    }

    dispatch(logout());
    navigate('/login?reason=session_expired', { replace: true });
  }, [dispatch, isSessionExpired, navigate]);

  if (isSessionExpired) {
    return <LoadingIndicator message={l('Restoring session...', '正在恢复登录状态...')} />;
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.badge}>{effectiveStatus}</div>
      <div>
        <h2 className={styles.title}>{t('route_error.title')}</h2>
        <p className={styles.message}>
          {l('The system service cannot complete this request right now. Diagnostic information has been retained; submit an Issue for follow-up.', '系统服务暂时无法完成该页面请求。已保留必要诊断信息，你可以提交 Issue 让我们跟进。')}
        </p>
        <div className={styles.actions}>
          <button type="button" onClick={() => window.location.reload()}>
            {l('Retry', '重试')}
          </button>
          <button type="button" onClick={() => navigate(-1)}>
            {l('Go Back', '返回上一页')}
          </button>
          {token && cloudBound ? (
            <button type="button" onClick={() => void handleSubmitIssue()} disabled={submittingIssue || issueSubmitted}>
              {issueSubmitted ? l('Issue Submitted', 'Issue 已提交') : submittingIssue ? l('Submitting...', '提交中...') : l('Submit Issue', '提交 Issue')}
            </button>
          ) : null}
        </div>
        {issueError ? <p className={styles.issueError}>{issueError}</p> : null}
      </div>
    </div>
  );
}

export default RouteError;
