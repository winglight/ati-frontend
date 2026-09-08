import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';
import {
  clearLocalLlmProvider,
  fetchLocalLlmProvider,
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
}

const emptyDraft = (): LocalLlmProviderWrite => ({
  providerType: 'web_ai',
  name: 'Web-to-AI',
  baseUrl: '',
  model: 'gpt-4o-mini',
  enabled: true,
  timeoutSeconds: 120
});

const toDraft = (value: LocalLlmProviderStatus): LocalLlmProviderWrite => ({
  providerType: value.providerType,
  name: value.name,
  baseUrl: value.baseUrl,
  model: value.model,
  enabled: value.enabled,
  timeoutSeconds: value.timeoutSeconds
});

function LocalLlmProviderModal({ open, onClose }: LocalLlmProviderModalProps) {
  const { t } = useTranslation();
  const token = useAppSelector((state) => state.auth.token);
  const [status, setStatus] = useState<LocalLlmProviderStatus | null>(null);
  const [draft, setDraft] = useState<LocalLlmProviderWrite>(emptyDraft);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [busy, setBusy] = useState<'load' | 'save' | 'test' | 'clear' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!open || !token) return;
    let active = true;
    setBusy('load');
    setError(null);
    setTestResult(null);
    void fetchLocalLlmProvider(token)
      .then((next) => {
        if (!active) return;
        setStatus(next);
        setDraft(toDraft(next));
        setApiKeyDraft('');
      })
      .catch((nextError) => {
        if (active) setError(nextError instanceof Error ? nextError.message : t('spec_panel.provider.errors.load'));
      })
      .finally(() => {
        if (active) setBusy(null);
      });
    return () => {
      active = false;
    };
  }, [open, t, token]);

  const payload = useMemo<LocalLlmProviderWrite>(
    () => ({
      ...draft,
      apiKey: apiKeyDraft.trim() ? apiKeyDraft : undefined,
      timeoutSeconds: Math.max(1, Math.min(300, Number(draft.timeoutSeconds) || 120))
    }),
    [apiKeyDraft, draft]
  );

  const updateType = (providerType: LocalLlmProviderType) => {
    setDraft((current) => ({
      ...current,
      providerType,
      name:
        providerType === 'web_ai'
          ? 'Web-to-AI'
          : providerType === 'openai'
            ? 'OpenAI'
            : 'OpenAI Compatible',
      baseUrl:
        providerType === 'openai' && !current.baseUrl.trim()
          ? 'https://api.openai.com'
          : current.baseUrl
    }));
    setTestResult(null);
  };

  const handleSave = async () => {
    if (!token) return;
    setBusy('save');
    setError(null);
    setTestResult(null);
    try {
      const next = await saveLocalLlmProvider(token, payload);
      setStatus(next);
      setDraft(toDraft(next));
      setApiKeyDraft('');
      setTestResult({ ok: true, text: t('spec_panel.provider.saved') });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.provider.errors.save'));
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    if (!token) return;
    setBusy('test');
    setError(null);
    setTestResult(null);
    try {
      const result = await testLocalLlmProvider(token, payload);
      setTestResult({
        ok: result.ok,
        text: result.ok
          ? t('spec_panel.provider.test_ok', { model: result.model, duration: Math.round(result.durationMs) })
          : result.error || t('spec_panel.provider.errors.test')
      });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.provider.errors.test'));
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    if (!token || !window.confirm(t('spec_panel.provider.clear_confirm'))) return;
    setBusy('clear');
    setError(null);
    setTestResult(null);
    try {
      await clearLocalLlmProvider(token);
      setStatus(null);
      setDraft(emptyDraft());
      setApiKeyDraft('');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('spec_panel.provider.errors.clear'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={t('spec_panel.provider.title')}
      subtitle={t('spec_panel.provider.subtitle')}
    >
      {error ? <div className={styles.error} role="alert">{error}</div> : null}
      <div className={styles.statusRow}>
        <span
          className={`${styles.statusTag} ${status?.configured ? styles.statusReady : styles.statusMissing}`}
        >
          {status?.configured ? t('spec_panel.provider.ready') : t('spec_panel.provider.not_configured')}
        </span>
        <span>{t('spec_panel.provider.single_hint')}</span>
      </div>

      <div className={styles.formGrid} aria-busy={busy === 'load'}>
        <label className={styles.field}>
          <span>{t('spec_panel.provider.type')}</span>
          <select
            value={draft.providerType}
            onChange={(event) => updateType(event.target.value as LocalLlmProviderType)}
            disabled={Boolean(busy)}
          >
            <option value="web_ai">Web-to-AI</option>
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

        <label className={`${styles.field} ${styles.wide}`}>
          <span>{t('spec_panel.provider.base_url')}</span>
          <input
            value={draft.baseUrl}
            placeholder={draft.providerType === 'web_ai' ? 'http://127.0.0.1:9000' : 'https://api.openai.com'}
            onChange={(event) => setDraft((current) => ({ ...current, baseUrl: event.target.value }))}
            disabled={Boolean(busy)}
          />
        </label>

        <label className={styles.field}>
          <span>{t('spec_panel.provider.model')}</span>
          <input
            value={draft.model}
            onChange={(event) => setDraft((current) => ({ ...current, model: event.target.value }))}
            disabled={Boolean(busy)}
          />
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

        <label className={`${styles.field} ${styles.wide}`}>
          <span>{t('spec_panel.provider.api_key')}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={apiKeyDraft}
            placeholder={status?.apiKeyConfigured ? t('spec_panel.provider.key_saved') : t('spec_panel.provider.key_optional')}
            onChange={(event) => setApiKeyDraft(event.target.value)}
            disabled={Boolean(busy)}
          />
        </label>

        <label className={`${styles.toggle} ${styles.wide}`}>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))}
            disabled={Boolean(busy)}
          />
          <span>{t('spec_panel.provider.enabled')}</span>
        </label>
      </div>

      <p className={styles.privacy}>{t('spec_panel.provider.privacy')}</p>
      {testResult ? (
        <div className={testResult.ok ? styles.success : styles.error} role="status">
          {testResult.text}
        </div>
      ) : null}
      <div className={styles.actions}>
        <button type="button" className={styles.dangerButton} onClick={() => void handleClear()} disabled={Boolean(busy)}>
          {t('spec_panel.provider.clear')}
        </button>
        <span className={styles.actionSpacer} />
        <button type="button" className={styles.secondaryButton} onClick={() => void handleTest()} disabled={Boolean(busy)}>
          {busy === 'test' ? t('spec_panel.provider.testing') : t('spec_panel.provider.test')}
        </button>
        <button type="button" className={styles.primaryButton} onClick={() => void handleSave()} disabled={Boolean(busy)}>
          {busy === 'save' ? t('spec_panel.provider.saving') : t('spec_panel.provider.save')}
        </button>
      </div>
    </Modal>
  );
}

export default LocalLlmProviderModal;
