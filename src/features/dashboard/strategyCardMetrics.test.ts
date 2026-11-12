import assert from 'node:assert/strict';
import type {PositionItem} from './types';
import type {SpecDeploymentSummary} from '@services/specApi';
import type {StrategyPositionExitSummary} from '@services/riskApi';
import {strategyCardPosition, strategyCardSymbol} from './strategyCardMetrics';

const deployment = {subscriptionBindings: [{symbol: 'MNQ', timeframe: '5m'}]} as unknown as SpecDeploymentSummary;
assert.equal(strategyCardSymbol(deployment), 'MNQ', 'runtime push without a top-level symbol retains the bound symbol');
assert.equal(strategyCardSymbol({...deployment, assignedSymbol: 'QQQ'}), 'QQQ');
const position = {id:'MNQ',symbol:'MNQ',localSymbol:'MNQZ6',contractId:1,secType:'FUT',quantity:3,avgPrice:28000,markPrice:28050,multiplier:2,pnl:300} as PositionItem;
const owner = {position_id:'lot-1',owner_id:'spec-deployment:4',deployment_id:4,position_qty:1,avg_cost:28010,contract_id:1,local_symbol:'MNQZ6'} as StrategyPositionExitSummary;
const target = {sl:null,tp:null,strategyPositions:[owner,{...owner,position_id:'lot-2',owner_id:'spec-deployment:5',deployment_id:5,position_qty:2}]};
const targets = {'CONTRACT:1':target,MNQ:target,MNQZ6:target};
assert.deepEqual(strategyCardPosition(4,[position],targets), {symbol:'MNQ',quantity:1,unrealizedPnl:80});
assert.deepEqual(strategyCardPosition(99,[position],targets), {symbol:null,quantity:0,unrealizedPnl:null}, 'same symbol does not establish strategy ownership');
assert.equal(strategyCardPosition(4,[position,{...position,contractId:2,localSymbol:'MNQH7'}],targets).quantity,1,'contracts and aliases never duplicate a lot');
assert.equal(strategyCardPosition(4,[{...position,markPrice:27900}],targets).unrealizedPnl,-220);
assert.equal(strategyCardPosition(4,[{...position,markPrice:null}],targets).unrealizedPnl,null);
assert.equal(strategyCardPosition(4,[{...position,multiplier:undefined}],targets).unrealizedPnl,null,'missing futures multiplier must not invent PnL');
assert.equal(strategyCardPosition(4,[position],{}).quantity,0,'removed allocations clear the card');
const qqq = {...position,id:'QQQ',symbol:'QQQ',localSymbol:null,contractId:2,secType:'STK',multiplier:1,quantity:-40,markPrice:678};
const qqqOwner = {...owner,position_id:'qqq',contract_id:2,local_symbol:null,position_qty:-40,avg_cost:679};
assert.deepEqual(strategyCardPosition(4,[qqq],{'CONTRACT:2':{sl:null,tp:null,strategyPositions:[qqqOwner]}}),{symbol:'QQQ',quantity:40,unrealizedPnl:40});


assert.equal(strategyCardPosition(4,[position],{'CONTRACT:1':{sl:null,tp:null,strategyPositions:[{...owner,owner_id:'spec-deployment:5'}]}}).unrealizedPnl,null,'conflicting owner cannot borrow another strategy PnL');
assert.equal(strategyCardPosition(4,[{...position,markPrice:Infinity}],targets).unrealizedPnl,null);
assert.equal(strategyCardPosition(4,[{...position,multiplier:Infinity}],targets).unrealizedPnl,null);
assert.equal(strategyCardPosition(4,[position],{'CONTRACT:1':{sl:null,tp:null,strategyPositions:[{...owner,avg_cost:NaN}]}}).unrealizedPnl,null);

for (const invalid of [{...owner,position_id:'bad',owner_id:'spec-deployment:99'}, {...owner,position_id:'bad',position_qty:NaN}]) {
 assert.equal(strategyCardPosition(4,[position],{'CONTRACT:1':{sl:null,tp:null,strategyPositions:[owner,invalid]}}).unrealizedPnl,null,'incomplete owned lots must not advertise partial PnL as total');
}

assert.equal(strategyCardPosition(4,[position],{...targets,'CONTRACT:3':{sl:null,tp:null,strategyPositions:[{...owner,position_id:'missing',contract_id:3,local_symbol:'OTHER'}]}}).unrealizedPnl,null,'unpriced owned contract must not disappear from the strategy total');

const reverseConflict = {...owner,position_id:'reverse-conflict',deployment_id:5};
assert.equal(strategyCardPosition(4,[position],{'CONTRACT:1':{sl:null,tp:null,strategyPositions:[owner,reverseConflict]}}).unrealizedPnl,null,'owner pointing at current strategy with conflicting deployment must invalidate total');
assert.equal(strategyCardPosition(4,[position],{...targets,'CONTRACT:3':{sl:null,tp:null,strategyPositions:[{...reverseConflict,contract_id:3}]}}).unrealizedPnl,null,'unmatched reverse ownership conflict must invalidate total too');
