import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import { useTranslation } from '@i18n';
import { BrokerProfilesApiError, configureIBOptionFees, fetchIBOptionFeeSettings,
  type BrokerAccountProfile, type IBOptionFeeConfig, type IBOptionFeeSettings } from '@services/brokerProfilesApi';
import styles from './BrokerAccountsModal.module.css';

interface Props { profile: BrokerAccountProfile; actorKey: string; token: string; readOnly: boolean; onSaved: () => Promise<void> }
interface Pending { key: string; revision: number; config: IBOptionFeeConfig; running: boolean }
// Closing or unmounting the modal must not replace an uncertain request's key/body.
const pendingRequests = new Map<string, Pending>();
type RequestUpdate = { busy: boolean; pending: boolean; error?: string; completed?: boolean };
const requestListeners = new Map<string, Set<(update: RequestUpdate) => void>>();
const notifyRequest = (scope: string, update: RequestUpdate) => requestListeners.get(scope)?.forEach(listener => listener(update));

export default function IBOptionsFeeSettings({ profile, actorKey, token, readOnly, onSaved }: Props) {
  const { i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const l = (en: string, zh: string) => english ? en : zh;
  // Actor is only an in-memory recovery partition; authorization still uses the current token.
  const scope = JSON.stringify([actorKey, profile.profile_id]);
  const savedFees = profile.config?.ib_options_fees;
  const savedPlan = savedFees && typeof savedFees === 'object' && 'plan' in savedFees && typeof savedFees.plan === 'string' ? savedFees.plan : null;
  const planLabel = (value: string) => value === 'UNKNOWN' ? l('Unknown (account plan unverified)', '未知（账户计划未确认）') : value;
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<IBOptionFeeSettings | null>(null);
  const [draft, setDraft] = useState<IBOptionFeeConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(Boolean(pendingRequests.get(scope)?.running));
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(Boolean(pendingRequests.get(scope)));
  const mounted = useRef(true);
  const savedCallback = useRef(onSaved); savedCallback.current = onSaved;
  const generation = useRef(0);
  useEffect(() => {
    const listener = (update: RequestUpdate) => {
      setBusy(update.busy); setUncertain(update.pending);
      if (update.error) setError(update.error);
      if (update.completed) {
        setDirty(false); setOpen(false);
        void savedCallback.current().catch(reason => {
          if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
        });
      }
    };
    setBusy(Boolean(pendingRequests.get(scope)?.running));
    setUncertain(Boolean(pendingRequests.get(scope)));
    const listeners = requestListeners.get(scope) ?? new Set();
    listeners.add(listener); requestListeners.set(scope, listeners);
    return () => { listeners.delete(listener); if (!listeners.size) requestListeners.delete(scope); };
  }, [scope]);
  useEffect(() => {
    const requestGeneration = generation;
    mounted.current = true;
    return () => { mounted.current = false; requestGeneration.current++; };
  }, []);
  useEffect(() => {
    if (!open || dirty || pendingRequests.has(scope)) return;
    const current = ++generation.current;
    setBusy(true);
    void fetchIBOptionFeeSettings(token, profile.profile_id).then(next => {
      if (!mounted.current || generation.current !== current) return;
      setSettings(next); setDraft(next.config ?? next.default_draft); setError(null);
    }).catch(reason => {
      if (mounted.current && generation.current === current) setError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => { if (mounted.current && generation.current === current) setBusy(false); });
  }, [open, dirty, profile.profile_id, profile.revision, scope, token]);
  const change = <K extends keyof IBOptionFeeConfig>(key: K, value: IBOptionFeeConfig[K]) => {
    setDraft(current => current ? { ...current, [key]: value } : current); setDirty(true);
  };
  const save = async () => {
    if (readOnly) return;
    let pending = pendingRequests.get(scope);
    if (pending?.running || (!pending && (!settings || !draft))) return;
    if (!pending) {
      pending = { key: crypto.randomUUID(), revision: settings!.profile_revision, config: { ...draft! }, running: false };
      pendingRequests.set(scope, pending);
    }
    pending.running = true;
    notifyRequest(scope, { busy: true, pending: true });
    setBusy(true); setError(null); setUncertain(true);
    try {
      await configureIBOptionFees(token, profile.profile_id, pending.revision, pending.config, pending.key);
      pendingRequests.delete(scope);
      notifyRequest(scope, { busy: false, pending: false, completed: true });
      if (mounted.current) { setUncertain(false); setDirty(false); setOpen(false); }

    } catch (reason) {
      const unresolved = !(reason instanceof BrokerProfilesApiError)
        || reason.status >= 500 || reason.code === 'BROKER_PROFILE_OPERATION_IN_PROGRESS';
      if (!unresolved) pendingRequests.delete(scope);
      notifyRequest(scope, { busy: false, pending: unresolved, error: reason instanceof Error ? reason.message : String(reason) });
      if (mounted.current) {
        setUncertain(unresolved);
        setError(reason instanceof Error ? reason.message : String(reason));
        if (reason instanceof BrokerProfilesApiError && reason.status === 412) {
          setDirty(false); setDraft(null); setSettings(null); await onSaved();
        }
      }
    } finally { pending.running = false; if (mounted.current) setBusy(false); }
  };
  const locked = readOnly || busy || uncertain;
  const labels: Record<string, string> = {
    PUBLIC_CUSTOMER: l('Public customer', '普通客户'), PROFESSIONAL_CUSTOMER: l('Professional customer', '专业客户'),
    FIRM: l('Firm', '公司'), BROKER_DEALER: l('Broker-dealer', '经纪交易商'), MARKET_MAKER: l('Market maker', '做市商'),
    UNKNOWN: l('Unknown', '未知')
  };
  return <section>
    <strong>{l('IB transaction fees', 'IB 交易费用')}</strong>
    <p>{l('Runtime source: broker-provided. Unknown transaction fees await broker reports.', '运行期来源：券商直接提供。未知交易费用等待券商回报。')}</p>
    <p>{savedFees ? l('Backtest rules saved', '已保存回测规则') : l('Backtest rules not saved', '回测规则尚未保存')}{savedFees ? <> · {l('Pricing plan', '费率计划')}: {planLabel(savedPlan ?? 'UNKNOWN')}</> : null}</p>
    <button type="button" className={styles.secondaryButton} onClick={() => setOpen(true)}>
      {l('Edit backtest fee rules', '编辑回测费用规则')}
    </button>
    <Modal open={open} onClose={() => setOpen(false)} size="xl" title={l('IB transaction fees', 'IB 交易费用')}
      subtitle={l('Backtests only. Trading fees come directly from the broker.', '仅用于回测。交易费用直接采用券商提供的数据。')}>
      {uncertain ? <p role="status">{l('The exact request is retained. Reopen and retry to recover its result.', '原请求已保留。可关闭后重开，并用原请求重试恢复结果。')}</p> : null}
      <form className={`${styles.form} ${styles.feeForm}`} onSubmit={event => { event.preventDefault(); void save(); }}>
        {draft && settings ? <>
          <label>{l('Official source version', '官网来源版本')}<select disabled={locked} value={draft.source_version} onChange={e => change('source_version', e.target.value)} aria-describedby="ib-fee-source-help">
            <option value={settings.catalog.source_version}>{settings.catalog.source_version}</option></select>
            <small id="ib-fee-source-help">{l('Installed official fee table; no manual hashes.', '使用已安装的官网费表版本。')}</small></label>
          <label>{l('Pricing plan', '费率计划')}<select disabled={locked} value={draft.plan} onChange={e => change('plan', e.target.value as IBOptionFeeConfig['plan'])} aria-describedby="ib-fee-plan-help">
            {settings.catalog.options.plan.map(value => <option key={value} value={value}>{planLabel(value)}</option>)}</select><small id="ib-fee-plan-help">{l('Backtest plan assumption; this does not set live trading fees.', '回测计划假设；不会设置交易费用。')}</small></label>
          <label>{l('Monthly contracts', '当月合约量')}<input type="number" min="0" step="1" disabled={locked} value={draft.monthly_contracts ?? ''} placeholder={l('Unknown', '未知')} onChange={e => change('monthly_contracts', e.target.value === '' ? null : Number(e.target.value))} aria-describedby="ib-fee-volume-help" /><small id="ib-fee-volume-help">{l('Contracts per month, not groups; blank is unknown.', '单位：张/月，并非组合数；留空为未知。')}</small></label>
          <label>{l('Routing', '路由')}<select disabled={locked} value={draft.routing} onChange={e => { change('routing', e.target.value as IBOptionFeeConfig['routing']); change('direct_venue', null); }} aria-describedby="ib-fee-route-help">
            {settings.catalog.options.routing.map(value => <option key={value}>{value}</option>)}</select><small id="ib-fee-route-help">{l('Assumed route for estimating exchange fees.', '估算交易所费用所用的路由假设。')}</small></label>
          <label>{l('Direct venue', '直连交易所')}<select disabled={locked || draft.routing !== 'DIRECT'} value={draft.direct_venue ?? ''} onChange={e => change('direct_venue', e.target.value || null)} aria-describedby="ib-fee-venue-help"><option value="">{l('Unknown / not observed', '未知／尚未确认')}</option>{settings.catalog.options.venues.map(value => <option key={value.value} value={value.value}>{value.label}</option>)}</select><small id="ib-fee-venue-help">{l('Unknown may be saved for DIRECT. Fee estimates retain missing venue conditions; SMART does not fix a venue.', 'DIRECT 场所未知时仍可保存，估费保留缺项；SMART 不固定交易所。')}</small></label>
          <label>{l('Customer classification', '客户分类')}<select disabled={locked} value={draft.customer_class} onChange={e => change('customer_class', e.target.value)} aria-describedby="ib-fee-customer-help">{settings.catalog.options.customer_class.map(value => <option key={value} value={value}>{labels[value] ?? value}</option>)}</select><small id="ib-fee-customer-help">{l('Affects exchange charges; unknown stays incomplete.', '影响交易所费用；未知时保留费用缺项。')}</small></label>
          <label>{l('Tax rate (fraction)', '税率（小数比率）')}<input type="number" min="0" max="1" step="any" disabled={locked} value={draft.tax_rate ?? ''} placeholder={l('Unknown', '未知')} onChange={e => change('tax_rate', e.target.value || null)} aria-describedby="ib-fee-tax-help" /><small id="ib-fee-tax-help">{l('0.09 = 9%; blank is unknown, 0 means explicitly no tax.', '0.09 表示 9%；留空为未知，0 表示明确不适用。')}</small></label>
          <label>{l('Introducer fee / contract (USD)', '介绍商费用（美元/张）')}<input type="number" min="0" step="any" disabled={locked} value={draft.introducer_per_contract ?? ''} placeholder={l('Unknown', '未知')} onChange={e => change('introducer_per_contract', e.target.value || null)} aria-describedby="ib-fee-introducer-contract-help" /><small id="ib-fee-introducer-contract-help">{l('Additional amount per contract; blank is unknown.', '每张合约的附加费用；留空为未知。')}</small></label>
          <label>{l('Introducer fee / order (USD)', '介绍商费用（美元/单）')}<input type="number" min="0" step="any" disabled={locked} value={draft.introducer_per_order ?? ''} placeholder={l('Unknown', '未知')} onChange={e => change('introducer_per_order', e.target.value || null)} aria-describedby="ib-fee-introducer-order-help" /><small id="ib-fee-introducer-order-help">{l('Additional amount per order; blank is unknown.', '每份订单的附加费用；留空为未知。')}</small></label>
        </> : uncertain ? null : <p role="status">{busy ? l('Loading official fee configuration…', '正在读取官网费用配置…') : l('Fee configuration is unavailable.', '费用配置暂不可用。')}</p>}
        {settings ? <details className={styles.feeCatalog}>
          <summary>{l('Official fee components and effective dates', '官网分项费率与生效日期')}</summary>
          <p>{l('Source version', '来源版本')}: {settings.catalog.source_version} · {l('Observed', '采集日期')}: {settings.catalog.observed_date} · {l('ORF effective from', 'ORF 生效日')}: {settings.catalog.orf_effective_from ?? '—'}</p>
          <p>{l('Published USD estimates with account and execution conditions. No future validity guarantee is inferred.', '以下为官网美元费率，须满足账户及成交条件；不推断未来有效期保证。')}</p>
          <table><caption>{l('IB Pro commission per contract', 'IB Pro 佣金（美元/张）')}</caption><thead><tr><th>{l('Monthly volume through', '当月合约量上限')}</th><th>{l('Premium < $0.05', '权利金 < 0.05 美元')}</th><th>{l('Premium $0.05–< $0.10', '权利金 0.05–< 0.10 美元')}</th><th>{l('Other premiums', '其他权利金')}</th></tr></thead><tbody>
            {(settings.catalog.pro_tiers ?? []).map((tier, index) => <tr key={index}><td>{tier.through ?? l('Above previous tier', '超过前一档')}</td><td>{tier.all ?? tier.premium_below_005 ?? tier.other ?? '—'}</td><td>{tier.all ?? tier.premium_below_010 ?? tier.other ?? '—'}</td><td>{tier.all ?? tier.other ?? '—'}</td></tr>)}
          </tbody></table>
          <table><caption>{l('Published fee components', '官网费用分项')}</caption><thead><tr><th>{l('Component', '分项')}</th><th>{l('Rate / conditions', '费率 / 条件')}</th></tr></thead><tbody>
            <tr><td>{l('Minimum per order per COMBO leg', '每份订单的 COMBO 每腿最低佣金')}</td><td>{settings.catalog.commission_minimum_per_order_per_leg ?? '—'} USD</td></tr>
            <tr><td>{l('DIRECT commission', 'DIRECT 佣金')}</td><td>{settings.catalog.direct_per_contract ?? '—'} USD/{l('contract', '张')}</td></tr>
            <tr><td>{l('Lite first 1,000 monthly contracts', 'Lite 每月首 1,000 张')}</td><td>{settings.catalog.lite_first_1000_per_contract ?? '—'} USD/{l('contract; published conditions apply', '张；须符合官网条件')}</td></tr>
            <tr><td>OCC</td><td>{settings.catalog.occ_per_contract ?? '—'} USD/{l('contract', '张')}</td></tr>
            <tr><td>CAT</td><td>{settings.catalog.cat_per_contract ?? '—'} USD/{l('contract', '张')}</td></tr>
            <tr><td>{l('SEC, sales only', 'SEC，仅卖方')}</td><td>{settings.catalog.sec_sell_notional_rate ?? '—'} × {l('sale value in USD', '美元卖出金额')}</td></tr>
            <tr><td>{l('TAF temporary holiday', 'TAF 临时豁免')}</td><td>{settings.catalog.taf_holiday ? `${settings.catalog.taf_holiday.from_date} – ${settings.catalog.taf_holiday.through_date}: ${settings.catalog.taf_holiday.sell_contract_rate} USD/${l('sold contract', '卖出合约')}` : '—'}</td></tr>
            <tr><td>{l('Exchange fees, taxes and introducer charges', '交易所费用、税项及介绍商费用')}</td><td>{l('Conditional; missing assumptions remain unknown.', '按实际条件计算；缺失假设保留未知。')}</td></tr>
          </tbody></table>
          <details><summary>{l('Venue-specific ORF (USD / contract)', '各交易所 ORF（美元/张）')}</summary><table><thead><tr><th>{l('Venue', '交易所')}</th><th>ORF</th></tr></thead><tbody>{Object.entries(settings.catalog.orf_per_contract ?? {}).map(([venue, rate]) => <tr key={venue}><td>{venue}</td><td>{rate}</td></tr>)}</tbody></table></details>
          {settings.catalog.exchange_condition_examples?.length ? <details><summary>{l('Conditional exchange fee examples', '交易所条件费率示例')}</summary>
            <p>{l('These are explicit condition examples, not account facts or a promise of SMART execution charges. Negative rates are rebates.', '以下是明确条件下的示例，不代表账户事实，也不保证 SMART 成交费用。负费率表示返佣。')}</p>
            <table><thead><tr><th>{l('Venue', '交易所')}</th><th>{l('Remove (USD / contract)', '移除流动性（美元/张）')}</th><th>{l('Add (USD / contract)', '增加流动性（美元/张）')}</th><th>{l('Example conditions', '示例条件')}</th></tr></thead><tbody>{settings.catalog.exchange_condition_examples.map(example => <tr key={example.venue}><td><a href={example.source} target="_blank" rel="noreferrer">{example.venue}</a></td><td>{example.remove_per_contract ?? l('Unknown', '未知')}</td><td>{example.add_per_contract ?? l('Unknown', '未知')}</td><td>{example.symbol} · {labels[example.customer_class] ?? example.customer_class} · {example.penny ? 'Penny' : 'Non-Penny'} · {example.order_kind} · {l('Auction', '拍卖')}: {example.auction} · {l('Counterparty', '对手方')}: {labels[example.counterparty_class] ?? example.counterparty_class} · {l('Venue routed', '交易所转路由')}: {example.venue_routed ? l('Yes', '是') : l('No', '否')}</td></tr>)}</tbody></table>
          </details> : null}
          {settings.catalog.venue_schedules?.length ? <details><summary>{l('Official venue sources', '交易所官网来源')}</summary><table><thead><tr><th>{l('Venue source', '交易所来源')}</th><th>{l('Observed', '采集日期')}</th></tr></thead><tbody>{settings.catalog.venue_schedules.map(source => <tr key={source.venue}><td><a href={source.official_url} target="_blank" rel="noreferrer">{source.venue}</a></td><td>{source.observed_date}</td></tr>)}</tbody></table></details> : null}
          <p><a href={settings.catalog.commission_source ?? 'https://www.interactivebrokers.com/en/pricing/commissions-options.php'} target="_blank" rel="noreferrer">{l('IB commissions source', 'IB 佣金来源')}</a>{' · '}{settings.catalog.orf_source ? <a href={settings.catalog.orf_source} target="_blank" rel="noreferrer">{l('IB ORF source', 'IB ORF 来源')}</a> : null}</p>
        </details> : null}
        <p>{l('Broker reports determine trading commissions. These local rules are backtest-only; unknown reports stay unknown.', '交易费用由券商回报确定。本地规则仅用于回测；未返回的费用保留未知。')} <a href="https://www.interactivebrokers.com/en/pricing/commissions-options.php" target="_blank" rel="noreferrer">{l('Official IB fee table', 'IB 官网费表')}</a></p>
        {error ? <div role="alert" className={styles.error}>{error}</div> : null}
        <div className={styles.actions}><button type="button" className={styles.secondaryButton} onClick={() => setOpen(false)}>{l('Close', '关闭')}</button>
          {!readOnly ? <button type={uncertain ? 'button' : 'submit'} onClick={uncertain ? () => void save() : undefined} disabled={busy || (!uncertain && !draft)} className={styles.primaryButton}>{uncertain ? l('Retry original request', '重试原请求') : l('Save backtest rules', '保存回测规则')}</button> : null}</div>
      </form>
    </Modal>
  </section>;
}
