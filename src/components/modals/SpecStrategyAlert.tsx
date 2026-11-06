import type { SpecStrategyAlert as Alert } from '@utils/specStrategyHealth';
import styles from './SpecStrategyAlert.module.css';

export function StrategyAlertIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M8.8 3.5a1.4 1.4 0 0 1 2.4 0l6.2 10.8a1.4 1.4 0 0 1-1.2 2.1H3.8a1.4 1.4 0 0 1-1.2-2.1z" />
    <path strokeLinecap="round" d="M10 7.4v4m0 2.4h.01" />
  </svg>;
}

export function SpecStrategyAlert({ alert, action, onAction }: { alert: Alert; action: string; onAction: () => void }) {
  return (
    <aside className={styles.banner} data-tone={alert.tone} aria-live="polite">
      <StrategyAlertIcon />
      <div>
        <strong>{alert.title}</strong>
        {alert.detail && <p>{alert.detail}</p>}
      </div>
      <button type="button" className={styles.action} onClick={onAction}>{action} <span aria-hidden="true">›</span></button>
    </aside>
  );
}
