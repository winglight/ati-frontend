import assert from 'node:assert/strict';
import {act,fireEvent,render,waitFor,within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import type {PositionItem} from '@features/dashboard/types';
import type {PositionExitField,StrategyPositionExitSummary} from '@services/riskApi';
import PositionDetailModal from './PositionDetailModal';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';

const position:PositionItem={id:'fixture-account-position',accountId:'fixture-native',symbol:'MNQ',localSymbol:'MNQZ6',
  contractId:42,direction:'short',quantity:-1,avgPrice:26016,markPrice:26014.75,pnl:2.5};
const row:StrategyPositionExitSummary={position_id:'verified-native-lot',owner_id:'MANUAL',deployment_id:null,
  strategy_name:'Manual',position_qty:-1,avg_cost:26016,position_opened_at:'2026-11-23T14:30:00Z',local_symbol:'MNQZ6',
  contract_id:42,atr_value:null,stop_loss_price:null,take_profit_price:null,price_editable:true,confirmed_protection:{
    stop_loss_price:null,take_profit_price:null,stop_loss_source:null,take_profit_source:null}};
const calls:Array<[string,PositionExitField,number]>=[];
let complete:()=>void=()=>{};
setLanguage('en');
const ui=(owned:StrategyPositionExitSummary)=> <PositionDetailModal position={position} symbols={[]}
  target={{sl:null,tp:null,strategyPositions:[owned]}} atr={null} actions={null} onClose={()=>{}}
  onSaveProtection={async native=>{
    assert.equal(native.position_id,row.position_id);
  }}/>;
const view=render(<PositionDetailModal position={position} symbols={[]} target={{sl:null,tp:null,strategyPositions:[row]}}
  atr={null} actions={null} onClose={()=>{}} onSaveProtection={async (native,field,value)=>{
    calls.push([native.position_id,field,value]);
    if(field==='tp')throw new Error('Risk validation refused this fixture');
    await new Promise<void>(done=>{complete=done;});
  }}/>);
try{
  const panel=within(view.getByRole('region',{name:'Position protection'}));
  fireEvent.click(panel.getByRole('button',{name:'Set Stop loss'}));
  const stop=panel.getByRole('textbox',{name:'Stop loss'}) as HTMLInputElement;
  assert.equal(stop.value,'','No unsaved guide is used as the initial value');
  assert((panel.getByRole('button',{name:'Save'}) as HTMLButtonElement).disabled);
  fireEvent.change(stop,{target:{value:'26081.25'}});
  fireEvent.click(panel.getByRole('button',{name:'Save'}));
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0],['verified-native-lot','sl',26081.25]);
  assert((panel.getByRole('button',{name:'Set Take profit'}) as HTMLButtonElement).disabled);
  assert((panel.getByRole('button',{name:'Saving…'}) as HTMLButtonElement).disabled);
  await act(async()=>complete());
  await waitFor(()=>assert.match(panel.getByRole('status').textContent??'',/Saved/));

  fireEvent.click(panel.getByRole('button',{name:'Set Take profit'}));
  const target=panel.getByRole('textbox',{name:'Take profit'}) as HTMLInputElement;
  assert.equal(target.value,'');
  fireEvent.change(target,{target:{value:'25949.75'}});
  fireEvent.click(panel.getByRole('button',{name:'Save'}));
  await waitFor(()=>assert.equal(panel.getByRole('alert').textContent,'Risk validation refused this fixture'));
  assert.deepEqual(calls[1],['verified-native-lot','tp',25949.75]);
  assert.equal(target.value,'25949.75','Keep the user input when Risk rejects the edit');

  view.rerender(ui({...row,price_editable:false}));
  assert(!view.queryByRole('button',{name:'Set Stop loss'}));
  assert(!view.queryByRole('button',{name:'Set Take profit'}));
  assert(view.getByText(/cannot be edited from the current account or strategy view/));
  console.log('Position Detail sets previously empty SL or TP only for verified editable current lots.');
} finally {
  view.unmount();
}

let reads=0;
let opened=0;
const positions=render(<PositionsPanel compact exactExitTargets positions={[position]}
  exitTargets={{'POSITION:fixture-account-position':{sl:null,tp:null,strategyPositions:[row]}}}
  onSelectSymbol={()=>{}} onConfigureRiskRule={()=>{}} onRefresh={()=>{reads++;}}
  onOpenPositionDetail={()=>{opened++;}}
  onSavePositionProtection={async (owned,native,field,price)=>{
    assert.equal(owned.id,position.id);
    calls.push([native.position_id,field,price]);
    return price;
  }}/>);
