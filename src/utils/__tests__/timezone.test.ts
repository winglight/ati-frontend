import { formatWithTimezone, __timezoneTestUtils } from '../timezone.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const originalDateTimeFormat = Intl.DateTimeFormat;
const callOptions: Array<Intl.DateTimeFormatOptions | undefined> = [];

try {
  const mockedDateTimeFormat = (function (
    _locale?: string | string[],
    options?: Intl.DateTimeFormatOptions
  ) {
    callOptions.push(options);
    return {
      format: () => (options?.timeZone ? `tz:${options.timeZone}` : 'tz:default'),
      resolvedOptions: () => ({ timeZone: 'America/New_York' })
    };
  }) as unknown as typeof Intl.DateTimeFormat;

  Object.defineProperty(Intl, 'DateTimeFormat', {
    configurable: true,
    writable: true,
    value: mockedDateTimeFormat
  });
  __timezoneTestUtils.resetRuntimeTimeZoneCache();

  const result = formatWithTimezone('2024-01-01T12:00:00Z', { hour: '2-digit' }, 'en-US');
  assert(result === 'tz:America/New_York', 'Runtime resolved timezone should be preferred');
  assert(
    callOptions.some((options) => options?.timeZone === 'America/New_York'),
    'Formatter should receive the runtime resolved timezone'
  );
} finally {
  Object.defineProperty(Intl, 'DateTimeFormat', {
    configurable: true,
    writable: true,
    value: originalDateTimeFormat
  });
  __timezoneTestUtils.resetRuntimeTimeZoneCache();
}

console.log('runtime timezone preference tests passed');
