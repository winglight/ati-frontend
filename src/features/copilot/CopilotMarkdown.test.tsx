import assert from 'node:assert/strict';
import {cleanup,render} from '@testing-library/react';
import CopilotMarkdown,{identifierFactDisplays,roundDisplayNumbers} from './CopilotMarkdown';

assert.equal(roundDisplayNumbers('Catalogue 123.456789; checksum 777.123456; schema 1.234567'), 'Catalogue 123.456789; checksum 777.123456; schema 1.234567');
assert.equal(roundDisplayNumbers('Price 100; TP 101.5; RSI43.387031790806745'), 'Price 100.00; TP 101.50; RSI43.39');
assert.equal(roundDisplayNumbers('EMA 27718.750511146332; evidence ID 27718.750511146332', ['27718.750511146332']), 'EMA 27718.750511146332; evidence ID 27718.750511146332');
assert.equal(roundDisplayNumbers('Price 9007199254740993.125; EMA20 at 12.5; RSI(14) is 43.387'), 'Price 9007199254740993.13; EMA20 at 12.50; RSI(14) is 43.39');
assert.equal(roundDisplayNumbers('RSI has recovered to 43.387031790806745. Take partial profit near 27701.0; the remaining target at 27656.5.'), 'RSI has recovered to 43.39. Take partial profit near 27701.00; the remaining target at 27656.50.');
assert.equal(roundDisplayNumbers('价格123.456；止损为120.5；最高价：125；编号123.456'), '价格123.46；止损为120.50；最高价：125.00；编号123.456');

assert.equal(roundDisplayNumbers('EMA 27718.750511146332; RSI 43.387031790806745; SL -1.995; TP 1,999.999'), 'EMA 27718.75; RSI 43.39; SL -2.00; TP 2,000.00');
assert.equal(roundDisplayNumbers('EMA is 123.456789 and RSI is 43.387031790806745.'),'EMA is 123.46 and RSI is 43.39.');
assert.equal(roundDisplayNumbers('v1.234567 version 1.234567 order 123.456789 file.py 2026-11-16T10:20:30.123456Z'), 'v1.234567 version 1.234567 order 123.456789 file.py 2026-11-16T10:20:30.123456Z');
const protectedValues=identifierFactDisplays([{operation:'value',display:'123.456789',sources:[{pointer:'/orders/0/orderId'}]}]);
assert.deepEqual(protectedValues,['123.456789']);
assert.deepEqual(identifierFactDisplays([{operation:'value',display:'1.234567',sources:[{pointer:'/bid'}]}]),[]);
const source='## Conditional plan\n\n| Stage | Trigger | Price |\n| --- | --- | --- |\n| **BUY** | Confirm | 101.234567 |\n| **SELL** | Reject | 99.999999 |\n| **SL** | Invalid | 98.125 |\n| **TP** | Target | 105.999 |\n\n- **Check** the close\n\n`execution=123.456789`\n\n```json\n{"id":123.456789}\n```\n\n[Source](https://example.com/123.456789)\n\n<img src=x onerror=alert(1)>\n\n[unsafe](javascript:alert(1))\n\n![tracking](https://example.com/private)\n\nReference 123.456789';
try{
 const view=render(<CopilotMarkdown protectedValues={protectedValues}>{source}</CopilotMarkdown>);
 assert(view.getByRole('heading',{name:'Conditional plan'}));
 assert.equal(view.getAllByRole('row').length,5);
 for(const [label,tone] of [['BUY','buy'],['SELL','sell'],['SL','stop'],['TP','target']]){
  assert.equal(view.getByText(label).closest('tr')?.getAttribute('data-tone'),tone);
 }
 assert(view.getByText('101.23'));assert(view.getByText('100.00'));assert(view.getByText('98.13'));assert(view.getByText('106.00'));
 assert(view.getByText('execution=123.456789'));assert(view.getByText('{"id":123.456789}'));
 assert(view.getByText('Reference 123.456789'));
 const link=view.getByRole('link',{name:'Source'});
 assert.equal(link.getAttribute('href'),'https://example.com/123.456789');assert.equal(link.getAttribute('rel'),'noopener noreferrer');
 assert.equal(view.queryByRole('link',{name:'unsafe'}),null);
 assert.equal(view.container.querySelector('img,script,iframe,[onerror]'),null);
 const table=view.getByRole('table'),scroll=table.parentElement!;
 scroll.scrollLeft=40;
 view.rerender(<CopilotMarkdown protectedValues={[...protectedValues]}>{source}</CopilotMarkdown>);
 assert.equal(view.getByRole('table'),table,'Unchanged facts preserve Markdown DOM across composer/stream renders');
 assert.equal(table.parentElement,scroll);assert.equal(scroll.scrollLeft,40);
 assert(source.includes('101.234567'),'Stored input stays untouched');
}finally{cleanup();}

