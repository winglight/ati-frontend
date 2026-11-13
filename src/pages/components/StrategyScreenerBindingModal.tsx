import {useEffect, useState} from 'react';
import Modal from '@components/modals/Modal';
import {useTranslation} from '@i18n';
import {fetchScreenerSummaries} from '@services/screenersApi';
import type {SpecPackageSummary} from '@services/specApi';
import type {ScreenerDefinitionSummary} from '@features/screeners/types';
import ScreenerStrategyBindings from '@features/screeners/components/ScreenerStrategyBindings';
import styles from '../SpecRuntimePage.module.css';

export default function StrategyScreenerBindingModal({token, strategy, onClose}: {
  token: string; strategy: SpecPackageSummary; onClose: () => void;
}) {
  const {i18n} = useTranslation();
  const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).startsWith('en') ? en : zh;
  const [screeners, setScreeners] = useState<ScreenerDefinitionSummary[]>([]);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchScreenerSummaries(controller.signal, {definitionsOnly: true}).then(response => {
      if (controller.signal.aborted) return;
      setScreeners(response.items.map(item => item.definition));
      setSelected(response.items[0]?.definition.id ?? '');
    }).catch(reason => {if (!controller.signal.aborted) setError(reason.message);});
    return () => controller.abort();
  }, []);
  return <Modal open onClose={onClose} title={l('Bind a Screener', '绑定 Screener')}
    subtitle={`${strategy.name} · ${strategy.latestVersionLabel ?? ''}`} size="xl">
    <div className={styles.bindingFields}>
      <label className={styles.fieldLabel}>Screener
        <select className={styles.select} value={selected} onChange={event => setSelected(event.target.value)} aria-describedby="strategy-screener-help">
          {!screeners.length && <option value="">{l('No available Screeners', '暂无可用筛选器')}</option>}
          {screeners.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <small id="strategy-screener-help">{l('Choose an existing Screener. Saving retains the strategy version and leaves automatic trading off.', '选择已有筛选器。保存固定策略版本，自动交易保持关闭。')}</small>
      </label>
    </div>
    {error && <p role="alert">{error}</p>}
    {selected && <ScreenerStrategyBindings key={selected} token={token} screenerId={selected} initialPackageId={strategy.id}/>}
  </Modal>;
}
