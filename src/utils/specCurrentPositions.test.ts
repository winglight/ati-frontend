import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { SpecCurrentPosition, SpecPerformanceDetailResponse } from '../services/specApi';
import { currentStrategyPositions } from './specCurrentPositions';

const row: SpecCurrentPosition = {positionId:'lot-1',ownerId:'spec-deployment:44',deploymentId:44,symbol:'QQQ',side:'LONG',quantity:'2',avgCost:'10',openedAt:'2026-11-12T10:00:00Z',issues:[]};
const response = (extra: Record<string, unknown>) => ({
  positionGroups:[{positionGroupId:10,symbol:'QQQ',status:'open',netQuantity:40}], ...extra,
} as unknown as SpecPerformanceDetailResponse);

it('never treats historical open groups or missing evidence as current positions', () => {
  for (const extra of [{},{currentPositions:[]},{currentPositions:null,currentPositionsQuality:{status:'AVAILABLE'}},
    {currentPositions:[row],currentPositionsQuality:{status:'UNAVAILABLE'}}]) {
    assert.equal(currentStrategyPositions(response(extra),44),null);
  }
});
it('distinguishes proven flat from unavailable and preserves native long/short quantities', () => {
  assert.deepEqual(currentStrategyPositions(response({currentPositions:[],currentPositionsQuality:{status:'AVAILABLE'}}),44),[]);
  const positions = [row,{...row,positionId:'lot-2',side:'SHORT',quantity:'0.25'}];
  assert.deepEqual(currentStrategyPositions(response({currentPositions:positions,currentPositionsQuality:{status:'AVAILABLE'}}),44),positions);
});
it('rejects wrong deployment, unresolved evidence and malformed quantities without silently dropping lots', () => {
  for (const bad of [{...row,deploymentId:45},{...row,ownerId:'spec-deployment:45'},
    {...row,issues:['MISSING_OPENING_LOT']},{...row,quantity:'NaN'},{...row,quantity:'0'},
    {...row,quantity:'-2'},{...row,quantity:''},{...row,side:'UNKNOWN'}]) {
    assert.equal(currentStrategyPositions(response({currentPositions:[row,bad],currentPositionsQuality:{status:'AVAILABLE'}}),44),null);
  }
});