const structured='Price **27718.750511146332**; RSI43.387031790806745.\n\n1. **BUY** only after confirmation.\n2. **SL** 27752.75; **TP** 27656.5.\n\n| Identifier | Version | Price |\n| --- | --- | --- |\n| 123.456789 | 1.234567 | 101.5 |\n\n| Metric | Value |\n| --- | --- |\n| EMA | 27718.750511146332 |\n\n> Evidence: price 27718.750511146332\n\nEvidence: price 27718.750511146332\n\n`Price 27718.750511146332`\n\n[Price 27718.750511146332](https://example.com/27718.750511146332)\n\nCatalogue 123.456789';
try{
 const view=render(<CopilotMarkdown>{structured}</CopilotMarkdown>);
 assert.equal(view.getAllByRole('table').length,2);
 assert(view.getByText('101.50'));assert(view.getByText('43.39.',{exact:false}));
 assert.equal(view.getByRole('list').children.length,2,'Step markers remain ordered list structure');
 assert(view.getByText('123.456789'));assert(view.getByText('1.234567'));
 assert(view.getByText('Catalogue 123.456789'));
 assert.equal(view.container.querySelector('blockquote')?.textContent,'\nEvidence: price 27718.750511146332\n');
 assert.equal(view.getByRole('link').textContent,'Price 27718.750511146332');
 assert.equal(view.getByRole('link').getAttribute('href'),'https://example.com/27718.750511146332');
 assert(view.getByText('Price 27718.750511146332',{selector:'code'}));
 view.rerender(<CopilotMarkdown>{'| Action | Order ID | Price |\n| --- | --- | --- |\n| BUY | 987.654321 | 123.4 |'}</CopilotMarkdown>);
 assert(view.getByText('987.654321'),'An ID column stays verbatim even in a financial row');
 assert(view.getByText('123.40'));
 for(const protocol of ['javascript:alert(1)','vbscript:alert(1)','data:text/plain,unsafe','file:///etc/passwd','irc://example.com']){
  view.rerender(<CopilotMarkdown>{`[unsafe](${protocol})\n\n<script>alert(1)</script>\n\n<iframe src="https://example.com" />`}</CopilotMarkdown>);
  assert.equal(view.queryByRole('link'),null,protocol);
  assert.equal(view.container.querySelector('script,iframe,img,style,[onclick]'),null);
 }
 for(const partial of ['Legacy plain reply\nsecond line','**BUY','| Side | Price |\n| --- | --- |\n| BUY | 12.','Price **27718.750511146332**\n\n1. Wait\n2. **SL']){
  view.rerender(<CopilotMarkdown>{partial}</CopilotMarkdown>);
  assert(view.container.textContent,'Partial streamed or plain legacy text stays readable');
 }
 assert(structured.includes('27718.750511146332'),'Rendering never rewrites the input string');
}finally{cleanup();}

try{
 const plans=[{id:'long',side:'buy' as const,trigger:'close_break' as const,symbol:'QQQ',timeframe:'5m',entryPrice:'100.125',stopLossPrice:'98.25',takeProfitPrices:['104.875']}];
 const source='Analysis remains visible.\n\n| Direction | SL | TP |\n| --- | --- | --- |\n| BUY 100.13 | SL 98.25 | TP 104.88 |\n\n| Metric | Value |\n| --- | --- |\n| RSI | 52.5 |';
 const view=render(<CopilotMarkdown plans={plans}>{source}</CopilotMarkdown>);
 assert.equal(view.getAllByRole('table').length,1,'Only the exact counterpart of the executable table is removed');
 assert(view.getByText('RSI'));assert(view.getByText('Analysis remains visible.'));
 assert(source.includes('BUY 100.13'),'Stored answers remain unchanged');
 view.rerender(<CopilotMarkdown plans={plans}>{source.replace('104.88','109.88')}</CopilotMarkdown>);
 assert.equal(view.getAllByRole('table').length,2,'Different targets cannot be silently hidden');
}finally{cleanup();}
