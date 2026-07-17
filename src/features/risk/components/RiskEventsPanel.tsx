import PanelCard from '@features/dashboard/components/PanelCard';
import i18n, { useTranslation } from '@i18n';
import type { RiskEventItem } from '../types';
import styles from './RiskEventsPanel.module.css';
import { formatWithTimezone, normalizeTimestampToUtc } from '@utils/timezone';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface RiskEventsPanelProps {
  events: RiskEventItem[];
}

const levelClass = (level: string): string => {
  switch (level) {
    case 'critical':
    case 'error':
      return styles.levelCritical;
    case 'warning':
      return styles.levelWarning;
    default:
      return styles.levelInfo;
  }
};

function RiskEventsPanel({ events }: RiskEventsPanelProps) {
  useTranslation();
  return (
    <PanelCard title={l('Risk Alerts', '风险告警')}>
      <div className={styles.list}>
        <div className={styles.summary}>{l('Latest 30 events', '最近 30 条事件记录')}</div>
        {events.length === 0 ? (
          <div className={styles.empty}>{l('No risk events', '暂无风险事件')}</div>
        ) : (
          events.map((event) => (
            <div key={event.id} className={styles.eventItem}>
              <div className={styles.eventHeader}>
                <span className={`${styles.level} ${levelClass(event.level)}`}>
                  {event.level.toUpperCase()}
                </span>
                <span className={styles.symbol}>{event.symbol}</span>
                <span className={styles.timestamp}>
                  {formatWithTimezone(
                    normalizeTimestampToUtc(event.createdAt) ?? event.createdAt,
                    { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false },
                    (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN',
                    'Asia/Shanghai'
                  )}
                </span>
              </div>
              <div className={styles.message}>{event.message}</div>
              {event.actions.length ? (
                <div className={styles.actionsRow}>
                  {event.actions.map((action) => (
                    <span key={`${event.id}:${action.action}`} className={styles.actionTag}>
                      {action.action.replace(/_/g, ' ')}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </PanelCard>
  );
}

export default RiskEventsPanel;
