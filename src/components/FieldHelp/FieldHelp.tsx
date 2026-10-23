import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type LabelHTMLAttributes,
  type ReactNode,
} from 'react';
import { useTopModalDismiss } from '@utils/modalDismiss';
import styles from './FieldHelp.module.css';

export interface FieldHelpProps extends LabelHTMLAttributes<HTMLLabelElement> {
  label: ReactNode;
  description: ReactNode;
}

function FieldHelp({
  label,
  description,
  className,
  children,
  ...labelProps
}: FieldHelpProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const popoverId = useMemo(() => `field-help-${id}`, [id]);
  const labelTextId = useMemo(() => `${popoverId}-label`, [popoverId]);
  const descriptionId = useMemo(() => `${popoverId}-description`, [popoverId]);

  const close = useCallback(() => {
    setIsOpen(false);
  }, []);

  useTopModalDismiss(isOpen, close, { dialogRef: popoverRef, outsideRefs: [popoverRef, triggerRef], returnFocusRef: triggerRef });

  const toggle = () => {
    setIsOpen((prev) => !prev);
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle();
    }
  };

  const srLabel = typeof label === 'string' ? `Toggle help for ${label}` : 'Toggle help';

  return (
    <label {...labelProps} className={[styles.wrapper, className].filter(Boolean).join(' ')}>
      <span className={styles.header}>
        <span className={styles.labelText} id={labelTextId}>
          {label}
        </span>
        <button
          type="button"
          className={styles.helpButton}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-controls={popoverId}
          onClick={toggle}
          onKeyDown={handleTriggerKeyDown}
          ref={triggerRef}
        >
          <span aria-hidden="true" className={styles.helpIcon}>
            ?
          </span>
          <span className={styles.srOnly}>{srLabel}</span>
        </button>
      </span>
      {children}
      {isOpen ? (
        <div
          id={popoverId}
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelTextId}
          aria-describedby={descriptionId}
          className={styles.popover}
          ref={popoverRef}
          tabIndex={-1}
        >
          <div id={descriptionId} className={styles.popoverBody}>
            {description}
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              close();
            }}
          >
            Close
          </button>
        </div>
      ) : null}
    </label>
  );
}

export default FieldHelp;
