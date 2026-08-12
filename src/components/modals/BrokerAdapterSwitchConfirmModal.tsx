import Modal from './Modal';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from '@i18n';
import {
  BrokerRuntimeApiError,
  validateBrokerAdapter,
  type BrokerProfile,
  type BrokerSwitchBlocker,
  type BrokerTargetValidation
} from '@services/brokerRuntimeApi';
import styles from './BrokerAdapterSwitchConfirmModal.module.css';

interface BrokerAdapterSwitchConfirmModalProps {
  open: boolean;
  previous: BrokerProfile | null;
  target: BrokerProfile | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

function BrokerAdapterSwitchConfirmModal({
  open,
  previous,
  target,
  submitting,
  onClose,
  onConfirm
}: BrokerAdapterSwitchConfirmModalProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const [validation, setValidation] = useState<BrokerTargetValidation | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validationNonce, setValidationNonce] = useState(0);
  const validating = open && Boolean(target) && validation === null && validationError === null;

  useEffect(() => {
    if (!open || !target) {
      setValidation(null);
      setValidationError(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setValidation(null);
    setValidationError(null);
    void validateBrokerAdapter(target.profileId, controller.signal)
      .then((result) => {
        if (!cancelled) setValidation(result);
      })
      .catch((error) => {
        if (!cancelled) {
          setValidationError(
            error instanceof BrokerRuntimeApiError &&
              error.code === 'broker_runtime_request_timeout'
              ? t('topbar.broker_switch.confirm.validation_timed_out')
              : error instanceof Error
              ? error.message
              : t('topbar.broker_switch.confirm.validation_failed')
          );
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, t, target, validationNonce]);

  useEffect(() => {
    if (open && validation?.valid) confirmRef.current?.focus();
  }, [open, validation?.valid]);

  useEffect(() => {
    if (!open || !validation || validation.valid) return;
    const timer = globalThis.setTimeout(
      () => setValidationNonce((value) => value + 1),
      5000
    );
    return () => globalThis.clearTimeout(timer);
  }, [open, validation]);

  const checks = useMemo(() => {
    const blockers = validation?.blockers ?? [];
    const orderCodes = new Set([
      'broker_switch_open_orders_present',
      'broker_switch_partial_fill_present'
    ]);
    const strategyCodes = new Set([
      'broker_switch_strategy_running',
      'broker_switch_deployment_running'
    ]);
    const orders = blockers.filter((blocker) => orderCodes.has(blocker.code));
    const positions = blockers.filter((blocker) => blocker.code === 'broker_switch_positions_present');
    const strategies = blockers.filter((blocker) => strategyCodes.has(blocker.code));
    const categorized = new Set([...orders, ...positions, ...strategies]);
    const system = blockers.filter((blocker) => !categorized.has(blocker));
    return [
      { id: 'orders', label: t('topbar.broker_switch.confirm.check_orders'), blockers: orders },
      { id: 'positions', label: t('topbar.broker_switch.confirm.check_positions'), blockers: positions },
      { id: 'strategies', label: t('topbar.broker_switch.confirm.check_strategies'), blockers: strategies },
      { id: 'gate', label: t('topbar.broker_switch.confirm.pause_side_effects'), blockers: system }
    ];
  }, [t, validation?.blockers]);

  const blockerMessage = (blocker: BrokerSwitchBlocker): string => {
    const count = Number(blocker.details.count ?? 0);
    switch (blocker.code) {
      case 'broker_switch_deployment_running':
        return t('topbar.broker_switch.confirm.reason_spec_running', { count });
      case 'broker_switch_strategy_running':
        return t('topbar.broker_switch.confirm.reason_legacy_running', { count });
      case 'broker_switch_open_orders_present':
      case 'broker_switch_partial_fill_present':
        return t('topbar.broker_switch.confirm.reason_orders', { count });
      case 'broker_switch_positions_present':
        return t('topbar.broker_switch.confirm.reason_positions', { count });
      case 'broker_switch_target_not_available':
        return t('topbar.broker_switch.confirm.reason_target_unavailable');
      case 'broker_switch_target_not_configured':
        return t('topbar.broker_switch.confirm.reason_target_not_configured');
      case 'broker_switch_target_probe_failed':
        return t('topbar.broker_switch.confirm.reason_target_probe_failed');
      case 'broker_switch_current_not_ready':
        return t('topbar.broker_switch.confirm.reason_current_not_ready');
      case 'broker_switch_manifest_mismatch':
      case 'broker_switch_selection_changed':
        return t('topbar.broker_switch.confirm.reason_selection_changed');
      case 'broker_switch_in_progress':
        return t('topbar.broker_switch.confirm.reason_switch_in_progress');
      case 'broker_switch_preflight_unavailable':
        return t('topbar.broker_switch.confirm.reason_preflight_unavailable', {
          source: blocker.source
        });
      default:
        return blocker.message;
    }
  };

  const constrainFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ) ?? []
    ).filter((element) => !element.hasAttribute('hidden'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <Modal
      open={open}
      title={t('topbar.broker_switch.confirm.title')}
      subtitle={t('topbar.broker_switch.confirm.subtitle')}
      onClose={submitting ? () => undefined : onClose}
      size="md"
      dialogRef={dialogRef}
    >
      <div className={styles.content} onKeyDown={constrainFocus}>
        <div className={styles.route} aria-label={t('topbar.broker_switch.confirm.route_label')}>
          <strong>{previous?.displayName ?? '—'}</strong>
          <span aria-hidden="true">→</span>
          <strong>{target?.displayName ?? '—'}</strong>
        </div>
        <ul className={styles.checks} aria-live="polite">
          {checks.map((check) => {
            const passed = Boolean(validation) && check.blockers.length === 0;
            return (
              <li key={check.id} className={styles.check}>
                <span
                  className={
                    validating
                      ? styles.statusPending
                      : passed
                        ? styles.statusPassed
                        : styles.statusFailed
                  }
                  aria-hidden="true"
                >
                  {validating ? '…' : passed ? '✓' : '×'}
                </span>
                <div>
                  <span className={styles.checkLabel}>{check.label}</span>
                  {check.blockers.map((blocker, index) => (
                    <p className={styles.reason} key={`${blocker.code}:${blocker.source}:${index}`}>
                      {blockerMessage(blocker)}
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        {validating ? (
          <p className={styles.validationMessage}>
            {t('topbar.broker_switch.confirm.checking')}
          </p>
        ) : null}
        {validation && !validation.valid ? (
          <p className={styles.validationMessage}>
            {t('topbar.broker_switch.confirm.rechecking')}
          </p>
        ) : null}
        {validationError ? (
          <div className={styles.validationError} role="alert">
            <span>{validationError}</span>
            <button type="button" onClick={() => setValidationNonce((value) => value + 1)}>
              {t('common.retry')}
            </button>
          </div>
        ) : null}
        <p className={styles.notice}>{t('topbar.broker_switch.confirm.no_override')}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={submitting}>
            {t('common.cancel')}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={styles.primaryButton}
            onClick={onConfirm}
            disabled={submitting || !validation?.valid}
          >
            {submitting
              ? t('topbar.broker_switch.confirm.submitting')
              : t('topbar.broker_switch.confirm.submit')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default BrokerAdapterSwitchConfirmModal;
