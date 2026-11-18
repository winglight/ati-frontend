import styles from './CopilotPanel.module.css';

const date = (value: number | null | undefined) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const result = new Date(value * 1000);
  return Number.isFinite(result.getTime()) ? result : null;
};
const pad = (value: number) => String(value).padStart(2, '0');
const day = (value: Date) => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
const clock = (value: Date) => `${pad(value.getHours())}:${pad(value.getMinutes())}`;

/** Stored server times, shown in the browser's local timezone, never render time. */
export function messageTimeLabel(at?: number | null, previousAt?: number | null) {
  const current = date(at), previous = date(previousAt);
  if (!current) return null;
  return `--${!previous || day(previous) !== day(current) ? day(current) + ' ' : ''}${clock(current)}--`;
}

export function ChatTime({at}: {at: number}) {
  const current = date(at);
  if (!current) return null;
  const label = day(current) === day(new Date()) ? clock(current) : `${pad(current.getMonth() + 1)}:${pad(current.getDate())}`;
  return <time className={styles.chatTime} dateTime={current.toISOString()}>{label}</time>;
}

export default function MessageTime({at, previousAt}: {at?: number | null; previousAt?: number | null}) {
  const label = messageTimeLabel(at, previousAt);
  return label ? <time className={styles.messageTime} dateTime={date(at)!.toISOString()}>{label}</time> : null;
}
