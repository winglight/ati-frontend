import { useEffect, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { acceptSessionEula, checkCurrentEula } from '@store/thunks/auth';

export default function EulaConsent() {
  const dispatch = useAppDispatch();
  const { eula, consentStatus, consentError } = useAppSelector((state) => state.auth);
  const [agreed, setAgreed] = useState(false);
  useEffect(() => { setAgreed(false); }, [eula?.version]);
  const pending = consentStatus === 'checking';
  return <section role="dialog" aria-label="EULA agreement" style={{ maxWidth: 760, margin: '40px auto', padding: 24 }}>
    <h2>请确认当前用户协议 / Review the current EULA</h2>
    <p>您的登录会话已恢复。交易功能会在您明确同意当前协议后开放。</p>
    {eula ? <>
      <p>版本 / Version: {eula.version}</p>
      <div style={{ whiteSpace: 'pre-wrap', maxHeight: '45vh', overflow: 'auto' }}>{eula.content}</div>
      <a href="https://ati.broyustudio.com/terms" target="_blank" rel="noreferrer">查看用户协议 / Read terms</a>
      <p><label><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} disabled={pending} /> 我已阅读并同意当前协议 / I accept the current terms</label></p>
      <button disabled={!agreed || pending} onClick={() => void dispatch(acceptSessionEula())}>确认并继续 / Accept and continue</button>
    </> : null}
    {pending ? <p role="status">正在确认协议状态 / Checking agreement…</p> : null}
    {consentError ? <p role="alert">{consentError}</p> : null}
    {!pending ? <button onClick={() => void dispatch(checkCurrentEula())}>刷新协议状态 / Refresh agreement</button> : null}
  </section>;
}
