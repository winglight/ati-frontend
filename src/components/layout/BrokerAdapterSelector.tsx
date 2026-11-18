import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from '@i18n';
import type { BrokerAdapterInfo } from '@services/systemApi';
import {
  BrokerRuntimeApiError,
  changeBrokerExecutionMode,
  createBrokerSwitchIdempotencyKey,
  fetchBrokerAdapters,
  type BrokerProfile
} from '@services/brokerRuntimeApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  cancelBrokerActivation,
  prepareBrokerActivation
} from '@store/slices/brokerRuntimeSlice';
import { activateBrokerAdapter, loadBrokerRuntime } from '@store/thunks/brokerRuntime';
import { addToast } from '@store/slices/toastSlice';
import BrokerAdapterSwitchConfirmModal from '@components/modals/BrokerAdapterSwitchConfirmModal';
import BrokerAdapterHelpModal from '@components/modals/BrokerAdapterHelpModal';
import styles from './BrokerAdapterSelector.module.css';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';
import { readTradingSnapshot } from '@services/tradingSnapshots';

interface BrokerAdapterSelectorProps {
  align?: 'start' | 'end';
  fallback: BrokerAdapterInfo | null;
  onManageAccounts?: () => void;
}

export const BROKER_ADAPTER_SWITCH_UI_ENABLED = (() => {
  try {
    return import.meta.env.VITE_BROKER_ADAPTER_SWITCH_UI_ENABLED === 'true';
  } catch {
    return false;
  }
})();

export const isBrokerProfileSelectable = (profile: BrokerProfile): boolean =>
  profile.enabled && profile.installed && profile.configured && !profile.active;

export const nextProjectXSafeExecutionMode = (
  current: string | null
): 'dry_run' | 'read_only' | null => {
  if (current === 'dry_run') return 'read_only';
  if (current === 'read_only') return 'dry_run';
  return null;
};

const isTerminalStatus = (status?: string | null): boolean =>
  ['blocked', 'completed', 'failed_rolled_back', 'failed_manual_intervention'].includes(
    status ?? ''
  );

const switchProgressKey = (status?: string | null): string => {
  switch (status) {
    case 'gating':
    case 'validating':
      return 'validating';
    case 'staging':
    case 'restarting_target':
      return 'restarting';
    case 'verifying_target':
      return 'verifying';
    case 'refreshing_dependents':
      return 'refreshing';
    case 'rolling_back':
      return 'rolling_back';
    default:
      return 'switching';
  }
};

const environmentClass = (environment: string): string => {
  const normalized = environment.trim().toLowerCase();
  if (normalized === 'paper') return styles.environmentPaper;
  if (normalized === 'live') return styles.environmentLive;
  if (normalized === 'simulated') return styles.environmentSimulated;
  return styles.environmentUnknown;
};

