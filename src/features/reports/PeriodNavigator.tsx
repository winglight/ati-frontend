import { useState } from 'react';
import Modal from '@components/modals/Modal';
import styles from './Reports.module.css';

import { bounds, shift, type Period } from './period';
export { bounds, shift, today, performanceRange } from './period';
export type { Grain, Period } from './period';
const key = (d: Date) => d.toISOString().slice(0, 10);
export default function PeriodNavigator({ period, onChange }: { period: Period; onChange: (period: Period) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const y = Number(year), m = Number(month);
  const valid = /^\d{4}$/.test(year) && y >= 1900 && y <= 2200 && /^\d{1,2}$/.test(month) && m >= 1 && m <= 12;
  const interval = bounds(period);
  const end = new Date(`${interval.end}T12:00:00Z`); end.setUTCDate(end.getUTCDate()-1);
  const navigateMonth = (delta: number) => { if (!valid) return; const d = new Date(Date.UTC(y, m-1+delta, 1)); setYear(String(d.getUTCFullYear())); setMonth(String(d.getUTCMonth()+1)); };
  return <>
    <div className={styles.period}>
      <div className={styles.tags} role="group" aria-label="时间间隔">
        {(['day', 'week', 'month', 'year'] as const).map((grain, i) => <button key={grain} type="button" aria-pressed={period.grain===grain} onClick={() => onChange({ ...period, grain })}>{['日', '周', '月', '年'][i]}</button>)}
      </div>
      <button type="button" aria-label="上一周期" onClick={() => onChange(shift(period,-1))}>‹</button>
      <span className={styles.periodLabel}>{interval.start}{period.grain!=='day' ? ` — ${key(end)}` : ''}</span>
      <button type="button" aria-label="下一周期" onClick={() => onChange(shift(period,1))}>›</button>
      <button type="button" aria-label="选择日期" onClick={() => { const [yy, mm] = period.anchorDate.split('-'); setYear(yy); setMonth(String(Number(mm))); setOpen(true); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2"/></svg>
      </button>
    </div>
    <Modal open={open} onClose={() => setOpen(false)} title="选择日期" size="md">
      <div className={styles.calendarControls}>
        <button type="button" aria-label="上一月" disabled={!valid} onClick={() => navigateMonth(-1)}>‹</button>
        <label>年<input aria-label="年" type="number" min="1900" max="2200" value={year} onChange={e=>setYear(e.target.value)}/></label>
        <label>月<input aria-label="月" type="number" min="1" max="12" value={month} onChange={e=>setMonth(e.target.value)}/></label>
        <button type="button" aria-label="下一月" disabled={!valid} onClick={() => navigateMonth(1)}>›</button>
      </div>
      {!valid ? <p role="alert">请输入1900—2200年的年份和1—12月。</p> : <div className={styles.calendarGrid}>
        {['一','二','三','四','五','六','日'].map(day=><span key={day}>{day}</span>)}
        {Array.from({length:(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7},(_,i)=><span key={`blank${i}`}/>)}
        {Array.from({length:new Date(Date.UTC(y,m,0)).getUTCDate()},(_,i)=>{ const date=key(new Date(Date.UTC(y,m-1,i+1))); return <button key={date} type="button" aria-pressed={date===period.anchorDate} onClick={()=>{onChange({...period,anchorDate:date});setOpen(false);}}>{i+1}</button>; })}
      </div>}
    </Modal>
  </>;
}
