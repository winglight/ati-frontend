import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '@i18n';
import type { PositionItem, SymbolInfo } from '@features/dashboard/types';
import { normalizePriceByTick, resolveTickSize } from '@features/dashboard/utils/priceFormatting';
import { displayedPositionStop } from '@pages/dashboardExitTargets';
import type { PositionExitField, PositionExitLevels, StrategyPositionExitSummary } from '@services/riskApi';
import { computeRiskTargets } from '@utils/riskDefaults';
import Modal from './Modal';
import PositionTrailControl from './PositionTrailControl';
import styles from './RiskRuleEditorModal.module.css';

interface Props {
  position?: PositionItem;
  rows?: StrategyPositionExitSummary[];
  symbols: SymbolInfo[];
  account?: string;
  getToken: () => string | null | undefined;
  refresh: () => void;
  save: (position: PositionItem, row: StrategyPositionExitSummary, levels: PositionExitLevels) => Promise<PositionExitLevels>;
  onClose: () => void;
}

const fields = ['sl', 'tp'] as const;

export default function PositionProtectionModal({ position, rows = [], onClose, ...props }: Props) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string>();
  const ownerId = useId();
  const row = rows.find(item => item.position_id === selected) ??
    (selected ? undefined : rows.find(item => item.price_editable) ?? rows[0]);
  return <Modal open size="lg" title={t('dashboard.positions.protection_title')}
    subtitle={position?.localSymbol ?? position?.symbol} onClose={onClose}>
    {rows.length > 1 && <div className={styles.protectionGrid}>
      <label className={styles.field} htmlFor={ownerId}>
        {t('dashboard.positions.protection_owner')}
        <select id={ownerId} className={styles.input} value={row?.position_id ?? ''}
          onChange={event => setSelected(event.target.value)}>
          {!row && <option value="" disabled>{t('dashboard.positions.protection_owner')}</option>}
          {rows.map(item => <option value={item.position_id} key={item.position_id}>
            {item.strategy_name} · {item.position_qty} · {item.avg_cost}
          </option>)}
        </select>
      </label>
    </div>}
    {position && row ? <ProtectionFields key={row.position_id} position={position} row={row}
      onClose={onClose} {...props} /> : <p>{t('dashboard.positions.protection_waiting')}</p>}
  </Modal>;
}

function ProtectionFields({ position, row, symbols, account, getToken, refresh, save, onClose }:
  Omit<Props, 'position' | 'rows'> & { position: PositionItem; row: StrategyPositionExitSummary }) {
  const { t } = useTranslation();
  const id = useId();
  const writing = useRef(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<PositionExitField, string>>>({});
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<PositionExitLevels>();
  const editable = Boolean(row.price_editable && account);
  const stop = displayedPositionStop(row.stop_loss_price, row);
  const prices = { sl: stop.pending ?? stop.price, tp: row.take_profit_price ?? row.strategy_take_profit_reference };
  const instrument = symbols.find(item => item.symbol === position.localSymbol) ??
    symbols.find(item => item.symbol === position.symbol);
  const tick = resolveTickSize(position.symbol, instrument?.tickSize ?? (position.secType === 'STK' ? .01 : null));
  const [suggested] = useState(() => editable ? computeRiskTargets({
    symbol: position.symbol, avgPrice: position.markPrice ?? row.avg_cost,
    direction: row.position_qty > 0 ? 'long' : 'short',
  }) : null);
  const suggestedPrices = { sl: suggested?.stopLossPrice, tp: suggested?.takeProfitPrice };
  const values = Object.fromEntries(fields.map(field => {
    const suggestion = editable ? suggestedPrices[field] : null;
    const price = prices[field] ?? (suggestion == null ? null :
      normalizePriceByTick(suggestion, position.symbol, { tickSize: tick }));
    return [field, draft[field] ?? (price == null ? '' : String(price))];
  })) as Record<PositionExitField, string>;
  const changes: PositionExitLevels = {};
  for (const field of fields) {
    if (values[field] !== '' && (Number(values[field]) !== prices[field] ||
        row.exit_level_source === 'asset_ee' && draft[field] != null)) changes[field] = Number(values[field]);
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editable || writing.current || Object.keys(changes).length === 0) return;
    writing.current = true;
    setSaving(true);
    setError(undefined);
    setSaved(undefined);
    try {
      setSaved(await save(position, row, changes));
      setDraft({});
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('dashboard.positions.protection_edit_failed'));
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  return <form onSubmit={event => void submit(event)} className={styles.protectionForm}>
    {!editable && <p className={styles.hint}>{t('dashboard.positions.protection_read_only')}</p>}
    {row.exit_level_source === 'asset_ee' &&
      <p className={styles.hint}>{t('dashboard.positions.protection_asset_fallback')}</p>}
    <div className={styles.protectionGrid}>
      {fields.map(field => <div className={styles.field} key={field}>
        <label htmlFor={`${id}-${field}`}>
          {t(field === 'sl' ? 'dashboard.positions.protection_stop' : 'dashboard.positions.protection_target')}
        </label>
        <input id={`${id}-${field}`} type="number" className={styles.input} min={tick ?? 0} step={tick ?? 'any'}
          value={values[field]} readOnly={!editable} disabled={saving}
          placeholder={prices[field] == null ? '—' : undefined}
          aria-describedby={`${id}-${field}-help`}
          onChange={event => { setSaved(undefined); setDraft(previous => ({ ...previous, [field]: event.target.value })); }} />
        <span id={`${id}-${field}-help`} className={styles.hint}>
          {t(field === 'sl' ? 'dashboard.positions.protection_stop_help' : 'dashboard.positions.protection_target_help')}
          {field === 'sl' && stop.pending != null ? ` ${t('dashboard.positions.sl_saved_pending')}` : ''}
          {editable && prices[field] == null ? ` ${t('dashboard.positions.protection_suggested')}` : ''}
        </span>
      </div>)}
    </div>
    {editable && (row.manual_trail || row.copilot_trail) && <PositionTrailControl
      position={row} symbol={position.symbol} account={account} getToken={getToken} refresh={refresh} />}
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">{t('dashboard.positions.protection_saved_refreshing')} {
      fields.filter(field => saved[field] != null).map(field => `${field.toUpperCase()} ${saved[field]}`).join(' · ')
    }</p>}
    <div className={styles.footer}>
      <button className={`${styles.footerButton} ${styles.cancelButton}`} type="button" onClick={onClose}>
        {t('modals.common.close')}
      </button>
      {editable && <button className={`${styles.footerButton} ${styles.submitButton}`} type="submit"
        disabled={saving || Object.keys(changes).length === 0}>
        {t(saving ? 'dashboard.positions.protection_saving' : 'dashboard.positions.protection_save')}
      </button>}
    </div>
  </form>;
}
