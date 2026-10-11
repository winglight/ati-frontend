import { useEffect, useRef, useState } from 'react';
import { configureBrokerAccountFlex, BrokerProfilesApiError, type BrokerAccountProfile } from '@services/brokerProfilesApi';
import { useTranslation } from '@i18n';
import styles from './BrokerAccountsModal.module.css';

interface Props {
  profile: BrokerAccountProfile;
  token: string;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => Promise<void>;
}

export default function IBFlexSettings({ profile, token, readOnly, onDirtyChange, onSaved }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const [query, setQuery] = useState(String(profile.config?.ib_flex_query_id ?? ''));
  const [accounts, setAccounts] = useState(String(profile.config?.ib_flex_accounts ?? ''));
  const [flexToken, setFlexToken] = useState('');
  const [revision, setRevision] = useState(profile.revision);
  const [modified, setModified] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (dirty.current) return;
    setQuery(String(profile.config?.ib_flex_query_id ?? ''));
    setAccounts(String(profile.config?.ib_flex_accounts ?? ''));
    setRevision(profile.revision);
  }, [profile.profile_id, profile.revision, profile.config]);

  const changed = () => {
    dirty.current = true;
    setModified(true);
    onDirtyChange(true);
  };
  const reset = () => {
    setQuery(String(profile.config?.ib_flex_query_id ?? ''));
    setAccounts(String(profile.config?.ib_flex_accounts ?? ''));
    setRevision(profile.revision);
    setFlexToken('');
    setError(null);
    dirty.current = false;
    setModified(false);
    onDirtyChange(false);
  };
  const save = async (clear = false) => {
    if (readOnly || saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await configureBrokerAccountFlex(token, profile.profile_id, revision, {
        config: { ib_flex_query_id: query.trim(), ib_flex_accounts: accounts.trim() },
        secret_action: clear ? 'clear' : flexToken.trim() ? 'replace' : 'keep',
        ...(!clear && flexToken.trim() ? { secrets: { ib_flex_token: flexToken.trim() } } : {})
      });
      if (!active.current) return;
      setRevision(saved.revision);
      setFlexToken('');
      dirty.current = false;
      setModified(false);
      onDirtyChange(false);
      await onSaved();
    } catch (reason) {
      if (!active.current) return;
      setError(reason instanceof BrokerProfilesApiError && reason.status === 412
        ? l('Configuration changed. Latest version loaded; reset the form before saving again.', '配置已发生变化。已加载最新版本，请重置表单后再保存。')
        : reason instanceof Error ? reason.message : l('Unable to save Flex settings', '无法保存 Flex 配置'));
      if (reason instanceof BrokerProfilesApiError && reason.status === 412) await onSaved();
    } finally {
      if (active.current) setSaving(false);
    }
  };

  return <details>
    <summary>{l('IB Activity Flex settings', 'IB Activity Flex 配置')}</summary>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>{l('Flex Query ID', 'Flex Query ID')}<input pattern="[0-9]{1,32}" required={Boolean(accounts.trim() || flexToken.trim())} disabled={readOnly || saving} value={query} onChange={event => { setQuery(event.target.value); changed(); }} /></label>
      <label>{l('Flex account allowlist (comma separated)', 'Flex 账户白名单（逗号分隔）')}<input required={Boolean(query.trim() || flexToken.trim())} disabled={readOnly || saving} value={accounts} onChange={event => { setAccounts(event.target.value); changed(); }} /></label>
      <label>{l('Flex Token', 'Flex Token')}<input type="password" autoComplete="new-password" disabled={readOnly || saving} value={flexToken} placeholder={profile.credentials.configured ? l('Leave blank to keep current token', '留空保留当前 Token') : undefined} onChange={event => { setFlexToken(event.target.value); changed(); }} /></label>
      <p>{profile.credentials.configured ? l('Token configured', 'Token 已配置') : l('Token not configured', 'Token 未配置')}</p>
      {error ? <div role="alert" className={styles.error}>{error}</div> : null}
      {!readOnly ? <div className={styles.actions}>
        <button type="button" className={styles.secondaryButton} disabled={saving} onClick={reset}>{l('Reset form', '重置表单')}</button>
        <button type="submit" className={styles.primaryButton} disabled={saving}>{l('Save Flex settings', '保存 Flex 配置')}</button>
        <button type="button" className={styles.secondaryButton} disabled={saving || modified || !profile.credentials.configured} onClick={() => void save(true)}>{l('Clear Flex Token', '清除 Flex Token')}</button>
      </div> : null}
    </form>
  </details>;
}