function BrokerAdapterSelector({ fallback, onManageAccounts, align = 'end' }: BrokerAdapterSelectorProps) {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const runtime = useAppSelector((state) => state.brokerRuntime);
  const { scopeKey } = useAuthenticatedScope();
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [modeChanging, setModeChanging] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const manageRef = useRef<HTMLButtonElement | null>(null);

  const activeProfile = useMemo(
    () =>
      runtime.profiles.find((profile) => profile.profileId === runtime.activeProfileId) ??
      runtime.profiles.find((profile) => profile.active) ??
      null,
    [runtime.activeProfileId, runtime.profiles]
  );
  const targetProfile = useMemo(
    () => runtime.profiles.find((profile) => profile.profileId === runtime.pendingTargetId) ?? null,
    [runtime.pendingTargetId, runtime.profiles]
  );
  const operationStatus = runtime.operation?.status ?? null;
  const isPerpetualAdapter = (activeProfile?.adapterType ?? activeProfile?.profileId) === 'ccxt_crypto';
  const detailKey = JSON.stringify([activeProfile?.profileId, activeProfile?.brokerAccountId]);
  const [details, setDetails] = useState<{ key: string; profiles: BrokerProfile[] } | null>(null);
  const scopedDetailKey = JSON.stringify([scopeKey, detailKey]);
  const detailedProfiles = details?.key === scopedDetailKey ? details.profiles : null;
  const perpetualSafety = detailedProfiles?.find((profile) => profile.profileId === activeProfile?.profileId)?.perpetualSafety;
  const manualIntervention = operationStatus === 'failed_manual_intervention';
  const switching =
    runtime.activateStatus === 'loading' ||
    runtime.gateActive ||
    Boolean(operationStatus && !isTerminalStatus(operationStatus));
  const interactive =
    BROKER_ADAPTER_SWITCH_UI_ENABLED &&
    runtime.availability === 'available';

  useEffect(() => {
    if (!scopeKey || (!helpOpen && !(open && isPerpetualAdapter && safetyOpen))) return;
    let disposed = false;
    void readTradingSnapshot(scopeKey, `broker-details:${detailKey}`, fetchBrokerAdapters)
      .then((snapshot) => {
        if (!disposed) setDetails({ key: scopedDetailKey, profiles: snapshot.profiles });
      })
      .catch(() => { /* The compact selector remains usable during a detail read failure. */ });
    return () => { disposed = true; };
  }, [detailKey, helpOpen, isPerpetualAdapter, open, safetyOpen, scopeKey, scopedDetailKey]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, [open]);

  useEffect(() => {
    if (switching) setOpen(false);
  }, [switching]);

  const label = activeProfile?.displayName ?? fallback?.label ?? t('topbar.broker_switch.unavailable');
  const environment = activeProfile?.environment ?? fallback?.environment ?? 'UNKNOWN';
  const statusLabel = switching
    ? t(`topbar.broker_switch.status.${switchProgressKey(operationStatus)}`)
    : manualIntervention
      ? t('topbar.broker_switch.status.intervention')
      : fallback?.status === 'unknown' && !activeProfile
        ? t('topbar.broker_switch.status.unknown')
        : t('topbar.broker_switch.status.connected');

  const openMenu = () => {
    if (!interactive || switching || manualIntervention) return;
    setSafetyOpen(false);
    setOpen(true);
    globalThis.setTimeout(() => {
      const activeIndex = runtime.profiles.findIndex((profile) => profile.active);
      const target = optionRefs.current[Math.max(activeIndex, 0)];
      (target ?? manageRef.current)?.focus();
    }, 0);
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu();
    }
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabledIndexes = runtime.profiles
      .map((profile, index) => (profile.active || isBrokerProfileSelectable(profile) ? index : -1))
      .filter((index) => index >= 0);
    const currentIndex = optionRefs.current.findIndex((node) => node === document.activeElement);
    const position = enabledIndexes.indexOf(currentIndex);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown') nextIndex = enabledIndexes[(position + 1) % enabledIndexes.length];
    if (event.key === 'ArrowUp') {
      nextIndex = enabledIndexes[(position - 1 + enabledIndexes.length) % enabledIndexes.length];
    }
    if (event.key === 'Home') nextIndex = enabledIndexes[0];
    if (event.key === 'End') nextIndex = enabledIndexes[enabledIndexes.length - 1];
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (enabledIndexes.length === 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      manageRef.current?.focus();
      return;
    }
    if (nextIndex !== null && nextIndex !== undefined) {
      event.preventDefault();
      optionRefs.current[nextIndex]?.focus();
    }
  };

  const chooseProfile = (profile: BrokerProfile) => {
    if (!isBrokerProfileSelectable(profile)) return;
    const key = createBrokerSwitchIdempotencyKey();
    dispatch(prepareBrokerActivation({ adapterId: profile.profileId, idempotencyKey: key }));
    setOpen(false);
    setConfirmOpen(true);
  };

  const closeConfirmation = () => {
    if (runtime.activateStatus === 'loading') return;
    setConfirmOpen(false);
    dispatch(cancelBrokerActivation());
    triggerRef.current?.focus();
  };

  const confirmSwitch = async () => {
    if (!runtime.pendingTargetId || !runtime.pendingIdempotencyKey) return;
    const activation = dispatch(
      activateBrokerAdapter({
        adapterId: runtime.pendingTargetId,
        idempotencyKey: runtime.pendingIdempotencyKey
      })
    );
    setConfirmOpen(false);
    triggerRef.current?.focus();
    try {
      await activation.unwrap();
    } catch {
      // The thunk classifies the failure and emits the appropriate toast.
    }
  };

  const changeDryRunMode = async () => {
    if (
      !activeProfile ||
      activeProfile.profileId !== 'projectx_topstep' ||
      !['dry_run', 'read_only'].includes(activeProfile.executionMode ?? '') ||
      modeChanging ||
      switching
    ) return;
    const targetMode = nextProjectXSafeExecutionMode(activeProfile.executionMode);
    if (!targetMode) return;
    const confirmation = targetMode === 'dry_run'
      ? t('topbar.broker_switch.execution_mode.confirm_dry_run')
      : t('topbar.broker_switch.execution_mode.confirm_read_only');
    if (!globalThis.confirm(confirmation)) return;
    setModeChanging(true);
    try {
      const result = await changeBrokerExecutionMode(activeProfile.profileId, targetMode);
      await dispatch(loadBrokerRuntime({ refresh: true })).unwrap();
      dispatch(addToast({
        message: t('topbar.broker_switch.execution_mode.completed', {
          mode: result.executionMode
        }),
        variant: 'success',
        duration: 5000,
        preventDuplicates: true
      }));
    } catch (error) {
      const apiError = error instanceof BrokerRuntimeApiError ? error : null;
      const businessFailure = apiError?.status === 409 || apiError?.system === false;
      dispatch(addToast({
        message: error instanceof Error
          ? error.message
          : t('topbar.broker_switch.execution_mode.failed'),
        variant: businessFailure ? 'warning' : 'error',
        duration: 5000,
        preventDuplicates: true,
        debug: businessFailure ? undefined : {
          action: 'change broker execution mode',
          expected: 'Backend safely restarts and verifies the selected execution mode',
          result: error instanceof Error ? error.message : 'unknown failure',
          request: `profile=${activeProfile.profileId}; target=${targetMode}`
        }
      }));
    } finally {
      setModeChanging(false);
    }
  };

  if (!interactive) {
    return (
      <span
        className={clsx(styles.badge, environmentClass(environment))}
        title={fallback?.description}
        aria-label={`${label}: ${fallback?.description ?? statusLabel}`}
      >
        <span>{label}</span>
        <span className={styles.environment}>{environment}</span>
      </span>
    );
  }

  return (
    <div className={styles.root} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={clsx(styles.trigger, environmentClass(environment))}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        disabled={switching || manualIntervention}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('topbar.broker_switch.selector_label', { adapter: label, status: statusLabel })}
      >
        <span className={styles.label}>{label}</span>
        <span className={styles.environment}>{environment}</span>
        {(activeProfile?.adapterType ?? activeProfile?.profileId) === 'ccxt_crypto' ? (
          <span className={styles.policy}>
            {t('topbar.broker_switch.perpetual_policy')}
          </span>
        ) : null}
        <span className={styles.status} aria-live="polite">{statusLabel}</span>
        <span aria-hidden="true" className={styles.chevron}>▾</span>
      </button>
      {manualIntervention ? (
        <span className={styles.srOnly} role="alert">
          {t('topbar.broker_switch.status.intervention')}
        </span>
      ) : null}
      {open ? (
        <div
          className={clsx(styles.menu, align === 'start' && styles.menuStart)}
          role="listbox"
          aria-label={t('topbar.broker_switch.menu_label')}
          onKeyDown={handleMenuKeyDown}
        >
          <div className={styles.menuHeader}>
            <span>{t('topbar.broker_switch.menu_label')}</span>
            <button
              type="button"
              className={styles.helpButton}
              aria-label={t('topbar.broker_switch.help.open')}
              title={t('topbar.broker_switch.help.open')}
              onClick={() => {
                setOpen(false);
                setHelpOpen(true);
              }}
            >
              ?
            </button>
          </div>
          {runtime.profiles.map((profile, index) => {
            const selectable = isBrokerProfileSelectable(profile);
            return (
              <button
                key={profile.profileId}
                ref={(node) => { optionRefs.current[index] = node; }}
                type="button"
                role="option"
                aria-selected={profile.active}
                disabled={!profile.active && !selectable}
                className={clsx(styles.option, profile.active && styles.optionActive)}
                onClick={() => chooseProfile(profile)}
              >
                <span className={styles.optionMain}>
                  <strong>{profile.displayName}</strong>
                  <span>
                    {profile.environment}
                    {profile.executionMode ? ` · ${profile.executionMode}` : ''}
                    {(profile.adapterType ?? profile.profileId) === 'ccxt_crypto'
                      ? ` · ${t('topbar.broker_switch.perpetual_policy')}`
                      : ''}
                  </span>
                </span>
                <span className={styles.optionState}>
                  {profile.active
                    ? t('topbar.broker_switch.active')
                    : selectable
                      ? t('topbar.broker_switch.available')
                      : t('topbar.broker_switch.not_configured')}
                </span>
              </button>
            );
          })}
          <div className={styles.manageDivider} role="separator" />
          <button
            ref={manageRef}
            type="button"
            className={styles.manageAccounts}
            aria-label={t('topbar.broker_switch.manage_accounts_label')}
            onClick={() => {
              triggerRef.current?.focus();
              setOpen(false);
              onManageAccounts?.();
            }}
          >
            <span aria-hidden="true">⚙</span>
            <span>{t('topbar.broker_switch.manage_accounts')}</span>
          </button>
          {isPerpetualAdapter ? (
            <button type="button" className={styles.manageAccounts} aria-expanded={safetyOpen}
              onClick={() => setSafetyOpen((value) => !value)}>
              {t('topbar.broker_switch.safety.title')}
            </button>
          ) : null}
          {safetyOpen && perpetualSafety ? (
            <div className={styles.safetySummary} aria-label={t('topbar.broker_switch.safety.title')}>
              <div className={styles.safetyHeader}>
                <strong>{t('topbar.broker_switch.safety.title')}</strong>
                <span data-ready={perpetualSafety.readiness === 'trading_ready'}>
                  {t(`topbar.broker_switch.safety.readiness.${perpetualSafety.readiness}`, {
                    defaultValue: perpetualSafety.readiness
                  })}
                </span>
              </div>
              <dl>
                <div>
                  <dt>{t('topbar.broker_switch.safety.environment')}</dt>
                  <dd>{perpetualSafety.paperOnly ? 'PAPER' : t('topbar.broker_switch.safety.blocked')}</dd>
                </div>
                <div>
                  <dt>{t('topbar.broker_switch.safety.reconciliation')}</dt>
                  <dd>
                    {perpetualSafety.reconciliationReady
                      ? t('topbar.broker_switch.safety.ready')
                      : t('topbar.broker_switch.safety.blocked')}
                  </dd>
                </div>
                <div>
                  <dt>{t('topbar.broker_switch.safety.policy')}</dt>
                  <dd>{perpetualSafety.positionMode} · {perpetualSafety.marginMode} · {perpetualSafety.leverageDecimal}x</dd>
                </div>
                <div>
                  <dt>{t('topbar.broker_switch.safety.freshness')}</dt>
                  <dd>
                    M {perpetualSafety.markAgeSeconds?.toFixed(1) ?? '—'}s · I {perpetualSafety.indexAgeSeconds?.toFixed(1) ?? '—'}s · F {perpetualSafety.fundingAgeSeconds?.toFixed(1) ?? '—'}s
                  </dd>
                </div>
                <div>
                  <dt>{t('topbar.broker_switch.safety.liquidation')}</dt>
                  <dd>{perpetualSafety.minimumLiquidationDistanceDecimal ?? '—'}</dd>
                </div>
                <div>
                  <dt>{t('topbar.broker_switch.safety.funding')}</dt>
                  <dd>{perpetualSafety.fundingExposureDecimal} USDT</dd>
                </div>
                <div className={styles.safetyTargets}>
                  <dt>{t('topbar.broker_switch.safety.targets')}</dt>
                  <dd title={`${perpetualSafety.executionTargetId} · ${perpetualSafety.marketDataTargetId}`}>
                    {perpetualSafety.executionTargetId} · {perpetualSafety.marketDataTargetId}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
          {activeProfile &&
          (activeProfile.adapterType ?? activeProfile.profileId) === 'projectx_topstep' &&
          ['dry_run', 'read_only'].includes(activeProfile.executionMode ?? '') ? (
            <div className={styles.modeSetting}>
              <span>
                <strong>{t('topbar.broker_switch.execution_mode.dry_run')}</strong>
                <small>{t('topbar.broker_switch.execution_mode.description')}</small>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={activeProfile.executionMode === 'dry_run'}
                aria-label={t('topbar.broker_switch.execution_mode.dry_run')}
                className={clsx(
                  styles.modeSwitch,
                  activeProfile.executionMode === 'dry_run' && styles.modeSwitchEnabled
                )}
                disabled={modeChanging || switching}
                onClick={changeDryRunMode}
              >
                <span aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      <BrokerAdapterSwitchConfirmModal
        open={confirmOpen}
        previous={activeProfile}
        target={targetProfile}
        submitting={runtime.activateStatus === 'loading'}
        onClose={closeConfirmation}
        onConfirm={confirmSwitch}
      />
      <BrokerAdapterHelpModal
        open={helpOpen}
        profiles={detailedProfiles ?? runtime.profiles.map((profile) => ({ ...profile, capabilities: null }))}
        onClose={() => {
          setHelpOpen(false);
          triggerRef.current?.focus();
        }}
      />
    </div>
  );
}

export default BrokerAdapterSelector;
