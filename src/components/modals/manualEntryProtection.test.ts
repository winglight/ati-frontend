import assert from 'node:assert/strict';
import {reviewManualEntryProtection} from './manualEntryProtection';

const short={stopLoss:'26076.75',takeProfit:'25948.25',side:'sell',secType:'FUT',tickSize:.25,entryPrice:26014.75} as const;
assert.deepEqual(reviewManualEntryProtection(short),{kind:'ready',prices:{stopLossPrice:26076.75,takeProfitPrice:25948.25}});
assert.deepEqual(reviewManualEntryProtection({...short,stopLoss:'',takeProfit:''}),{kind:'empty'});
assert.deepEqual(reviewManualEntryProtection({...short,takeProfit:''}),{kind:'invalid',reason:'paired'});
assert.deepEqual(reviewManualEntryProtection({...short,takeProfit:'0'}),{kind:'invalid',reason:'positive_price'});
assert.deepEqual(reviewManualEntryProtection({...short,takeProfit:'Infinity'}),{kind:'invalid',reason:'positive_price'});
assert.deepEqual(reviewManualEntryProtection({...short,takeProfit:'25948.27'}),{kind:'invalid',reason:'tick'});
assert.deepEqual(reviewManualEntryProtection({...short,entryPrice:26076.75}),{kind:'invalid',reason:'side'});
assert.deepEqual(reviewManualEntryProtection({...short,side:'buy'}),{kind:'invalid',reason:'side'});
assert.deepEqual(reviewManualEntryProtection({...short,secType:'OPT'}),{kind:'invalid',reason:'unsupported'});
assert.deepEqual(reviewManualEntryProtection({...short,entryPrice:null}),{kind:'ready',prices:{stopLossPrice:26076.75,takeProfitPrice:25948.25}});
assert.deepEqual(reviewManualEntryProtection({...short,side:'buy',stopLoss:'25804',takeProfit:'26200'}),{kind:'ready',prices:{stopLossPrice:25804,takeProfitPrice:26200}});
console.log('Manual entry protection validates a typed pair with no tick rounding or defaults.');
