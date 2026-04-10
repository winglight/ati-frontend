import { formatWithTimezone, normalizeTimestampToUtc } from './timezone.js';

export const NEWS_DISPLAY_TIMEZONE = 'Asia/Shanghai';
const NEWS_DISPLAY_OFFSET = '+08:00';

const toDate = (value: string | number | Date | null | undefined): Date | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string') {
    const normalized = normalizeTimestampToUtc(value) ?? value;
    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const formatNewsTimestamp = (
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }
): string => {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  const parsed = toDate(value);
  if (parsed === null) {
    return typeof value === 'string' ? value : '—';
  }
  return formatWithTimezone(parsed, options, 'zh-CN', NEWS_DISPLAY_TIMEZONE) ?? '—';
};

export const toNewsDateTimeLocalInputValue = (value: string | null): string => {
  if (!value) {
    return '';
  }
  const parsed = toDate(value);
  if (parsed === null) {
    return '';
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: NEWS_DISPLAY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(parsed);

  const lookup = new Map(parts.map((part) => [part.type, part.value]));
  const year = lookup.get('year');
  const month = lookup.get('month');
  const day = lookup.get('day');
  const hour = lookup.get('hour');
  const minute = lookup.get('minute');
  if (!year || !month || !day || !hour || !minute) {
    return '';
  }
  return `${year}-${month}-${day}T${hour}:${minute}`;
};

export const parseNewsDateTimeLocalInput = (value: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
  const parsed = new Date(`${withSeconds}${NEWS_DISPLAY_OFFSET}`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
};
