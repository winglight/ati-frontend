import { useAppDispatch, useAppSelector } from '@store/hooks';
import { useState } from 'react';
import LoginDialog from './LoginDialog';
import { loadStoredSession, logoutSession, loginWithCredentials } from '@store/thunks/auth';
import { browserSession } from '@services/browserSession';

export function SessionRecoveryScreen() {
  const dispatch = useAppDispatch();
  const error = useAppSelector((state) => state.auth.error);
  const [showLogin, setShowLogin] = useState(false);
  if (showLogin) return <LoginDialog open error={error} onCancel={() => setShowLogin(false)} onSubmit={(credentials) => {
      void dispatch(loginWithCredentials(credentials));
    }} />;
  return <section role="alert" style={{ padding: 24 }}>
    <p>{error || '登录服务暂时不可用，您的会话未被注销。'}</p>
    <button onClick={() => void dispatch(loadStoredSession())}>重试恢复会话 / Retry session</button>
    <button onClick={() => setShowLogin(true)}>重新登录 / Sign in again</button>
  </section>;
}

export function SessionRecoveryNotice() {
  const dispatch = useAppDispatch();
  const { error, token, status } = useAppSelector((state) => state.auth);
  const pendingLogout = browserSession.isLogoutPending();
  if (pendingLogout) return <section role="alert" style={{ padding: 12 }}>
    本机已退出，服务器注销尚未确认。此浏览器不会自动恢复登录。
    <button onClick={() => void dispatch(logoutSession())}>重试退出 / Retry logout</button>
  </section>;
  if (!error || !token || status !== 'authenticated') return null;
  return <section role="status" style={{ padding: 12 }}>
    {error} <button onClick={() => void dispatch(loadStoredSession())}>重试 / Retry</button>
  </section>;
}
