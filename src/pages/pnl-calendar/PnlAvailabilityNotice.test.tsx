import { renderToStaticMarkup } from 'react-dom/server';
import { setLanguage } from '@i18n';
import { PnLCalendarUnavailableError } from '@services/pnlCalendarApi';
import PnlAvailabilityNotice from './PnlAvailabilityNotice.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

setLanguage('en');
const error = new PnLCalendarUnavailableError({ ledgerRevision: 'ledger-42' }, {
  status: 'INCOMPLETE',
  metricStatus: 'UNAVAILABLE',
  issues: [{
    code: 'MISSING_OPENING_LOT',
    fillId: 'fill-42',
    orderId: 'order-42',
    at: '2026-10-01T14:00:00Z',
    owner: 'console',
    accountSecret: 'must-not-display'
  }, { code: 'UNRESOLVED_ENTRY_LINK' }]
});
const unavailable = renderToStaticMarkup(<PnlAvailabilityNotice loading={false} error={error} />);
assert(unavailable.includes('role="alert"') && unavailable.includes('PnL unavailable'), 'Incomplete accounting must be a visible unavailable state');
assert(unavailable.includes('MISSING_OPENING_LOT') && unavailable.includes('UNRESOLVED_ENTRY_LINK'), 'All quality issue codes must be shown');
assert(unavailable.includes('fill-42') && unavailable.includes('order-42') && unavailable.includes('2026-10-01T14:00:00Z'), 'Known issue locations must be shown');
assert(unavailable.includes('ledger-42'), 'Ledger provenance should be shown');
assert(!unavailable.includes('must-not-display'), 'Unknown issue fields must not be dumped into the UI');
assert(!unavailable.includes('0.00') && !unavailable.includes('0%'), 'Unavailable metrics must not be represented as zero');

const loading = renderToStaticMarkup(<PnlAvailabilityNotice loading error={error} />);
assert(loading.includes('role="status"') && loading.includes('Loading PnL'), 'Loading must be distinct from accounting failure');
assert(!loading.includes('MISSING_OPENING_LOT'), 'A new request should not retain a stale failure notice');

const failed = renderToStaticMarkup(<PnlAvailabilityNotice loading={false} error={new Error('Select an account')} />);
assert(failed.includes('Select an account') && failed.includes('PnL unavailable'), 'Request failures must remain visible');
assert(!failed.includes('0.00'), 'Failed requests must not display a zero dashboard');

setLanguage('zh');
const chinese = renderToStaticMarkup(<PnlAvailabilityNotice loading={false} error={error} />);
assert(chinese.includes('盈亏暂不可用') && chinese.includes('账务数据不完整'), 'The unavailable state must support Chinese');
console.log('PnL availability notice tests passed');
