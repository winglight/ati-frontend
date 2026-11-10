import assert from 'node:assert/strict';
import {it} from 'node:test';
import {cleanup,fireEvent,render,within} from '@testing-library/react';
import i18n from '@i18n';
import OrdersPanel from './OrdersPanel';
import type {OrderItem} from '../types';
it('compact orders preserve card facts and native actions without an Orders/count heading',async()=>{
  const original=i18n.language;await i18n.changeLanguage('en');
  const order:OrderItem={id:'fixture-order',adapterId:'fixture',symbol:'MNQ',side:'sell',type:'market',quantity:2,filled:2,status:'filled',source:'risk',updatedAt:'2026-11-09T12:34:56Z',executedAt:'2026-11-09T12:34:56Z',fillPrice:27001.25,pnl:-34.75,commission:1.22,strategyName:'Verified Alpha',positionEffect:'close',exitReasonSemantic:'stop_loss'};
  const details:OrderItem[]=[];const view=render(<OrdersPanel compact orders={[order]} onSelectSymbol={()=>{}} onViewDetail={value=>details.push(value)} onCreateOrder={()=>{}}/>);
  try {
    assert.equal(view.queryAllByRole('heading').length,0);
    const table=view.getByRole('table',{name:'Account orders'});
    assert(within(table).getByText('-34.75'));
    assert(within(table).getByText('1.22',{exact:true}));
    assert(within(table).getByText('Verified Alpha'));
    assert(within(table).getByText(/(?:Exit|Close).*Stop Loss/i));
    assert.equal(table.querySelector('time')?.dateTime,order.executedAt);
    fireEvent.click(within(table).getByRole('button',{name:'Details'}));
    assert.equal(details[0],order);
  } finally {cleanup();await i18n.changeLanguage(original);}
});


it('does not invent an opening action or stop-loss reason when list evidence is missing',async()=>{
  const language=i18n.language;await i18n.changeLanguage('en');
  const order:OrderItem={id:'missing-evidence',adapterId:'fixture',symbol:'TEST',side:'sell',type:'market',quantity:1,filled:0,status:'pending',source:'risk',updatedAt:'2026-11-09T12:00:00Z'};
  const view=render(<OrdersPanel compact orders={[order]} onSelectSymbol={()=>{}} onViewDetail={()=>{}} onCreateOrder={()=>{}}/>);
  try {const table=view.getByRole('table',{name:'Account orders'});assert(!/Stop Loss|Entry/.test(table.querySelector('tbody')?.textContent??''));assert(table.textContent?.includes('—'));}
  finally {cleanup();await i18n.changeLanguage(language);}
});
