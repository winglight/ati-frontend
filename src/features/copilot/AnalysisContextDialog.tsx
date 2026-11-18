import {useId,useState} from 'react';
import Modal from '@components/modals/Modal';
import buttons from '@components/modals/LocalLlmProviderModal.module.css';
import {useTranslation} from '@i18n';
import {useAppSelector} from '@store/hooks';
import type {AnalysisContext} from './api';

const defaultTimeframes = ['1m','5m','15m','1h','1d'];

export default function AnalysisContextDialog({context,onClose,onSave}: {
  context: AnalysisContext;
  onClose: () => void;
  onSave: (value: AnalysisContext) => void;
}) {
  const {t}=useTranslation();
  const symbols=useAppSelector(state=>state.market?.symbols);
  const timeframes=useAppSelector(state=>state.market?.timeframes);
  const [instrument,setInstrument]=useState(context.instrument);
  const [timeframe,setTimeframe]=useState(context.timeframe||'5m');
  const listId=useId(),formId=useId();
  const choices=new Map((timeframes?.length ? timeframes : defaultTimeframes.map(value=>({value,label:value})))
    .map(option=>[option.value,option.label]));
  if(!choices.has(timeframe))choices.set(timeframe,timeframe);
  const normalized=instrument.trim().toUpperCase();

  return <Modal open title={t('copilot.editContext')} onClose={onClose} footer={<>
    <button type="button" className={buttons.secondaryButton} onClick={onClose}>{t('modals.common.cancel')}</button>
    <button type="submit" form={formId} className={buttons.primaryButton} disabled={!normalized||normalized.length>64}>{t('modals.common.save')}</button>
  </>}>
    <form id={formId} className={buttons.formGrid} onSubmit={event=>{
      event.preventDefault();
      if(normalized&&normalized.length<=64)onSave({instrument:normalized,timeframe});
    }}>
      <label className={buttons.field}>{t('copilot.contextSymbol')}
        <input role="combobox" aria-autocomplete="list" list={listId} value={instrument}
          onChange={event=>setInstrument(event.target.value)} maxLength={64} required/>
        <datalist id={listId}>{symbols?.map(item=><option key={item.symbol} value={item.symbol}/>)}</datalist>
      </label>
      <label className={buttons.field}>{t('copilot.contextTimeframe')}
        <select value={timeframe} onChange={event=>setTimeframe(event.target.value)}>
          {[...choices].map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </form>
  </Modal>;
}
