import AutomationSettings from './AutomationSettings';
import {useCallback, useEffect, useRef, useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {resolveRequestUrl} from '@services/config';
import {registerSessionCache} from '@services/sessionCache';
import {CopilotApiError, copilotRequest} from './api';
import {CopilotSessionMap} from './sessionMap';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import styles from './AssessmentSettings.module.css';

type Policy = {mode: 'OFF' | 'ADVISORY' | 'REQUIRED'; assets: string[]; timeoutSeconds: number; ttlSeconds: number; revision: number};
type PolicyWrite = Omit<Policy, 'revision'> & {expectedRevision: number};
type Recommendation = {minimumRewardRisk: string; revision: number};
type RecommendationWrite = Omit<Recommendation, 'revision'> & {expectedRevision: number};

const pendingPolicy = new CopilotSessionMap<PolicyWrite>('ati.copilot.policy-pending.v1',
  (value): value is PolicyWrite => Boolean(value) && typeof value === 'object' &&
    ['OFF', 'ADVISORY', 'REQUIRED'].includes((value as PolicyWrite).mode) &&
    Number.isSafeInteger((value as PolicyWrite).expectedRevision));
const pendingRecommendation = new CopilotSessionMap<RecommendationWrite>('ati.copilot.recommendation-pending.v1',
  (value): value is RecommendationWrite => Boolean(value) && typeof value === 'object' &&
    typeof (value as RecommendationWrite).minimumRewardRisk === 'string' &&
    Number.isSafeInteger((value as RecommendationWrite).expectedRevision));
registerSessionCache(() => { pendingPolicy.clear(); pendingRecommendation.clear(); });

function errorCode(error: unknown) {
  return error instanceof CopilotApiError ? error.code : 'COPILOT_UNAVAILABLE';
}

async function saveSetting<T extends {expectedRevision: number}, R>(
  pending: CopilotSessionMap<T>, owner: string, write: T, request: (value: T) => Promise<R>
) {
  pending.set(owner, write);
  try {
    const saved = await request(write);
    pending.delete(owner);
    return saved;
  } catch (error) {
    if (error instanceof CopilotApiError && error.status < 500) pending.delete(owner);
    throw error;
  }
}

export default function AssessmentSettings({open, onClose, getToken, ownerKey, allowAutomation = false, symbols}: {
  open: boolean; onClose: () => void; getToken: () => string | null; ownerKey: string; allowAutomation?: boolean; symbols?: ReadonlyArray<{symbol: string}>
}) {
  const {t} = useTranslation();
  const [automation, setAutomation] = useState(false);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [before, setBefore] = useState(false);
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null);
  const [minimumRewardRisk, setMinimumRewardRisk] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const activeRead = useRef<AbortController | null>(null);

  const readPolicy = useCallback(async (body?: PolicyWrite, signal?: AbortSignal) => {
    const token = getToken();
    if (!token) throw new CopilotApiError('COPILOT_AUTHORIZATION_CHANGED', 401);
    const response = await fetch(resolveRequestUrl('/ai/assessment-policy'), {
      method: body ? 'PUT' : 'GET', signal, credentials: 'include',
      headers: {Accept: 'application/json', Authorization: 'Bearer ' + token, 'X-ATI-CSRF': '1',
        ...(body ? {'Content-Type': 'application/json'} : {})},
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) throw new CopilotApiError(value?.detail?.code || 'COPILOT_UNAVAILABLE', response.status);
    return value as Policy;
  }, [getToken]);
  const readRecommendation = useCallback(async (body?: RecommendationWrite, signal?: AbortSignal) => {
    const token = getToken();
    if (!token) throw new CopilotApiError('COPILOT_AUTHORIZATION_CHANGED', 401);
    return copilotRequest<Recommendation>('recommendation-settings', token, body
      ? {method: 'POST', body: JSON.stringify(body)}
      : {signal});
  }, [getToken]);

  const applyPolicy = useCallback((value: Policy) => {
    setPolicy(value);
    setEnabled(value.mode !== 'OFF');
    setBefore(value.mode === 'REQUIRED');
  }, []);
  const applyRecommendation = useCallback((value: Recommendation) => {
    setRecommendation(value);
    setMinimumRewardRisk(value.minimumRewardRisk);
  }, []);

  const load = useCallback(async () => {
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    const {signal} = controller;
    setBusy(true);
    setError(null);
    const [assessment, settings] = await Promise.allSettled([
      readPolicy(undefined, signal), readRecommendation(undefined, signal),
    ]);
    if (signal.aborted) return;
    activeRead.current = null;
    if (assessment.status === 'fulfilled') {
      const saved = pendingPolicy.get(ownerKey);
      if (saved && assessment.value.revision > saved.expectedRevision) pendingPolicy.delete(ownerKey);
      applyPolicy(assessment.value);
    } else {
      setPolicy(null);
      if (!(assessment.reason instanceof CopilotApiError && assessment.reason.status === 403)) {
        setError(errorCode(assessment.reason));
      }
    }
    if (settings.status === 'fulfilled') {
      const saved = pendingRecommendation.get(ownerKey);
      if (saved && settings.value.revision > saved.expectedRevision) pendingRecommendation.delete(ownerKey);
      applyRecommendation(settings.value);
    } else {
      setRecommendation(null);
      setError(errorCode(settings.reason));
    }
    setUncertain(pendingPolicy.has(ownerKey) || pendingRecommendation.has(ownerKey));
    setBusy(false);
  }, [ownerKey, readPolicy, readRecommendation, applyPolicy, applyRecommendation]);

  useEffect(() => {
    if (!open) return;
    setPolicy(null);
    setRecommendation(null);
    void load();
    return () => {
      activeRead.current?.abort();
      activeRead.current = null;
    };
  }, [open, load]);

  const mode = enabled ? (before ? 'REQUIRED' : 'ADVISORY') : 'OFF';
  const ratio = Number(minimumRewardRisk);
  const validRatio = ratio >= 0.01 && ratio <= 9999.99;
  const policyChanged = policy !== null && mode !== policy.mode;
  const ratioChanged = recommendation !== null && ratio !== Number(recommendation.minimumRewardRisk);
  const canSave = !busy && !uncertain && (!recommendation || validRatio) && (policyChanged || ratioChanged);

  const save = async (retry = false) => {
    if (busy || (!retry && !canSave)) return;
    const assessmentWrite: PolicyWrite | undefined = retry ? pendingPolicy.get(ownerKey) : policy && policyChanged ? {
      mode, assets: policy.assets, timeoutSeconds: policy.timeoutSeconds, ttlSeconds: policy.ttlSeconds, expectedRevision: policy.revision,
    } : undefined;
    const recommendationWrite = retry ? pendingRecommendation.get(ownerKey) : recommendation && ratioChanged ? {
      minimumRewardRisk, expectedRevision: recommendation.revision,
    } : undefined;
    setBusy(true);
    setError(null);
    const writes = [];
    if (assessmentWrite) writes.push(saveSetting(pendingPolicy, ownerKey, assessmentWrite, readPolicy).then(applyPolicy));
    if (recommendationWrite) {
      writes.push(saveSetting(pendingRecommendation, ownerKey, recommendationWrite, readRecommendation).then(applyRecommendation));
    }
    const results = await Promise.allSettled(writes);
    const failed = results.find(result => result.status === 'rejected');
    setUncertain(pendingPolicy.has(ownerKey) || pendingRecommendation.has(ownerKey));
    setBusy(false);
    if (failed) setError(errorCode(failed.reason));
    else if (!retry) onClose();
  };

  return <Modal open={open} onClose={onClose} title={t('copilot.assistance.settings')} size={automation ? 'lg' : undefined}>
    {allowAutomation && <div className={styles.actions}>
      <button type="button" aria-pressed={!automation} onClick={() => setAutomation(false)}>{t('copilot.assistance.settings')}</button>
      <button type="button" aria-pressed={automation} onClick={() => setAutomation(true)}>{t('copilot.automation.title')}</button>
    </div>}
    {open && automation && allowAutomation ? <AutomationSettings getToken={getToken} ownerKey={ownerKey} symbols={symbols}/> : <>
    {error && <p role="alert">{t('copilot.assistance.error', {code: error})}</p>}
    {uncertain && <p role="status">{t('copilot.assistance.pending')}</p>}
    {busy && !policy && !recommendation && <p role="status">{t('common.loading')}</p>}
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className={styles.fields}>
        <label className={styles.field}>
          <input type="checkbox" checked={enabled} disabled={!policy || busy || uncertain}
            onChange={event => setEnabled(event.target.checked)}/>
          <span>{t('copilot.assistance.enabled')}</span>
        </label>
        <label className={styles.field}>
          <span>{t('copilot.assistance.risk')}</span>
          <select value={before ? 'PRE' : 'POST'} disabled={!policy || !enabled || busy || uncertain}
            onChange={event => setBefore(event.target.value === 'PRE')}>
            <option value="POST">{t('copilot.assistance.post')}</option>
            <option value="PRE">{t('copilot.assistance.pre')}</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('copilot.assistance.minimumRewardRisk')}</span>
          <input type="number" inputMode="decimal" min="0.01" max="9999.99" step="0.01" required
            value={minimumRewardRisk} disabled={!recommendation || busy || uncertain}
            onChange={event => setMinimumRewardRisk(event.target.value)}/>
          <span aria-hidden="true">:1</span>
        </label>
      </div>
      <div className={`${buttons.actions} ${styles.actions}`}>
        {uncertain && <button type="button" className={buttons.secondaryButton} disabled={busy}
          onClick={() => void save(true)}>{t('copilot.retrySame')}</button>}
        {(error || uncertain) && <button type="button" className={buttons.secondaryButton} disabled={busy}
          onClick={() => void load()}>{t('copilot.assistance.readStatus')}</button>}
        <button type="submit" className={buttons.primaryButton} disabled={!canSave}>{t('modals.common.save')}</button>
      </div>
    </form>
    </>}
  </Modal>;
}
