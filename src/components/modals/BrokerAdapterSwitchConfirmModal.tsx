import Modal from './Modal';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from '@i18n';
import type { BrokerProfile } from '@services/brokerRuntimeApi';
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

  useEffect(() => {
    if (open) confirmRef.current?.focus();
  }, [open]);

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
        <ul className={styles.checks}>
          <li>{t('topbar.broker_switch.confirm.check_orders')}</li>
          <li>{t('topbar.broker_switch.confirm.check_positions')}</li>
          <li>{t('topbar.broker_switch.confirm.check_strategies')}</li>
          <li>{t('topbar.broker_switch.confirm.pause_side_effects')}</li>
        </ul>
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
            disabled={submitting}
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
