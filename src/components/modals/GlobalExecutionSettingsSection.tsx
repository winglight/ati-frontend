import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';
import { fetchGlobalExecutionSettings, type GlobalExecutionSettings } from '@services/executionSettingsApi';
import ExecutionSettingsEditor from '../brokerAccounts/ExecutionSettingsEditor';
import Modal from './Modal';
import styles from './ConfigurationModal.module.css';

export default function GlobalExecutionSettingsSection({ token, demoMode }: { token: string; demoMode: boolean }) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  const isAdmin = useAppSelector(state => state.auth.user?.roles?.includes('admin') ?? false);
  const [settings, setSettings] = useState<GlobalExecutionSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let current = true;
    setSettings(null);
    setError(null);
    void fetchGlobalExecutionSettings(token).then(response => {
      if (current) setSettings(response.settings);
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { current = false; };
  }, [token, retry]);

  const closeEditor = () => {
    if (dirty && !globalThis.confirm(l('Discard unsaved execution settings?', '放弃尚未保存的执行设置？'))) return;
    setDirty(false);
    setEditing(false);
  };
  const enabled = (value: boolean) => value ? l('Allowed', '允许') : l('Disabled', '不允许');
  const items = settings ? [
    [l('Entry order', '入场订单'), settings.defaults.entryOrderType],
    [l('Ordinary exit order', '普通退出订单'), settings.defaults.exitOrderType],
    [l('Time in force', '订单有效期'), settings.defaults.timeInForce === 'BROKER_DEFAULT' ? l('Broker default', '经纪商默认') : settings.defaults.timeInForce],
    [l('Limit offset', '限价偏移'), `${settings.defaults.limitOffsetTicks} ticks`],
    [l('Maximum quote age', '行情最大允许延迟'), `${settings.defaults.quoteMaxAgeSeconds} s`],
    [l('Allow market fallback', '允许转市价'), enabled(settings.defaults.marketFallback)],
    [l('Quote age ceiling', '行情延迟上限'), `${settings.quoteAgeCeilingSeconds} s`],
    [l('Request timeout', '请求超时'), `${settings.requestTimeoutSeconds} s`],
    [l('Permit market fallback', '系统允许转市价'), enabled(settings.allowMarketFallback)]
  ] : [];

  return <section className={styles.section}>
    <div className={styles.sectionHeader}>
      <div className={styles.sectionTitle}>{l('Global execution settings', '全局执行设置')}</div>
      {isAdmin && !demoMode ? <button type="button" className={styles.actionButton} disabled={!settings} onClick={() => setEditing(true)}>{l('Edit', '编辑')}</button> : null}
    </div>
    {error ? <div role="alert">{error} <button type="button" className={styles.actionButton} onClick={() => setRetry(value => value + 1)}>{l('Reload', '重新加载')}</button></div> : null}
    {!settings && !error ? <p className={styles.sectionSubtitle}>{l('Loading execution settings…', '正在加载执行设置…')}</p> : null}
    {settings ? <dl className={styles.executionSummary}>{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null}
    <Modal open={editing} onClose={closeEditor} title={l('Edit global execution settings', '编辑全局执行设置')} size="md">
      {editing ? <ExecutionSettingsEditor token={token} readOnly={!isAdmin || demoMode} onDirtyChange={setDirty} onSaved={setSettings} /> : null}
    </Modal>
  </section>;
}
