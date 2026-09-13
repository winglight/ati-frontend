import { ReactNode } from 'react';
import clsx from 'clsx';
import styles from './PanelCard.module.css';

export interface PanelAction {
  label: string;
  onClick?: () => void;
  variant?: 'primary' | 'default';
  disabled?: boolean;
}

export interface PanelCardProps {
  title?: ReactNode;
  children: ReactNode;
  actions?: PanelAction[];
  footer?: ReactNode;
  dense?: boolean;
  className?: string;
  headerMeta?: ReactNode;
  subtitle?: ReactNode;
}

export function PanelCard({ title, children, actions, footer, dense = false, className, headerMeta, subtitle }: PanelCardProps) {
  const hasHeader = Boolean(title || subtitle || headerMeta || actions?.length);
  return (
    <section className={clsx(styles.card, dense && styles.dense, className)}>
      {hasHeader ? <header className={styles.header}>
        {title || subtitle ? <div className={styles.titleBlock}>
          {title ? <h3 className={styles.title}>{title}</h3> : null}
          {subtitle ? <div className={styles.subtitle}>{subtitle}</div> : null}
        </div> : null}
        {headerMeta ? <div className={styles.headerMeta}>{headerMeta}</div> : null}
        {actions?.length ? (
          <div className={styles.actions}>
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                className={clsx(
                  styles.actionButton,
                  action.variant === 'primary' && styles.primaryAction
                )}
                onClick={action.disabled ? undefined : action.onClick}
                disabled={action.disabled}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </header> : null}
      <div className={styles.content}>{children}</div>
      {footer ? <footer className={styles.footer}>{footer}</footer> : null}
    </section>
  );
}

export default PanelCard;