try{
  fireEvent.click(positions.getByRole('button',{name:'Details'}));
  assert.equal(opened,1,'Opening the modal requests one protection read');
  const modal=within(positions.getByRole('region',{name:'Position protection'}));
  fireEvent.click(modal.getByRole('button',{name:'Refresh position protection'}));
  assert.equal(reads,1);
  assert.equal(calls.length,2,'Refresh does not start an edit');
  fireEvent.click(modal.getByRole('button',{name:'Set Take profit'}));
  fireEvent.change(modal.getByRole('textbox',{name:'Take profit'}),{target:{value:'25950.25'}});
  fireEvent.click(modal.getByRole('button',{name:'Save'}));
  await waitFor(()=>assert.equal(modal.getByRole('status').textContent,'Saved Take profit at 25950.25.'));
  assert.deepEqual(calls[2],['verified-native-lot','tp',25950.25]);
}finally{
  positions.unmount();
}

const principal={...row,position_id:'strategy-lot-6',owner_id:'spec-deployment:6',deployment_id:6,strategy_name:'Selected strategy'};
const foreign={...row,position_id:'strategy-lot-44',owner_id:'spec-deployment:44',deployment_id:44,strategy_name:'Other strategy'};
const strategy=render(<PositionsPanel compact exactExitTargets deploymentId={6} positions={[{...position,quantity:-2}]}
  exitTargets={{'POSITION:fixture-account-position':{sl:null,tp:null,strategyPositions:[principal,foreign]}}}
  onSelectSymbol={()=>{}} onConfigureRiskRule={()=>{}} onSavePositionProtection={async (_,native,field,price)=>{
    calls.push([native.position_id,field,price]);
  }}/>);
try{
  fireEvent.click(strategy.getByRole('button',{name:'Details'}));
  const modal=within(strategy.getByRole('region',{name:'Position protection'}));
  assert.equal(modal.getAllByRole('button',{name:'Set Stop loss'}).length,1);
  assert(!strategy.queryByText('Other strategy'),'Strategy details do not expose another deployment');
  fireEvent.click(modal.getByRole('button',{name:'Set Stop loss'}));
  fireEvent.change(modal.getByRole('textbox',{name:'Stop loss'}),{target:{value:'26081.25'}});
  fireEvent.click(modal.getByRole('button',{name:'Save'}));
  await waitFor(()=>assert.match(modal.getByRole('status').textContent??'',/Saved/));
  assert.deepEqual(calls[3],['strategy-lot-6','sl',26081.25]);
}finally{
  strategy.unmount();
}

const manualChanges:Array<[PositionExitField,number]>=[];
const manualSave=async (field:PositionExitField,price:number)=>{manualChanges.push([field,price]);};
const manualView=(target:null|{sl:null;tp:null;strategyPositions:StrategyPositionExitSummary[]})=>
  <PositionDetailModal position={position} symbols={[]} target={target} atr={null} actions={null} onClose={()=>{}}
    onSaveProtection={async()=>{throw new Error('Never route manual inputs to a fabricated lifecycle');}}
    onSaveManualNetProtection={manualSave}/>;
const withoutProtection=render(manualView(null));
try{
  fireEvent.click(withoutProtection.getByRole('tab',{name:'Risk & exits'}));
  const panel=within(withoutProtection.getByRole('region',{name:'Position protection'}));
  for(const [name,price] of [['Stop loss','26081.25'],['Take profit','25949.75']]){
    fireEvent.click(panel.getByRole('button',{name:'Set '+name}));
    const input=panel.getByRole('textbox',{name}) as HTMLInputElement;
    assert.equal(input.value,'','An absent protection has no invented price');
    fireEvent.change(input,{target:{value:price}});
    fireEvent.click(panel.getByRole('button',{name:'Save'}));
    await waitFor(()=>assert.match(panel.getByRole('status').textContent??'',/Saved/));
  }
  assert.deepEqual(manualChanges,[['sl',26081.25],['tp',25949.75]]);
  withoutProtection.rerender(manualView({sl:null,tp:null,strategyPositions:[{...row,price_editable:false}]}));
  assert(!panel.queryByRole('button',{name:'Set Stop loss'}),'A known noneditable lifecycle must not get a fallback editor');
} finally { withoutProtection.unmount(); }
