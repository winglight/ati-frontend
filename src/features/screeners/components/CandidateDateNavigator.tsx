import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { fetchScreenerCandidateCalendar } from '@services/screenersApi';
import { useTranslation } from '@i18n';
import type { ScreenerCandidateCalendar } from '../types';
import { useTopModalDismiss } from '@utils/modalDismiss';
import styles from './screeners.module.css';

interface Props {
  screenerId: string;
  selectedDate: string | null;
  previousTradingDate: string | null;
  nextTradingDate: string | null;
  disabled?: boolean;
  onSelect: (date: string) => void;
}

const monthOf = (value: string | null): string => value?.slice(0, 7) ?? new Date().toISOString().slice(0, 7);

const shiftMonth = (month: string, delta: number): string => {
  const [year, value] = month.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, value - 1 + delta, 1));
  return shifted.toISOString().slice(0, 7);
};

const monthCells = (month: string): Array<string | null> => {
  const [year, value] = month.split('-').map(Number);
  const firstWeekday = new Date(Date.UTC(year, value - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return [
    ...Array.from<null>({ length: firstWeekday }).fill(null),
    ...Array.from({ length: days }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`)
  ];
};

const formatDate = (value: string | null): string => {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC'
  }).format(new Date(`${value}T12:00:00Z`));
};

const formatMonth = (value: string): string => new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'long',
  timeZone: 'UTC'
}).format(new Date(`${value}-01T12:00:00Z`));

export default function CandidateDateNavigator({
  screenerId,
  selectedDate,
  previousTradingDate,
  nextTradingDate,
  disabled,
  onSelect
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => monthOf(selectedDate));
  const [calendar, setCalendar] = useState<ScreenerCandidateCalendar | null>(null);
  const calendarButtonRef = useRef<HTMLButtonElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [calendarStyle, setCalendarStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  useTopModalDismiss(open && calendarStyle.visibility !== 'hidden', () => setOpen(false), { dialogRef: calendarRef, outsideRefs: [calendarRef, calendarButtonRef], returnFocusRef: calendarButtonRef });

  const cells = useMemo(() => monthCells(month), [month]);
  const candidateDates = useMemo(() => new Set(calendar?.datesWithCandidates ?? []), [calendar]);
  const tradingDates = useMemo(() => new Set(calendar?.tradingDates ?? []), [calendar]);

  useEffect(() => {
    if (selectedDate) setMonth(monthOf(selectedDate));
  }, [selectedDate]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetchScreenerCandidateCalendar(screenerId, month, controller.signal)
      .then(setCalendar)
      .catch(() => { if (!controller.signal.aborted) setCalendar(null); });
    return () => controller.abort();
  }, [month, open, screenerId]);

  useLayoutEffect(() => {
    if (!open) return;
    const positionCalendar = () => {
      const anchor = calendarButtonRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const viewportPadding = 16;
      const width = Math.min(320, window.innerWidth - viewportPadding * 2);
      const measuredHeight = calendarRef.current?.getBoundingClientRect().height ?? 330;
      const left = Math.min(
        Math.max(viewportPadding, anchor.right - width),
        window.innerWidth - width - viewportPadding
      );
      const below = anchor.bottom + 8;
      const above = anchor.top - measuredHeight - 8;
      const top = below + measuredHeight <= window.innerHeight - viewportPadding
        ? below
        : Math.max(viewportPadding, above);
      setCalendarStyle({ left, top, width, visibility: 'visible' });
    };
    positionCalendar();
    window.addEventListener('resize', positionCalendar);
    window.addEventListener('scroll', positionCalendar, true);
    return () => {
      window.removeEventListener('resize', positionCalendar);
      window.removeEventListener('scroll', positionCalendar, true);
    };
  }, [calendar, month, open]);

  const choose = (date: string) => {
    onSelect(date);
    setOpen(false);
  };

  return (
    <div className={styles.candidateDateNavigator}>
      <button type="button" className={styles.dateArrow} aria-label={t('screeners.detail.previousTradingDay')} disabled={disabled || !previousTradingDate} onClick={() => previousTradingDate && onSelect(previousTradingDate)}>‹</button>
      <div className={styles.candidateDateLabel}>
        <strong>{formatDate(selectedDate)}</strong>
      </div>
      <div className={styles.calendarAnchor}>
        <button ref={calendarButtonRef} type="button" className={styles.calendarButton} aria-label={t('screeners.detail.openCandidateCalendar')} aria-expanded={open} disabled={disabled || !selectedDate} onClick={() => setOpen((current) => !current)}>
          <span aria-hidden="true">▦</span>
        </button>
        {open ? createPortal(
          <div ref={calendarRef} tabIndex={-1} className={styles.candidateCalendar} style={calendarStyle} role="dialog" aria-label={t('screeners.detail.candidateCalendar')}>
            <header>
              <button type="button" aria-label={t('screeners.detail.previousMonth')} onClick={() => setMonth((current) => shiftMonth(current, -1))}>‹</button>
              <strong>{formatMonth(month)}</strong>
              <button type="button" aria-label={t('screeners.detail.nextMonth')} onClick={() => setMonth((current) => shiftMonth(current, 1))}>›</button>
            </header>
            <div className={styles.calendarWeekdays}>{['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => <span key={day}>{t(`screeners.detail.weekdays.${day}`)}</span>)}</div>
            <div className={styles.calendarDays}>{cells.map((date, index) => date ? (
              <button
                type="button"
                key={date}
                className={`${candidateDates.has(date) ? styles.calendarHasCandidates : ''} ${date === selectedDate ? styles.calendarSelected : ''}`}
                disabled={!tradingDates.has(date) || Boolean(calendar?.currentDate && date > calendar.currentDate)}
                title={candidateDates.has(date) ? t('screeners.detail.hasCandidates') : undefined}
                onClick={() => choose(date)}
              >{Number(date.slice(-2))}</button>
            ) : <span key={`empty-${index}`} />)}</div>
          </div>,
          document.body
        ) : null}
      </div>
      <button type="button" className={styles.dateArrow} aria-label={t('screeners.detail.nextTradingDay')} disabled={disabled || !nextTradingDate} onClick={() => nextTradingDate && onSelect(nextTradingDate)}>›</button>
    </div>
  );
}
