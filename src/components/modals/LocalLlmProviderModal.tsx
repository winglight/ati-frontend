import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';
import { resolvePublicAccessToken } from '@store/publicSession';
import { fetchAutomationEndpoint, fetchAutomationGrants, revokeAutomationGrant, type AutomationGrant } from '@services/automationApi';
import {
  fetchLocalLlmProvider,
  fetchAgentSessionDevices,
  saveLocalLlmProvider,
  testLocalLlmProvider,
  type LocalLlmProviderStatus,
  type LocalLlmProviderType,
  type LocalLlmProviderWrite
} from '@services/specApi';
import styles from './LocalLlmProviderModal.module.css';

interface LocalLlmProviderModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

const emptyDraft = (): LocalLlmProviderWrite => ({
  providerType: 'local_agent',
  name: 'Local Agent',
  baseUrl: 'local-agent://installed',
  model: 'codex',
  enabled: true,
  timeoutSeconds: 120
});

const toDraft = (value: LocalLlmProviderStatus): LocalLlmProviderWrite => ({
  ...(value.agentSessionDeviceId!==undefined?{agentSessionDeviceId:value.agentSessionDeviceId}:{}),
  expectedRevision: value.revision ?? 0,
  providerType: value.providerType === 'web_ai' ? 'local_agent' : value.providerType,
  name: value.providerType === 'web_ai' ? 'Local Agent' : value.name,
  baseUrl: value.providerType === 'web_ai' || !value.baseUrl ? emptyDraft().baseUrl : value.baseUrl,
  model: value.providerType === 'web_ai' ? 'codex' : value.model,
  enabled: true,
  timeoutSeconds: value.timeoutSeconds
});

const installedErrors: Record<string, string> = {
  LOCAL_AGENT_SOCKET_UNAVAILABLE: 'installed_unavailable',
  LOCAL_AGENT_MODEL_MISMATCH: 'installed_model_mismatch',
  LOCAL_AGENT_BUSY: 'installed_busy',
  LOCAL_AGENT_TIMEOUT: 'installed_timeout'
};

