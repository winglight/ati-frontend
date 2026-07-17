import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from '@i18n';
import type { BrokerAdapterInfo } from '@services/systemApi';
import {
  createBrokerSwitchIdempotencyKey,
  type BrokerProfile
} from '@services/brokerRuntimeApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  cancelBrokerActivation,
  prepareBrokerActivation
} from '@store/slices/brokerRuntimeSlice';
import { activateBrokerAdapter } from '@store/thunks/brokerRuntime';
import BrokerAdapterSwitchConfirmModal from '@components/modals/BrokerAdapterSwitchConfirmModal';
import styles from './BrokerAdapterSelector.module.css';

interface BrokerAdapterSelectorProps {
  fallback: BrokerAdapterInfo | null;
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

const isTerminalStatus = (status?: string | null): boolean =>
  ['blocked', 'completed', 'failed_rolled_back', 'failed_manual_intervention'].includes(
    status ?? ''
  );

const environmentClass = (environment: string): string => {
  const normalized = environment.trim().toLowerCase();
  if (normalized === 'paper') return styles.environmentPaper;
  if (normalized === 'live') return styles.environmentLive;
  if (normalized === 'simulated') return styles.environmentSimulated;
  return styles.environmentUnknown;
};

function BrokerAdapterSelector({ fallback }: BrokerAdapterSelectorProps) {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const runtime = useAppSelector((state) => state.brokerRuntime);
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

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
  const manualIntervention = operationStatus === 'failed_manual_intervention';
  const switching =
    runtime.activateStatus === 'loading' ||
    runtime.gateActive ||
    Boolean(operationStatus && !isTerminalStatus(operationStatus));
  const interactive =
    BROKER_ADAPTER_SWITCH_UI_ENABLED &&
    runtime.availability === 'available' &&
    runtime.profiles.length > 0;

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
    ? t('topbar.broker_switch.status.switching')
    : manualIntervention
      ? t('topbar.broker_switch.status.intervention')
      : fallback?.status === 'unknown' && !activeProfile
        ? t('topbar.broker_switch.status.unknown')
        : t('topbar.broker_switch.status.connected');

  const openMenu = () => {
    if (!interactive || switching || manualIntervention) return;
    setOpen(true);
    globalThis.setTimeout(() => {
      const activeIndex = runtime.profiles.findIndex((profile) => profile.active);
      optionRefs.current[Math.max(activeIndex, 0)]?.focus();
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
    try {
      await dispatch(
        activateBrokerAdapter({
          adapterId: runtime.pendingTargetId,
          idempotencyKey: runtime.pendingIdempotencyKey
        })
      ).unwrap();
      setConfirmOpen(false);
      triggerRef.current?.focus();
    } catch {
      // The thunk classifies the failure and emits the appropriate toast.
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
          className={styles.menu}
          role="listbox"
          aria-label={t('topbar.broker_switch.menu_label')}
          onKeyDown={handleMenuKeyDown}
        >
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
                  <span>{profile.environment}</span>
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
    </div>
  );
}

export default BrokerAdapterSelector;
