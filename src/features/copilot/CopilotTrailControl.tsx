import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import { fetchExitEngineSummary, normalizeExitEngineSummary,
  updateCopilotTrail, type ExitEngineSummaryResponse, type StrategyPositionExitSummary } from '@services/riskApi';
import { subscribeWebSocket } from '@services/websocketHub';

type Props = {
  authorized: boolean;
  token: string;
  brokerAccountId: string;
  operationId: string;
  symbol: string;
};

export function openCopilotProtection(
  data: ExitEngineSummaryResponse, symbol: string, operationId: string,
): StrategyPositionExitSummary | null {
  const item = data.items.find(row => row.symbol.toUpperCase() === symbol.toUpperCase());
  if (item?.runtime.ownership_status !== 'verified') return null;
  const matches = item.runtime.strategy_positions?.filter(row =>
    row.owner_id === 'copilot-plan:' + operationId && row.price_editable &&
    Number.isFinite(row.position_qty) && row.position_qty !== 0 &&
    typeof row.contract_id === 'number' && row.contract_id > 0 &&
    /^[a-f0-9]{64}$/.test(row.position_id) &&
    typeof row.copilot_trail?.enabled === 'boolean' &&
    Number.isInteger(row.copilot_trail.revision) && row.copilot_trail.revision >= 0
  );
  return matches?.length === 1 ? matches[0] : null;
}

export default function CopilotTrailControl({ authorized, token, brokerAccountId, operationId, symbol }: Props) {
  const { t } = useTranslation();
  const [position, setPosition] = useState<StrategyPositionExitSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const scope = useRef<{ refresh: () => Promise<void>; commit: (value: StrategyPositionExitSummary) => void;
    invalidate: () => void } | null>(null);
  const writing = useRef(false);
  const adopt = (next: StrategyPositionExitSummary | null) => setPosition(previous => (
    previous && next && previous.position_id === next.position_id &&
    (previous.copilot_trail?.revision ?? 0) > (next.copilot_trail?.revision ?? 0)
      ? previous : next
  ));
  useEffect(() => {
    if (!authorized) return;
    let alive = true;
    let generation = 0;
    setPosition(null);
    setFailed(false);
    const refresh = async () => {
      const version = ++generation;
      try {
        const data = await fetchExitEngineSummary(token, { symbol, includeDetails: true });
        if (alive && version === generation && !writing.current) {
          adopt(openCopilotProtection(data, symbol, operationId));
        }
      } catch {
        if (alive && version === generation && !writing.current) setPosition(null);
      }
    };
    const target = scope.current = {
      refresh,
      commit: value => { if (alive) adopt(value); },
      invalidate: () => { generation += 1; },
    };
    void refresh();
    let connected = false;
    const socket = subscribeWebSocket({
      name: 'copilot-trail:' + operationId, path: '/ws/events', tokenProvider: () => token,
      onOpen: () => {
        socket.send({ action: 'subscribe', topics: ['risk.exit.summary'] });
        if (connected) void refresh();
        connected = true;
      },
      onMessage: raw => {
        if (!alive || writing.current) return;
        try {
          const event = JSON.parse(raw);
          if (event.type !== 'event' || event.event !== 'risk.exit.summary' || !event.payload) return;
          const source = normalizeExitEngineSummary(event.payload);
          if (!source.items.some(item => item.symbol.toUpperCase() === symbol.toUpperCase())) {
            // The position may have closed; a push-scoped read verifies it.
            void refresh();
            return;
          }
          generation += 1;
          adopt(openCopilotProtection(source, symbol, operationId));
        } catch { /* Ignore unrelated protocol noise. */ }
      },
    });
    return () => {
      alive = false;
      if (scope.current === target) scope.current = null;
      socket.dispose();
    };
  }, [authorized, token, brokerAccountId, operationId, symbol]);

  const submit = async () => {
    const view = scope.current;
    const mode = position?.copilot_trail;
    if (!authorized || !view || !position || !mode || !position.contract_id || writing.current) return;
    writing.current = true;
    view.invalidate();
    setPending(true);
    setFailed(false);
    try {
      const next = await updateCopilotTrail(token, brokerAccountId, {
        symbol, contract_id: position.contract_id, position_id: position.position_id, operation_id: operationId,
        enabled: !mode.enabled, expected_revision: mode.revision,
      });
      if (next.position_id !== position.position_id || next.enabled === mode.enabled ||
          next.revision <= mode.revision) throw new Error('copilot trailing write not confirmed');
      view.commit({ ...position, copilot_trail: { enabled: next.enabled, revision: next.revision },
        stop_loss_price: next.stop_loss_price, take_profit_price: next.take_profit_price });
    } catch {
      if (scope.current === view) setFailed(true);
    } finally {
      writing.current = false;
      setPending(false);
      void scope.current?.refresh();
    }
  };
  if (!authorized || (!position?.copilot_trail && !failed)) return null;
  return <div>
    {position?.copilot_trail && <>
      <label>
        <input type="checkbox" role="switch" checked={position.copilot_trail.enabled} disabled={pending}
          onChange={() => void submit()} />
        {t('copilot.plans.openTrailStop', { defaultValue: 'Trail SL/TP for this open position' })}
      </label>
      <div>{t('copilot.plans.openTrailHelp', { defaultValue: 'Turning this off keeps the current SL and TP.' })}</div>
    </>}
    {failed && <p role="alert">{t('copilot.plans.openTrailError',
      { defaultValue: 'Could not confirm the change. Check current position protection before retrying.' })}</p>}
  </div>;
}
