import { SessionRecoveryScreen } from '@components/auth/SessionRecovery';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import EulaConsent from '@components/auth/EulaConsent';
import LoginDialog from '@components/auth/LoginDialog';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loginWithCredentials } from '@store/thunks/auth';
import { isAnonymousAccessAllowed, resolvePublicAccessToken } from '@store/publicSession';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type LocationState = {
  from?: string;
};

function LoginPage() {
  useTranslation();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const consentStatus = useAppSelector((state) => state.auth.consentStatus);
  const authError = useAppSelector((state) => state.auth.error);
  const allowAnonymous = isAnonymousAccessAllowed();
  const state = location.state as LocationState | null;
  const redirectTarget = state?.from ?? '/';
  const requiresLocalAccount = redirectTarget.startsWith('/onboarding');
  const hasAuthenticatedToken = authStatus === 'authenticated' && Boolean(authToken);
  const isAuthenticated = requiresLocalAccount
    ? hasAuthenticatedToken && authToken !== resolvePublicAccessToken()
    : allowAnonymous || hasAuthenticatedToken;

  useEffect(() => {
    if (!isAuthenticated || (!allowAnonymous && consentStatus !== 'accepted')) {
      return;
    }
    navigate(redirectTarget, { replace: true });
  }, [isAuthenticated, allowAnonymous, consentStatus, navigate, redirectTarget]);

  if (isAuthenticated && !allowAnonymous && consentStatus !== 'accepted') return <EulaConsent />;
  if (authStatus === 'unavailable') return <SessionRecoveryScreen />;
  if (authStatus === 'loading') {
    return <LoadingIndicator message={l('Restoring session...', '正在恢复登录状态...')} />;
  }

  return (
    <LoginDialog
      open
      loading={false}
      error={authError}
      onSubmit={(credentials) => {
        void dispatch(loginWithCredentials(credentials));
      }}
    />
  );
}

export default LoginPage;
