import { useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import { updateCopilotTrail, updateManualPositionTrail, type StrategyPositionExitSummary } from '@services/riskApi';
import styles from './RiskRuleEditorModal.module.css';

export default function PositionTrailControl({ position, symbol, account, getToken, refresh }: {
  position?: StrategyPositionExitSummary;
  symbol: string;
  account?: string;
  getToken: () => string | null | undefined;
  refresh: () => void;
}) {
  const { t } = useTranslation();
  const [receipt, setReceipt] = useState<{ position_id: string; enabled: boolean; revision: number }>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const supplied = position?.manual_trail ?? position?.copilot_trail;
  const mode = supplied && receipt && receipt.position_id === position?.position_id && receipt.revision > supplied.revision
    ? receipt : supplied;
  const copilot = /^copilot-plan:([a-f0-9]{64})$/.exec(position?.owner_id ?? '');
  const manual = position?.owner_id === 'MANUAL' && position.manual_trail != null;
  const canEdit = Boolean(account && position?.price_editable && position.contract_id
    && /^[a-f0-9]{64}$/.test(position.position_id) && (copilot || manual) && mode);

  const update = async () => {
    const token = getToken();
    if (!token || !account || !position?.contract_id || !mode || !canEdit || writing.current) return;
    const input = { symbol, contract_id: position.contract_id, position_id: position.position_id,
      enabled: !mode.enabled, expected_revision: mode.revision };
    writing.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const next = copilot
        ? await updateCopilotTrail(token, account, { ...input, operation_id: copilot[1] })
        : await updateManualPositionTrail(token, account, input);
      if (next.position_id !== input.position_id || next.enabled !== input.enabled || next.revision <= mode.revision) {
        throw new Error('Unexpected position trail receipt');
      }
      setReceipt(next);
    } catch {
      setFailed(true);
    } finally {
      writing.current = false;
      setSaving(false);
      refresh();
    }
  };

  return <div>
    <label className={styles.protectiveCheckbox}>
      <input type="checkbox" role="switch" checked={mode?.enabled === true} disabled={!canEdit || saving}
        onChange={() => void update()} />
      {t('copilot.plans.trailStop')}
    </label>
    <p className={styles.hint}>{canEdit
      ? t('copilot.plans.openTrailHelp', { defaultValue: 'Turning this off keeps the current SL and TP.' })
      : t('dashboard.positions.trailUnavailable')}</p>
    {failed && <p role="alert">{t('copilot.plans.openTrailError',
      { defaultValue: 'Could not confirm the change. Check current position protection before retrying.' })}</p>}
  </div>;
}
