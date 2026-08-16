import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatBrowserDateTime, zonedLocalDateTimeToUtc } from './formatBrowserDateTime';

describe('Screener timezone formatting', () => {
  it('renders stored UTC timestamps in the configured Screener timezone', () => {
    assert.match(
      formatBrowserDateTime('2026-08-14T14:30:00Z', 'America/New_York'),
      /10:30:00/
    );
  });

  it('converts a Screener-local deadline to UTC before saving', () => {
    assert.equal(
      zonedLocalDateTimeToUtc('2026-08-14T10:30', 'America/New_York'),
      '2026-08-14T14:30:00.000Z'
    );
  });
});
