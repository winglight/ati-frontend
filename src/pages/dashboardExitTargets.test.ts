import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PositionItem} from '@features/dashboard/types';
import type {StrategyPositionExitSummary} from '@services/riskApi';
import {mergeExitOverlayItems, positionExitTargetKey, resolveChartPosition, resolveNativePositionAccount, resolveVerifiedPositionExitTarget} from './dashboardExitTargets';

const position:PositionItem={id:'test-position',symbol:'MNQ',localSymbol:'MNQZ6',contractId:42,accountId:'native-fixture',
  direction:'short',quantity:-1,avgPrice:26016,markPrice:26014.75,pnl:2.5,positionOpenedAt:'2026-11-23T14:30:00Z'};
const scope={brokerAccountId:'logical-fixture',brokerProfileId:'profile-fixture',environment:'PAPER',nativeAccountId:'native-fixture'};
const opening='2026-11-23T14:30:00.000+00:00';
const owned:StrategyPositionExitSummary={position_id:'current-lot',owner_id:'MANUAL',deployment_id:null,strategy_name:'Manual',
  position_qty:-1,avg_cost:26016,position_opened_at:opening,local_symbol:'MNQZ6',contract_id:42,atr_value:null,
  broker_account_id:scope.brokerAccountId,broker_profile_id:scope.brokerProfileId,broker_environment:scope.environment,
  // These legacy levels are deliberately chart-style guide prices, not saved.
  stop_loss_price:26079.79,take_profit_price:25949.71,confirmed_stop_price:26079.79,price_editable:true,
  stop_loss_execution:'broker_stp',confirmed_protection:{stop_loss_price:26079.75,take_profit_price:25949.75,
    stop_loss_source:'broker_stp',take_profit_source:'risk_trigger',saved_unconfirmed_stop_loss_price:26080.50}};
const fromRisk=(rows:StrategyPositionExitSummary[],ownershipStatus='verified')=>mergeExitOverlayItems({}, {}, [
  {symbol:'MNQ',sl:26900,tp:25800,atr:null},
  {symbol:'CONTRACT:42',sl:26900,tp:25800,atr:null,ownershipStatus,strategyPositions:rows}
]).targets;

test('same verified active position uses only authoritative protection in chart/list (not guides)',()=>{
  assert.equal(positionExitTargetKey(position),'POSITION:test-position');
  const targets=fromRisk([owned]);
  const verified=resolveVerifiedPositionExitTarget(position,targets,scope);
  assert.equal(verified?.sl,26079.75);
  assert.equal(verified?.tp,25949.75);
  assert.equal(verified?.strategyPositions?.[0].confirmed_stop_price,26079.75);
  assert(verified?.strategyPositions?.[0].price_editable);
  assert.equal(verified?.strategyPositions?.[0].confirmed_protection?.saved_unconfirmed_stop_loss_price,26080.50);

  const guideOnly=resolveVerifiedPositionExitTarget(position,fromRisk([{...owned,confirmed_protection:undefined}]),scope);
  assert.deepEqual([guideOnly?.sl,guideOnly?.tp,guideOnly?.strategyPositions?.[0].confirmed_stop_price],[null,null,null]);
  assert.equal(guideOnly?.strategyPositions?.[0].price_editable,true);
  const riskOnly=resolveVerifiedPositionExitTarget(position,fromRisk([{...owned,confirmed_protection:{
    stop_loss_price:26076.50,take_profit_price:null,stop_loss_source:'risk_market',take_profit_source:null
  }}]),scope);
  assert.equal(riskOnly?.sl,26076.50);
  assert.equal(riskOnly?.strategyPositions?.[0].confirmed_stop_price,null);
  assert.equal(riskOnly?.tp,null);
});

test('switching accounts, profile, environment, expiry or reopening cannot borrow a level',()=>{
  for(const scoped of [null,{...scope,environment:'LIVE'},{...scope,brokerAccountId:'different'},
    {...scope,brokerProfileId:'different'},{...scope,nativeAccountId:'different'}]){
    assert.equal(resolveVerifiedPositionExitTarget(position,fromRisk([owned]),scoped),null);
  }
  for(const current of [{...position,accountId:'different'},
    {...position,localSymbol:'MNQH7'}, {...position,contractId:43},
    {...position,quantity:0},
    {...position,quantity:1,direction:'long' as const}]){
    assert.equal(resolveVerifiedPositionExitTarget(current,fromRisk([owned]),scope),null);
  }
  assert.equal(resolveVerifiedPositionExitTarget(position,fromRisk([owned],'unavailable'),scope),null);
  assert.equal(resolveVerifiedPositionExitTarget(position,fromRisk([owned,owned]),scope),null);
  assert.equal(resolveVerifiedPositionExitTarget(position,fromRisk([{...owned,position_qty:-0.5}]),scope),null);
  assert.equal(resolveVerifiedPositionExitTarget(position,fromRisk([{...owned,broker_environment:undefined}]),scope),null);
});

test('root contract ambiguities do not choose the first position for the chart',()=>{
  const next={...position,id:'different-contract',localSymbol:'MNQH7',contractId:43};
  assert.equal(resolveChartPosition([position,next],'MNQ'),null);
  assert.equal(resolveChartPosition([position,next],'MNQZ6'),position);
  assert.equal(resolveChartPosition([position,next],'MNQH7'),next);
  assert.equal(resolveChartPosition([{...position,quantity:0}],'MNQ'),null);
});

test('a verified native position is not gated on an absent balance snapshot',()=>{
  const foreign={...position,id:'foreign',accountId:'other-native'};
  assert.equal(resolveNativePositionAccount([position],null,null),position.accountId);
  assert.equal(resolveNativePositionAccount([position],'known-different',null),'known-different');
  assert.equal(resolveVerifiedPositionExitTarget(position,fromRisk([owned]),{...scope,
    nativeAccountId:resolveNativePositionAccount([position],'known-different',null)!}),null);
  assert.equal(resolveNativePositionAccount([position,foreign],null,null),null);
  assert.equal(resolveNativePositionAccount([position,foreign],null,position.accountId),position.accountId);
});

test('ledger lifecycle is independent of a broker snapshot opening hint',()=>{
  const snapshots={...position,positionOpenedAt:'2026-11-23T14:35:00.000Z'};
  assert.equal(resolveVerifiedPositionExitTarget(snapshots,fromRisk([owned]),scope)?.strategyPositions?.[0].position_id,owned.position_id);
  const reopened={...owned,position_id:'reopened-native-lot',position_opened_at:'2026-11-23T14:40:00Z',
    confirmed_protection:{stop_loss_price:null,take_profit_price:null,stop_loss_source:null,take_profit_source:null} as const};
  const projected=resolveVerifiedPositionExitTarget(snapshots,fromRisk([reopened]),scope);
  assert.equal(projected?.strategyPositions?.[0].position_id,'reopened-native-lot');
  assert.deepEqual([projected?.sl,projected?.tp],[null,null]);
});
