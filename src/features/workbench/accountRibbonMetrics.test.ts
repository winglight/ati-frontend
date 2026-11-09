import assert from 'node:assert/strict';
import {it} from 'node:test';
import {resolveRibbonRealizedToday} from './accountRibbonMetrics';
import {mapAccountSummary} from '@services/accountApi';
it('uses broker day realized only for IB and never relabels an unknown provider period',()=>{
  const account=mapAccountSummary({account:'fixture',currency:'USD',updated_at:'2026-11-09T12:00:00Z',fields:{},metrics:{RealizedPnL:25,DailyPnL:99}});
  assert.equal(resolveRibbonRealizedToday(account,'ibkr_paper'),25);
  assert.equal(resolveRibbonRealizedToday(account,'alpaca_paper'),null);
  assert.equal(resolveRibbonRealizedToday(account,'ccxt_crypto'),null);
  assert.equal(resolveRibbonRealizedToday({...account,pnlRealizedToday:0},'ibkr_paper'),0);
  assert.equal(resolveRibbonRealizedToday({...account,pnlRealizedToday:7},'alpaca_paper'),7);
  assert.equal(resolveRibbonRealizedToday(null,'ibkr_paper'),null);
});