function LocalLlmProviderModal({ open, onClose, onSaved }: LocalLlmProviderModalProps) {
  const { t, i18n } = useTranslation();
  const sessionToken = useAppSelector((state) => state.auth.token);
  const isAdmin = useAppSelector((state) => state.auth.user?.roles?.includes('admin') ?? false);
  const token = sessionToken === resolvePublicAccessToken() ? null : sessionToken;
  const canConfigure = Boolean(token && isAdmin);
  const inFlight = useRef(false);
  const loadErrorText = useRef('');
  loadErrorText.current = t('spec_panel.provider.errors.load');
  const [showHelp, setShowHelp] = useState(false);
  const helpId = useId();
  const [status, setStatus] = useState<LocalLlmProviderStatus | null>(null);
  const [devices,setDevices]=useState<Array<{id:string;provider:string}>>([]);
  const [devicesAvailable,setDevicesAvailable]=useState(false);
  const [draft, setDraft] = useState<LocalLlmProviderWrite>(emptyDraft);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [busy, setBusy] = useState<'load' | 'save' | 'test' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [mcpEndpoint, setMcpEndpoint] = useState<string | null>(null);
  const [endpointFailed, setEndpointFailed] = useState(false);
  const [grants, setGrants] = useState<AutomationGrant[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [grantLoading, setGrantLoading] = useState(false);
  const [grantLoadFailed, setGrantLoadFailed] = useState(false);
  const [grantRefresh, setGrantRefresh] = useState(0);
  const [selectedGrant, setSelectedGrant] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const revokeInFlight = useRef(false);
  const [revokeResult, setRevokeResult] = useState<'revoked' | 'revoke_failed' | null>(null);
  const grantRead = useRef<AbortController | null>(null);
  const grantHeadingId = useId();
  const refreshButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || !token || !canConfigure || inFlight.current) return;
    let active = true;
    setDevices([]);setDevicesAvailable(false);
    void fetchAgentSessionDevices(token).then(value=>{if(active){setDevices(Array.isArray(value.items)?value.items:[]);setDevicesAvailable(value.available===true);}}).catch(()=>{if(active)setDevicesAvailable(false);});
    setBusy('load');
    setStatus(null);
    setError(null);
    setTestResult(null);
    void fetchLocalLlmProvider(token)
      .then((next) => {
        if (!active) return;
        setStatus(next);
        setDraft(toDraft(next));
        setApiKeyDraft('');
      })
      .catch(() => {
        if (active) setError(loadErrorText.current);
      })
      .finally(() => {
        if (active) setBusy(null);
      });
    return () => {
      active = false;
    };
  }, [open, token, canConfigure]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setEndpointFailed(false);
    void fetchAutomationEndpoint(controller.signal)
      .then(endpoint => { if (!controller.signal.aborted) setMcpEndpoint(endpoint); })
      .catch(() => { if (!controller.signal.aborted) setEndpointFailed(true); });
    return () => controller.abort();
  }, [open, grantRefresh]);

  useEffect(() => {
    if (!open || !token || revoking) return;
    const controller = new AbortController();
    grantRead.current = controller;
    setGrantLoading(true);
    setGrantLoadFailed(false);
    setGrants([]);
    setNextOffset(null);
    void fetchAutomationGrants(token, 0, controller.signal)
      .then(page => {
        if (controller.signal.aborted) return;
        setGrants(page.items.filter(grant => grant.active));
        setNextOffset(page.nextOffset);
      })
      .catch(() => { if (!controller.signal.aborted) setGrantLoadFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setGrantLoading(false); });
    return () => grantRead.current?.abort();
  }, [open, token, grantRefresh, revoking]);

  const loadMoreGrants = async () => {
    if (!token || nextOffset === null || grantLoading || revoking) return;
    const controller = new AbortController();
    grantRead.current = controller;
    setGrantLoading(true);
    setGrantLoadFailed(false);
    try {
      const page = await fetchAutomationGrants(token, nextOffset, controller.signal);
      if (controller.signal.aborted) return;
      setGrants(current => [...current, ...page.items.filter(grant => grant.active)]);
      setNextOffset(page.nextOffset);
    } catch {
      if (!controller.signal.aborted) setGrantLoadFailed(true);
    } finally {
      if (!controller.signal.aborted) setGrantLoading(false);
    }
  };

  const revokeSelectedGrant = async () => {
    if (!token || !selectedGrant || revokeInFlight.current) return;
    revokeInFlight.current = true;
    setRevoking(true);
    setRevokeResult(null);
    try {
      await revokeAutomationGrant(token, selectedGrant);
      setRevokeResult('revoked');
    } catch {
      setRevokeResult('revoke_failed');
    } finally {
      revokeInFlight.current = false;
      setRevoking(false);
    }
  };

  const payload = useMemo<LocalLlmProviderWrite>(
    () => ({
      ...draft,
      apiKey: draft.providerType !== 'local_agent' && apiKeyDraft.trim() ? apiKeyDraft : undefined,
      timeoutSeconds: Math.max(1, Math.min(300, Number(draft.timeoutSeconds) || 120))
    }),
    [apiKeyDraft, draft]
  );

  const updateType = (providerType: LocalLlmProviderType) => {
    setDraft((current) => ({
      ...current,
      providerType,
      name: providerType === 'local_agent' ? 'Local Agent' : providerType === 'openai' ? 'OpenAI' : 'OpenAI Compatible',
      model: providerType === 'local_agent' ? 'codex' : current.providerType === 'local_agent' ? 'gpt-4o-mini' : current.model,
      baseUrl: providerType === 'local_agent' ? emptyDraft().baseUrl : providerType === 'openai' ? 'https://api.openai.com' : current.providerType === 'local_agent' ? '' : current.baseUrl
    }));
    setApiKeyDraft('');
    setTestResult(null);
  };

  const handleSave = async () => {
    if (!token || !status || inFlight.current) return;
    inFlight.current = true;
    setBusy('save');
    setError(null);
    setTestResult(null);
    try {
      const next = await saveLocalLlmProvider(token, payload);
      setStatus(next);
      setDraft(toDraft(next));
      setApiKeyDraft('');
      setTestResult({ ok: true, text: t('spec_panel.provider.saved') });
      onSaved?.();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.provider.errors.save'));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const handleTest = async () => {
    if (!token || !status || inFlight.current) return;
    inFlight.current = true;
    setBusy('test');
    setError(null);
    setTestResult(null);
    try {
      const result = await testLocalLlmProvider(token, payload);
      const errorKey = result.error && installedErrors[result.error];
      setTestResult({
        ok: result.ok,
        text: result.ok
          ? t('spec_panel.provider.test_ok', { model: result.model, duration: Math.round(result.durationMs) })
          : errorKey ? t(`spec_panel.provider.${errorKey}`) : result.error || t('spec_panel.provider.errors.test')
      });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.provider.errors.test'));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const isLocalAgent = draft.providerType === 'local_agent';
  const helpVisible = isLocalAgent && showHelp;
  const configured = (status?.configState === 'configured' || status?.configured) && status.providerType === draft.providerType && status.baseUrl === draft.baseUrl;

  return (
    <Modal
      open={open}
      onClose={() => { setShowHelp(false); setSelectedGrant(null); onClose(); }}
      size="default"
      compactHeader
      title={t('spec_panel.provider.title')}
      headerActions={canConfigure && isLocalAgent ? <button type="button" className={styles.secondaryButton}
        aria-expanded={helpVisible} aria-controls={helpId} onClick={() => setShowHelp(value => !value)}>
        {t('spec_panel.provider.howto')}
      </button> : null}
    >
      {canConfigure && <div className={helpVisible ? styles.withHelp : undefined}>
        <div className={styles.editor}>
          {error ? <div className={styles.error} role="alert">{error}</div> : null}
          <div className={styles.statusRow}>
            <span
              className={`${styles.statusTag} ${configured ? styles.statusReady : styles.statusMissing}`}
            >
              {busy === 'load' ? t('spec_panel.provider.loading') : !status ? t('spec_panel.provider.unknown') : configured ? t('spec_panel.provider.ready') : t('spec_panel.provider.not_configured')}
            </span>
            <span>{t('spec_panel.provider.single_hint')}</span>
          </div>

          {status?.healthState === 'unavailable' && (
            <p className={styles.error} role="status">{t('spec_panel.provider.installed_unavailable')}</p>
          )}
          <div className={styles.formGrid} aria-busy={busy === 'load'}>
            <label className={styles.field}>
              <span>{t('spec_panel.provider.type')}</span>
              <select
                value={draft.providerType}
                onChange={(event) => updateType(event.target.value as LocalLlmProviderType)}
                disabled={Boolean(busy)}
              >
                <option value="local_agent">{t('spec_panel.provider.local_agent')}</option>
                <option value="openai">OpenAI</option>
                <option value="openai_compatible">{t('spec_panel.provider.openai_compatible')}</option>
              </select>
            </label>

            <label className={styles.field}>
              <span>{t('spec_panel.provider.name')}</span>
              <input
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                disabled={Boolean(busy)}
              />
            </label>

            {!isLocalAgent && <label className={styles.field}>
              <span>{t('spec_panel.provider.base_url')}</span>
              <input
                value={draft.baseUrl}
                placeholder="https://api.openai.com"
                onChange={(event) => setDraft((current) => ({ ...current, baseUrl: event.target.value }))}
                disabled={Boolean(busy)}
              />
            </label>}

            <label className={styles.field}>
              <span>{t('spec_panel.provider.model')}</span>
              {isLocalAgent ? <select title={t('spec_panel.provider.installed_model_hint')} value={draft.model} disabled={Boolean(busy)} onChange={event => {setDraft(current => ({...current,model:event.target.value}));setTestResult(null);}}><option value="codex">Codex</option><option value="claude">Claude</option></select> : <input value={draft.model} onChange={event => setDraft(current => ({...current,model:event.target.value}))} disabled={Boolean(busy)} />}
            </label>

            <label className={styles.field}>
              <span>{t('spec_panel.provider.timeout')}</span>
              <input
                type="number"
                min="1"
                max="300"
                value={draft.timeoutSeconds}
                onChange={(event) => setDraft((current) => ({ ...current, timeoutSeconds: Number(event.target.value) }))}
                disabled={Boolean(busy)}
              />
            </label>

            {isLocalAgent&&<label className={styles.field}>
              <span>{t('spec_panel.provider.sessionDevice')}</span>
              <select value={draft.agentSessionDeviceId??'@deployment'} disabled={Boolean(busy)} aria-describedby={helpId+'-device'} onChange={event=>setDraft(current=>({...current,agentSessionDeviceId:event.target.value==='@deployment'?null:event.target.value}))}>
                <option value="@deployment">{t('spec_panel.provider.deploymentDevice')}</option>
                <option value="">{t('spec_panel.provider.installedDevice')}</option>
                {draft.agentSessionDeviceId&&!devices.some(device=>device.id===draft.agentSessionDeviceId)&&<option value={draft.agentSessionDeviceId}>{t('spec_panel.provider.savedOfflineDevice')}: {draft.agentSessionDeviceId}</option>}
                {devices.map(device=><option key={device.id} value={device.id}>{device.provider} · {device.id}</option>)}
              </select>
              <small id={helpId+'-device'}>{t('spec_panel.provider.sessionDeviceHint')}{!devicesAvailable?' '+t('spec_panel.provider.deviceListUnavailable'):''}</small>
            </label>}

            {!isLocalAgent && <label className={styles.field}>
              <span>{t('spec_panel.provider.api_key')}</span>
              <input
                type="password"
                autoComplete="new-password"
                value={apiKeyDraft}
                placeholder={status?.apiKeyConfigured && status.providerType === draft.providerType && status.baseUrl === draft.baseUrl ? t('spec_panel.provider.key_saved') : t('spec_panel.provider.key_optional')}
                onChange={(event) => setApiKeyDraft(event.target.value)}
                disabled={Boolean(busy)}
              />
            </label>}

          </div>

          {testResult ? (
            <div className={testResult.ok ? styles.success : styles.error} role="status">
              {testResult.text}
            </div>
          ) : null}
          <div className={styles.actions}>
            <span className={styles.actionSpacer} />
            <button type="button" className={styles.secondaryButton} onClick={() => void handleTest()} disabled={Boolean(busy) || !status}>
              {busy === 'test' ? t('spec_panel.provider.testing') : t('spec_panel.provider.test')}
            </button>
            <button type="button" className={styles.primaryButton} onClick={() => void handleSave()} disabled={Boolean(busy) || !status}>
              {busy === 'save' ? t('spec_panel.provider.saving') : t('spec_panel.provider.save')}
            </button>
          </div>
        </div>
        <aside id={helpId} hidden={!helpVisible} className={styles.help} aria-label={t('spec_panel.provider.howto')}>
          <p>{t('spec_panel.provider.install_agent')}</p>
          <p>{t('spec_panel.provider.use_agent_trading')}</p>
          <p>{t('spec_panel.provider.use_agent_studio')}</p>
          <a href="https://ati.broyustudio.com/local-runtime#local-agent-setup" target="_blank" rel="noreferrer">{t('spec_panel.provider.install_guide')}</a>
        </aside>
      </div>}
      <section className={styles.mcpSection} aria-labelledby={grantHeadingId}>
        <p>{t('spec_panel.provider.mcp_address')}{' '}
          {mcpEndpoint && !endpointFailed ? <code>{mcpEndpoint}</code> : t(
            endpointFailed ? 'spec_panel.provider.mcp_unavailable' : 'spec_panel.provider.mcp_loading'
          )}
        </p>
        <div className={styles.grantRow}>
          <h3 id={grantHeadingId}>{t('spec_panel.provider.mcp_clients')}</h3>
          <button ref={refreshButton} type="button" className={styles.secondaryButton}
            aria-disabled={grantLoading || revoking}
            onClick={() => { if (!grantLoading && !revoking) setGrantRefresh(value => value + 1); }}
          >
            {t('spec_panel.provider.mcp_refresh')}
          </button>
        </div>
        {!token && <p>{t('spec_panel.provider.mcp_sign_in')}</p>}
        {grantLoading && <p role="status">{t('spec_panel.provider.mcp_loading')}</p>}
        {grantLoadFailed && <p className={styles.error} role="alert">{t('spec_panel.provider.mcp_load_failed')}</p>}
        {revokeResult && <p role={revokeResult === 'revoked' ? 'status' : 'alert'} className={revokeResult === 'revoked' ? styles.success : styles.error}>
          {t(`spec_panel.provider.mcp_${revokeResult}`)}
        </p>}
        {token && !grantLoading && !revoking && !grantLoadFailed && !grants.length && nextOffset === null &&
          <p>{t('spec_panel.provider.mcp_empty')}</p>}
        {grants.length > 0 && <ul className={styles.grantList}>
          {grants.map(grant => {
            const authorizedAt = grant.authorized_at;
            const date = typeof authorizedAt === 'number' ? new Date(authorizedAt * 1000) : null;
            return <li className={styles.grantRow} key={grant.id}>
              {date && Number.isFinite(date.getTime())
                ? <time dateTime={date.toISOString()}>{date.toLocaleString(i18n.language)}</time>
                : <span>{t('spec_panel.provider.mcp_unknown_time')}</span>}
              <button type="button" className={styles.dangerButton} disabled={grantLoading || revoking}
                onClick={(event) => { event.currentTarget.focus(); setSelectedGrant(grant.id); }}
              >
                {t('spec_panel.provider.mcp_revoke')}
              </button>
            </li>;
          })}
        </ul>}
        {nextOffset !== null && <button type="button" className={styles.secondaryButton} disabled={grantLoading || revoking}
          onClick={() => void loadMoreGrants()}
        >
          {t('spec_panel.provider.mcp_more')}
        </button>}
      </section>
      <Modal open={open && selectedGrant !== null} onClose={() => setSelectedGrant(null)}
        title={t('spec_panel.provider.mcp_revoke')} size="md"
      >
        <p>{t('spec_panel.provider.mcp_revoke_confirm')}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={() => setSelectedGrant(null)}>
            {t('modals.common.cancel')}
          </button>
          <button type="button" className={styles.dangerButton} disabled={revoking}
            onClick={() => { void revokeSelectedGrant(); setSelectedGrant(null); refreshButton.current?.focus(); }}
          >
            {t('spec_panel.provider.mcp_revoke')}
          </button>
        </div>
      </Modal>
    </Modal>
  );
}

export default LocalLlmProviderModal;
