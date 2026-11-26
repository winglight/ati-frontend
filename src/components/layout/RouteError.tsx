import { useNavigate, useRouteError } from 'react-router-dom';
import styles from './RouteError.module.css';
import i18n, { useTranslation } from '@i18n';
import { useEffect, useState } from 'react';
import LoadingIndicator from './LoadingIndicator';
import { useAppDispatch } from '@store/hooks';
import { loadStoredSession } from '@store/thunks/auth';
import { isSessionExpiredError } from '@utils/authSessionError';
import { RUNTIME_ISSUE_FORM_URL } from '@services/cloudIssuesApi';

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
  const navigate = useNavigate();
  const error = useOptionalRouteError();
  const effectiveStatus = status ?? error?.status ?? 500;
  const effectiveMessage =
    message ?? error?.statusText ?? error?.message ?? t('route_error.default_message');
  const isSessionExpired = isSessionExpiredError({
    status: effectiveStatus,
    message: effectiveMessage
  });
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  useEffect(() => {
    if (!isSessionExpired) {
      return;
    }

    void dispatch(loadStoredSession()).then((result) => {
      if (loadStoredSession.fulfilled.match(result)) window.location.reload();
      else if (result.payload?.terminal) navigate('/login?reason=session_expired', { replace: true });
      else setRecoveryFailed(true);
    });
  }, [dispatch, isSessionExpired, navigate]);

  if (isSessionExpired && !recoveryFailed) {
    return <LoadingIndicator message={l('Restoring session...', '正在恢复登录状态...')} />;
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.badge}>{effectiveStatus}</div>
      <div>
        <h2 className={styles.title}>{t('route_error.title')}</h2>
        <p className={styles.message}>
          {l('The service could not load this page. You can report the failure on GitHub.', '服务暂时无法加载该页面。你可以通过 GitHub 报告故障。')}
        </p>
        <div className={styles.actions}>
          <button type="button" onClick={() => window.location.reload()}>
            {l('Retry', '重试')}
          </button>
          <button type="button" onClick={() => navigate(-1)}>
            {l('Go Back', '返回上一页')}
          </button>
          <a href={RUNTIME_ISSUE_FORM_URL} target="_blank" rel="noopener noreferrer">
            {t('system_error.issue.open_github')}
          </a>
        </div>
      </div>
    </div>
  );
}

export default RouteError;
