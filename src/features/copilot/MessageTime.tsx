import styles from './CopilotPanel.module.css';

const date = (value: number | null | undefined) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const result = new Date(value * 1000);
  return Number.isFinite(result.getTime()) ? result : null;
};
const pad = (value: number) => String(value).padStart(2, '0');
const day = (value: Date) => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;

/** Stored server times, shown in the browser's local timezone, never render time. */
export function messageTimeLabel(at?: number | null, previousAt?: number | null) {
  const current = date(at), previous = date(previousAt);
  if (!current) return null;
  const clock = `${pad(current.getHours())}:${pad(current.getMinutes())}`;
  return `--${!previous || day(previous) !== day(current) ? day(current) + ' ' : ''}${clock}--`;
}

export default function MessageTime({at, previousAt}: {at?: number | null; previousAt?: number | null}) {
  const label = messageTimeLabel(at, previousAt);
  return label ? <time className={styles.messageTime} dateTime={date(at)!.toISOString()}>{label}</time> : null;
}
