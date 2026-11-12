import assert from 'node:assert/strict';
import type {SpecDeploymentSummary} from '@services/specApi';
import {strategyIdentityText} from './StrategyIdentity';
const deployment = {deploymentId:44,versionLabel:'v4',subscriptionBindings:[{symbol:'QQQ',timeframe:'15m'},{symbol:'MNQ',timeframe:'1m'},{symbol:'MNQ',timeframe:'5m'},{symbol:'MNQ',timeframe:'5m'}]} as unknown as SpecDeploymentSummary;
assert.equal(strategyIdentityText(deployment,'MNQ'), 'MNQ · 1m / 5m · #44 · v4');
assert.equal(strategyIdentityText(deployment,'MES'), 'MES · — · #44 · v4');
assert.equal(strategyIdentityText({...deployment,versionLabel:'',subscriptionBindings:[{symbol:'MNQ',stream:'bars',timeframe:null}]} as unknown as SpecDeploymentSummary,'MNQ'),'MNQ · — · #44 · —');
assert.equal(strategyIdentityText({...deployment,subscriptionBindings:[]},null),'— · — · #44 · v4');

assert.equal(strategyIdentityText({...deployment,subscriptionBindings:[{symbol:'MNQ',stream:'bars',timeframe:'5m'},{symbol:'MNQ',stream:'ticker'}]} as unknown as SpecDeploymentSummary,'MNQ'),'MNQ · 5m · #44 · v4');
