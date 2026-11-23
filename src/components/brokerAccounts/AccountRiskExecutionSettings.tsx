import {useEffect,useRef,useState} from 'react';
import {useTranslation} from '@i18n';
import {
  fetchAccountRiskExecutionSettings,saveAccountRiskExecutionSettings,RiskApiError,ACCOUNT_RISK_MAX_COOLDOWN_SECONDS as maxCooldown,
  type AccountRiskExecutionSettingsResponse,
} from '@services/riskApi';
import styles from './BrokerAccountsModal.module.css';

type Draft={trailing:string;exit:string;reducePercent:string};
const draftFrom=(resource:AccountRiskExecutionSettingsResponse):Draft=>{
  const s=resource.settings;
  return {trailing:String(s.trailing_cooldown_seconds),exit:String(s.exit_cooldown_seconds),
    reducePercent:new Intl.NumberFormat('en-US',{useGrouping:false,maximumSignificantDigits:16}).format(s.default_reduce_fraction*100)};
};
const numeric=(raw:string)=>raw.trim()===''?Number.NaN:Number(raw);

export default function AccountRiskExecutionSettings({accountId,token,readOnly,onDirtyChange}:{
  accountId:string;token:string;readOnly:boolean;onDirtyChange:(dirty:boolean)=>void;
}){
  const {i18n}=useTranslation();
  const english=(i18n.resolvedLanguage??i18n.language).toLowerCase().startsWith('en');
  const l=(en:string,zh:string)=>english?en:zh;
  const [resource,setResource]=useState<AccountRiskExecutionSettingsResponse>();
  const [draft,setDraft]=useState<Draft>();
  const [reload,setReload]=useState(0);
  const [incompatible,setIncompatible]=useState(false);
  const [loadFailed,setLoadFailed]=useState(false);
  const [saveError,setSaveError]=useState<'conflict'|'forbidden'|'unknown'>();
  const [blocked,setBlocked]=useState(false);
  const [saving,setSaving]=useState(false),[saved,setSaved]=useState(false);
  const generation=useRef(0),write=useRef(false);
  useEffect(()=>{
    const scope=++generation.current,control=new AbortController();
    write.current=false;setResource(undefined);setDraft(undefined);setLoadFailed(false);setSaveError(undefined);
    setIncompatible(false);setBlocked(false);setSaving(false);setSaved(false);
    void fetchAccountRiskExecutionSettings(token,accountId,control.signal).then(next=>{
      if(generation.current!==scope||control.signal.aborted)return;
      setResource(next);setDraft(draftFrom(next));
    }).catch(error=>{
      if(generation.current!==scope||control.signal.aborted)return;
      setLoadFailed(true);
      setIncompatible(error instanceof RiskApiError&&[404,405].includes(error.status??0));
    });
    return ()=>{++generation.current;control.abort();};
  },[accountId,token,reload]);

  const update=(key:keyof Draft,value:string)=>{
    setDraft(current=>current?{...current,[key]:value}:current);
    setSaved(false);
    onDirtyChange(true);
  };
  const current=resource?.broker_account_id===accountId?resource:undefined;
  const trailing=numeric(draft?.trailing??''), exit=numeric(draft?.exit??''), percent=numeric(draft?.reducePercent??'');
  const valid=Number.isFinite(trailing)&&trailing>=0&&trailing<=maxCooldown
    &&Number.isFinite(exit)&&exit>=0&&exit<=maxCooldown&&Number.isFinite(percent)&&percent/100>0&&percent<=100;
  const save=async()=>{
    if(!current||!draft||readOnly||write.current||blocked||!valid)return;
    const scope=generation.current;
    write.current=true;setSaving(true);setSaved(false);setSaveError(undefined);
    try{
      const next=await saveAccountRiskExecutionSettings(token,accountId,current.resource_version,{
        trailing_cooldown_seconds:trailing,exit_cooldown_seconds:exit,
        default_reduce_fraction:draft.reducePercent===draftFrom(current).reducePercent
          ?current.settings.default_reduce_fraction:percent/100,
      },current.baseline_revision);
      if(generation.current!==scope)return;
      setResource(next);setDraft(draftFrom(next));setSaved(true);onDirtyChange(false);
    }catch(error){
      if(generation.current!==scope)return;
      const status=error instanceof RiskApiError?error.status:undefined;
      setSaveError(status===409&&error instanceof RiskApiError&&error.message==='VERSION_CONFLICT'?'conflict':status===403?'forbidden':'unknown');
      if(status!==403)setBlocked(true);
    }finally{
      if(generation.current===scope){write.current=false;setSaving(false);}
    }
  };

  const refresh=()=>{
    onDirtyChange(false);
    setReload(value=>value+1);
  };
  if(loadFailed)return <p role="alert" className={styles.error}>{incompatible
    ?l('Risk execution settings are not available for this account.','当前账户暂时无法读取风控执行参数。')
    :l('Could not verify account risk execution settings. No defaults were substituted.','无法核对当前账户的风控执行参数，未替换为默认值。')}
    {!incompatible&&<button type="button" className={styles.secondaryButton} onClick={refresh}>{l('Retry','重试')}</button>}
  </p>;
  if(!current||!draft)return <p role="status">{l('Loading risk execution settings…','正在加载风控执行参数…')}</p>;

  return <form noValidate className={styles.form+' '+styles.executionForm} onSubmit={event=>{event.preventDefault();void save();}}>
    <p role="status">{current.source==='LEGACY_ENV'
      ?l('No policy is saved for this account. These are the service’s current environment values. Only an explicit save creates an account policy.',
        '此账户尚无独立设置，以上数值来自服务当前环境变量。只有明确保存后，才会建立账户设置。')
      :l('Showing settings stored for this account.','显示此账户已保存的设置。')}</p>
    {current.binding_status==='UNAVAILABLE'
      ?<p role="status">{l('The active broker-account binding could not be verified. These settings are not confirmed effective.',
        '未能核验当前券商账户绑定，尚不能确认这些设置已生效。')}</p>
      :<p className={styles.bindingHint}>{l('Active broker-account binding verified. This does not verify the settings for each open position.',
        '已核验当前券商账户绑定；这不代表已逐笔核验每个持仓的风控设置。')}</p>}
    <label>{l('Trailing cooldown (seconds)','移动止损冷却时间（秒）')}
      <input type="number" min="0" max={maxCooldown} step="any" required disabled={readOnly||saving||blocked} value={draft.trailing}
        onChange={event=>update('trailing',event.target.value)}/>
    </label>
    <label>{l('Exit cooldown (seconds)','退出动作冷却时间（秒）')}
      <input type="number" min="0" max={maxCooldown} step="any" required disabled={readOnly||saving||blocked} value={draft.exit}
        onChange={event=>update('exit',event.target.value)}/>
    </label>
    <label>{l('Default position reduction (%)','默认减仓比例（%）')}
      <input type="number" min="0" max="100" step="any" required disabled={readOnly||saving||blocked} value={draft.reducePercent}
        onChange={event=>update('reducePercent',event.target.value)}/>
    </label>
    {!valid&&<p role="status">{l('Enter cooldowns between 0 and 86,400 seconds, and a reduction greater than 0% and at most 100%.','冷却时间须在 0 至 86,400 秒之间；减仓比例须大于 0% 且不超过 100%。')}</p>}
    {saveError&&<p role="alert" className={styles.error}>{saveError==='conflict'
      ?l('Account settings or the service baseline changed. Reload the latest values before saving again.','账户设置或服务基线已变化，请先重新加载最新值再保存。')
      :saveError==='forbidden'?l('This account does not permit you to change risk settings.','你没有修改此账户风控参数的权限。')
      :l('The save result could not be verified. Reload the account settings before another save.','无法核对本次保存结果，请重新加载此账户设置后再保存。')}</p>}
    {saved&&<p role="status">{l('Risk execution settings saved for this account.','已保存此账户的风控执行参数。')}</p>}
    {!readOnly&&<div className={styles.actions}>
      {blocked?<button type="button" className={styles.secondaryButton} onClick={refresh}>{l('Reload settings and discard draft','重新加载设置并放弃草稿')}</button>
        :<button type="submit" className={styles.primaryButton} disabled={saving||!valid}>{saving
          ?l('Saving execution settings…','正在保存执行参数…'):l('Save risk execution settings','保存风控执行参数')}</button>}
    </div>}
  </form>;
}
