import assert from 'node:assert/strict';
import {it} from 'node:test';
import {act,cleanup,render} from '@testing-library/react';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import i18n from '@i18n';
import {store as appStore,type RootState} from '@store/index';
import accountReducer,{setAccountSummary} from '@store/slices/accountSlice';
import {mapAccountSummary} from '@services/accountApi';
import WorkspaceAccountRibbon from './WorkspaceAccountRibbon';
it('reflects pushed broker PnL and margin without turning missing fields into profit or a zero margin',async()=>{
  const language=i18n.language;await i18n.changeLanguage('en');
  const snapshot=mapAccountSummary({account:'fixture-account',currency:'USD',updated_at:'2026-11-09T12:00:00Z',fields:{},metrics:{NetLiquidation:10000,RealizedPnLToday:12,UnrealizedPnL:96.5,InitMarginReq:2272}});
  const initial={...appStore.getState(),account:{...appStore.getState().account,summary:snapshot}};
  const local=configureStore({reducer:(state:RootState=initial,action)=>({...state,account:accountReducer(state.account,action)})});
  const view=render(<Provider store={local}><WorkspaceAccountRibbon live={false}/></Provider>);
  try {
    assert(view.getByText('+$96.50'));assert(view.getByText('+$12.00'));
    await act(async()=>{local.dispatch(setAccountSummary({...snapshot,pnlUnrealized:-20.25}));});
    assert(view.getByText('-$20.25'));assert.equal(view.queryByText('+$96.50'),null);
    await act(async()=>{local.dispatch(setAccountSummary({...snapshot,pnlUnrealized:0}));});
    assert(view.getByText('+$0.00'));
    await act(async()=>{local.dispatch(setAccountSummary({...snapshot,pnlUnrealized:null,marginUsed:null,marginRatio:null}));});
    assert.equal(view.queryByText('+$0.00'),null);assert.equal(view.queryByText('$—'),null);
    assert.equal(view.queryAllByRole('button',{name:/unread notifications/i}).length,0);
  } finally {cleanup();await i18n.changeLanguage(language);}
});
