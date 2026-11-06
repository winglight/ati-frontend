import { useState } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import styles from './Reports.module.css';

import { bounds, shift, type Period } from './period';
export { bounds, shift, today, performanceRange } from './period';
export type { Grain, Period } from './period';
const key = (d: Date) => d.toISOString().slice(0, 10);
export default function PeriodNavigator({ period, onChange }: { period: Period; onChange: (period: Period) => void }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const y = Number(year), m = Number(month);
  const valid = /^\d{4}$/.test(year) && y >= 1900 && y <= 2200 && /^\d{1,2}$/.test(month) && m >= 1 && m <= 12;
  const interval = bounds(period);
  const end = new Date(`${interval.end}T12:00:00Z`); end.setUTCDate(end.getUTCDate()-1);
  const weekdayFormatter = new Intl.DateTimeFormat(i18n.resolvedLanguage, { weekday: 'short', timeZone: 'UTC' });
  const navigateMonth = (delta: number) => { if (!valid) return; const d = new Date(Date.UTC(y, m-1+delta, 1)); setYear(String(d.getUTCFullYear())); setMonth(String(d.getUTCMonth()+1)); };
  return <>
    <div className={styles.period}>
      <div className={styles.tags} role="group" aria-label={t('reports.period.interval')}>
        {(['day', 'week', 'month', 'year'] as const).map((grain) => <button key={grain} type="button" aria-pressed={period.grain===grain} onClick={() => onChange({ ...period, grain })}>{t(`reports.period.${grain}`)}</button>)}
      </div>
      <button type="button" aria-label={t('reports.period.previous')} onClick={() => onChange(shift(period,-1))}>‹</button>
      <span className={styles.periodLabel}>{interval.start}{period.grain!=='day' ? ` — ${key(end)}` : ''}</span>
      <button type="button" aria-label={t('reports.period.next')} onClick={() => onChange(shift(period,1))}>›</button>
      <button type="button" aria-label={t('reports.period.chooseDate')} onClick={() => { const [yy, mm] = period.anchorDate.split('-'); setYear(yy); setMonth(String(Number(mm))); setOpen(true); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2"/></svg>
      </button>
    </div>
    <Modal open={open} onClose={() => setOpen(false)} title={t('reports.period.chooseDate')} size="md">
      <div className={styles.calendarControls}>
        <button type="button" aria-label={t('reports.period.previousMonth')} disabled={!valid} onClick={() => navigateMonth(-1)}>‹</button>
        <label>{t('reports.period.year')}<input aria-label={t('reports.period.year')} type="number" min="1900" max="2200" value={year} onChange={e=>setYear(e.target.value)}/></label>
        <label>{t('reports.period.month')}<input aria-label={t('reports.period.month')} type="number" min="1" max="12" value={month} onChange={e=>setMonth(e.target.value)}/></label>
        <button type="button" aria-label={t('reports.period.nextMonth')} disabled={!valid} onClick={() => navigateMonth(1)}>›</button>
      </div>
      {!valid ? <p role="alert">{t('reports.period.invalid')}</p> : <div className={styles.calendarGrid}>
        {Array.from({length:7}, (_, index) => <span key={index}>{weekdayFormatter.format(Date.UTC(2026,0,5+index))}</span>)}
        {Array.from({length:(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7},(_,i)=><span key={`blank${i}`}/>)}
        {Array.from({length:new Date(Date.UTC(y,m,0)).getUTCDate()},(_,i)=>{ const date=key(new Date(Date.UTC(y,m-1,i+1))); return <button key={date} type="button" aria-pressed={date===period.anchorDate} onClick={()=>{onChange({...period,anchorDate:date});setOpen(false);}}>{i+1}</button>; })}
      </div>}
    </Modal>
  </>;
}
