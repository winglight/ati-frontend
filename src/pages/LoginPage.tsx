import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import LoginDialog from '@components/auth/LoginDialog';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loginWithCredentials } from '@store/thunks/auth';
import { isAnonymousAccessAllowed } from '@store/publicSession';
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
  const authError = useAppSelector((state) => state.auth.error);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));
  const state = location.state as LocationState | null;
  const redirectTarget = state?.from ?? '/';

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    navigate(redirectTarget, { replace: true });
  }, [isAuthenticated, navigate, redirectTarget]);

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
