import { ReactNode, useCallback, useEffect, useId, useRef, type Ref } from 'react';
import { useTranslation } from '@i18n';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { ModalDismissContext, useTopModalDismiss } from '@utils/modalDismiss';
import styles from './Modal.module.css';

interface ModalAction {
  label: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary';
}

export interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  actions?: ModalAction[];
  size?: 'default' | 'md' | 'lg' | 'xl';
  headerActions?: ReactNode;
  footer?: ReactNode;
  compactHeader?: boolean;
  inlineHeader?: boolean;
  variant?: 'default' | 'frameless';
  dialogClassName?: string;
  dialogRef?: Ref<HTMLDivElement>;
}

const modalRoot = typeof document !== 'undefined' ? document.body : null;
let bodyScrollLockCount = 0;
let bodyOverflowBeforeModal = '';

const lockBodyScroll = () => {
  if (!modalRoot) return;
  if (bodyScrollLockCount === 0) {
    bodyOverflowBeforeModal = modalRoot.style.overflow;
    modalRoot.style.overflow = 'hidden';
  }
  bodyScrollLockCount += 1;
};

const unlockBodyScroll = () => {
  if (!modalRoot || bodyScrollLockCount === 0) return;
  bodyScrollLockCount -= 1;
  if (bodyScrollLockCount === 0) {
    modalRoot.style.overflow = bodyOverflowBeforeModal;
    bodyOverflowBeforeModal = '';
  }
};

function Modal({
  open,
  title,
  subtitle,
  children,
  onClose,
  actions,
  size = 'default',
  headerActions,
  footer,
  compactHeader = false,
  inlineHeader = false,
  variant = 'default',
  dialogClassName,
  dialogRef
}: ModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const subtitleId = useId();
  const localDialogRef = useRef<HTMLDivElement | null>(null);
  const setDialogRef = useCallback((node: HTMLDivElement | null) => {
    localDialogRef.current = node;
    if (typeof dialogRef === 'function') dialogRef(node);
    else if (dialogRef) (dialogRef as { current: HTMLDivElement | null }).current = node;
  }, [dialogRef]);
  const { handleBackdropClick, layer, layerIndex } = useTopModalDismiss(open, onClose, { dialogRef: localDialogRef });
  useEffect(() => {
    if (!modalRoot) {
      return;
    }
    if (open) {
      lockBodyScroll();
      return unlockBodyScroll;
    }
    return;
  }, [open]);

  if (!open || !modalRoot) {
    return null;
  }

  const isFrameless = variant === 'frameless';

  const modalClassName = clsx(styles.modal, dialogClassName, {
    [styles.sizeMd]: size === 'md',
    [styles.sizeLg]: size === 'lg',
    [styles.sizeXl]: size === 'xl',
    [styles.frameless]: isFrameless
  });

  const labelledBy = isFrameless ? undefined : titleId;
  const describedBy = isFrameless || !subtitle ? undefined : subtitleId;

  const content = (
    <ModalDismissContext.Provider value={layer}>
    <div style={{ zIndex: 1000 + Math.max(0, layerIndex) }} className={styles.backdrop} role="presentation" onClick={handleBackdropClick}>
      <div
        ref={setDialogRef}
        tabIndex={-1}
        className={modalClassName}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-label={isFrameless ? title : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        {isFrameless ? (
          <div className={clsx(styles.header, styles.framelessHeader)}>
            <div className={clsx(styles.headerControls, styles.framelessHeaderControls)}>
              {headerActions ? (
                <div className={clsx(styles.headerActions, styles.framelessHeaderActions)}>
                  {headerActions}
                </div>
              ) : null}
              <button
                type="button"
                className={clsx(styles.closeButton, styles.framelessCloseButton)}
                onClick={onClose}
                aria-label={t('modals.common.close')}
              >
                ×
              </button>
            </div>
          </div>
        ) : (
          <div className={clsx(styles.header, compactHeader && styles.compactHeader, inlineHeader && styles.inlineHeader)}>
            <div className={styles.headerTexts}>
              <h2 id={titleId} className={styles.title} title={inlineHeader ? title : undefined}>
                {title}
              </h2>
              {subtitle ? (
                <p id={subtitleId} className={styles.subtitle} title={inlineHeader && typeof subtitle === 'string' ? subtitle : undefined}>
                  {subtitle}
                </p>
              ) : null}
            </div>
            <div className={styles.headerControls}>
              {headerActions ? <div className={styles.headerActions}>{headerActions}</div> : null}
              <button type="button" className={styles.closeButton} onClick={onClose} aria-label={t('modals.common.close')}>
                ×
              </button>
            </div>
          </div>
        )}
        <div className={clsx(styles.content, isFrameless && styles.framelessContent)}>{children}</div>
        {footer && !isFrameless ? <div className={styles.footer}>{footer}</div> : actions?.length && !isFrameless ? (
          <div className={styles.footer}>
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                className={styles.actionButton}
                onClick={() => {
                  action.onClick?.();
                  if (action.variant !== 'secondary') {
                    onClose();
                  }
                }}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
    </ModalDismissContext.Provider>
  );

  return createPortal(content, modalRoot);
}

export default Modal;

