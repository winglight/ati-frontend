import type {AccountSummary} from '@features/dashboard/types';

/** IB publishes realized PnL on its broker daily reset schedule; other providers
 * need an explicit day field rather than relabeling lifetime or total day PnL. */
export const resolveRibbonRealizedToday = (account:AccountSummary|null, adapterType?:string|null):number|null =>
  account?.pnlRealizedToday ?? (adapterType === 'ibkr_paper' ? account?.pnlRealized ?? null : null);
